import { describe, expect, test } from "bun:test";
import type { AliasChange as DirectAliasChange } from "./commands/alias.ts";
import { COMMANDS } from "./commands/registry.ts";
import type { AliasChange, NamingOptions } from "./index.ts";

/**
 * Entry-point parity guard.
 *
 * resect has three entry points — the CLI (registry `COMMANDS`), the MCP
 * server, and the programmatic library API (`src/index.ts`). The library API
 * must expose every command the CLI registers, so a consumer importing
 * `@mherod/resect` can drive the same surface the CLI does. This test fails if
 * a command is added to the CLI registry without a matching `<name>Command`
 * export from the library API (the gap that left `unused`/`barrel` CLI/MCP-only).
 */
const toCommandExport = (kebabName: string): string => {
	const camel = kebabName.replace(/-([a-z])/g, (_, c: string) =>
		c.toUpperCase()
	);
	return `${camel}Command`;
};

describe("library API / CLI parity", () => {
	test("exports data-returning discovery and refactoring capabilities", async () => {
		const api: Record<string, unknown> = await import("./index.ts");
		for (const name of [
			"findInProject",
			"discoverProjectReport",
			"discoverProjects",
			"runExtractCommon",
			"previewExtractComponent",
			"executeWorkspaceAlias",
			"normalizeImports",
			"renameImportSpecifiers",
			"executeRename",
			"applyNamingFix",
			"applyTidyFixes",
		]) {
			expect(typeof api[name]).toBe("function");
		}
	});
	for (const { name } of COMMANDS) {
		const exportName = toCommandExport(name);
		test(`exports ${exportName} for the "${name}" command`, async () => {
			const api: Record<string, unknown> = await import("./index.ts");
			expect(typeof api[exportName]).toBe("function");
		});
	}

	test("naming options expose the explicit case target", () => {
		const options: NamingOptions = {
			directory: "src",
			case: "kebab-case",
		};
		expect(options.case).toBe("kebab-case");
	});

	test("preserves unused helpers while exposing the shared liveness policy", async () => {
		const api: Record<string, unknown> = await import("./index.ts");
		for (const exportName of [
			"buildImportedBindingsMap",
			"computeOrphanFiles",
			"countInternalReferences",
			"hasNoExternalUsage",
			"isExportUsed",
			"evaluateExportLiveness",
		]) {
			expect(typeof api[exportName]).toBe("function");
		}
	});
});

test("root and direct alias imports forward the compatible structured edit API", async () => {
	const root = await import("./index.ts");
	const direct = await import("./commands/alias.ts");
	const shared = await import("./core/specifier-edits.ts");
	const semantic: AliasChange = {
		file: "consumer.ts",
		line: 1,
		oldSpecifier: "@pkg",
		newSpecifier: "./source",
		strategy: "relative",
	};
	const exact: DirectAliasChange = {
		...semantic,
		edits: [
			{
				file: semantic.file,
				line: 1,
				start: 0,
				end: 3,
				oldText: "old",
				newText: "next",
			},
		],
	};
	const changes: AliasChange[] = [semantic, exact];
	expect(changes[0]?.strategy).toBe("relative");
	expect(changes[1]?.edits?.[0]?.newText).toBe("next");
	expect(root.planAliasEdits).toBe(direct.planAliasEdits);
	expect(direct.planAliasEdits).toBe(shared.planSpecifierEdits);
	expect(direct.applyChanges).toBe(shared.applySpecifierChanges);
	expect(direct.rollbackAliasChanges).toBe(shared.rollbackSpecifierChanges);
	expect(await root.planAliasEdits([])).toEqual([]);
});
