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
	expect(analysis).toEqual(new Set(["./analysis.ts"]));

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

test("adapters, workers and compatibility exports import without a transport", async () => {
	const child = Bun.spawn(
		[
			process.execPath,
			"--eval",
			`
				import { analyzeTool, unusedTool } from "./analysis.ts";
				import "./hygiene.ts";
				import "./mutating.ts";
				import "./read-only-worker.ts";
				import * as server from "../mcp-server.ts";
				if (server.analyzeTool !== analyzeTool || server.unusedTool !== unusedTool) {
					throw new Error("Server compatibility exports changed");
				}
			`,
		],
		{ cwd: import.meta.dir, stdin: "ignore", stdout: "pipe", stderr: "pipe" }
	);
	const [stdout, stderr, status] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	expect({ stdout, stderr, status }).toEqual({
		stdout: "",
		stderr: "",
		status: 0,
	});
});
