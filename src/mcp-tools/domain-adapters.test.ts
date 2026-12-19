import { expect, test } from "bun:test";
import ts from "typescript";

function wrapperOwners(source: string): Set<string> {
	const file = ts.createSourceFile(
		"registration.ts",
		source,
		ts.ScriptTarget.Latest
	);
	const owners = new Set<string>();
	for (const statement of file.statements) {
		if (
			!(
				ts.isImportDeclaration(statement) &&
				ts.isStringLiteral(statement.moduleSpecifier)
			)
		) {
			continue;
		}
		const bindings = statement.importClause?.namedBindings;
		if (
			bindings &&
			ts.isNamedImports(bindings) &&
			bindings.elements.some((specifier) =>
				(specifier.propertyName ?? specifier.name).text.endsWith("Tool")
			)
		) {
			owners.add(statement.moduleSpecifier.text);
		}
	}
	return owners;
}

async function ownersOf(file: string): Promise<Set<string>> {
	return wrapperOwners(await Bun.file(new URL(file, import.meta.url)).text());
}

test("each registration imports tool wrappers from its own domain", async () => {
	const analysis = await ownersOf("./register-analysis.ts");
	const hygiene = await ownersOf("./register-hygiene.ts");
	const mutation = await ownersOf("./register-mutation.ts");
	expect(hygiene).toEqual(new Set(["./hygiene.ts"]));
	expect(mutation).toEqual(new Set(["./mutating.ts"]));
	expect(analysis.size).toBe(1);
	expect(new Set([...analysis, ...hygiene, ...mutation]).size).toBe(3);

	// The runtime dispatcher and its type-only parameter tuples share the analysis owner.
	expect(await ownersOf("./read-only-worker.ts")).toEqual(analysis);
	expect(await ownersOf("./isolated-read-only.ts")).toEqual(analysis);
});

test("aliased wrappers from a second module are visible to the ownership check", () => {
	expect(
		wrapperOwners(`
			import { tidyTool } from "./hygiene.ts";
			import { namingTool as execute } from "./mixed.ts";
		`)
	).toEqual(new Set(["./hygiene.ts", "./mixed.ts"]));
});
