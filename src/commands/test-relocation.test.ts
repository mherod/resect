import { describe, expect, test } from "bun:test";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { loadProject } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { readRegistrationSource } from "../mcp-tools/registration-test-helpers.ts";
import {
	captureOutput,
	cleanup,
	makeExternalStrictFixture as makeFixture,
} from "./__test-helpers";
import {
	applyRelocations,
	buildTestRelocationReport,
	testRelocationCommand,
} from "./test-relocation.ts";

async function exists(filePath: string): Promise<boolean> {
	try {
		await access(filePath);
		return true;
	} catch {
		return false;
	}
}

describe("test-relocation command", () => {
	test("reports stranded tests and suggests __tests__ placement", async () => {
		const dir = await makeFixture("stranded", {
			"src/core/cookies/foo.ts": "export const foo = 1;\n",
			"src/tests/foo.test.ts":
				'import { foo } from "../core/cookies/foo";\nexport const result = foo;\n',
		});

		const result = await captureOutput(async () =>
			testRelocationCommand({ directory: path.join(dir, "src"), json: true })
		);
		const report = JSON.parse(result.stdout);
		expect(report.findings).toHaveLength(1);
		expect(report.findings[0].reasons).toEqual(["stranded"]);
		expect(report.findings[0].currentLocation).toBe("tests/foo.test.ts");
		expect(report.findings[0].suggestedLocation).toBe(
			"core/cookies/__tests__/foo.test.ts"
		);

		await cleanup(dir);
	});

	test("reports misnamed tests based on the imported subject module", async () => {
		const dir = await makeFixture("misnamed", {
			"src/utils/jwt.ts":
				"export const isJWT = (value: string) => value.length > 0;\n",
			"src/utils/__tests__/readGithubCookies.test.ts":
				'import { isJWT } from "../jwt";\nexport const result = isJWT("token");\n',
		});

		const result = await captureOutput(async () =>
			testRelocationCommand({ directory: path.join(dir, "src"), json: true })
		);
		const report = JSON.parse(result.stdout);
		expect(report.findings).toHaveLength(1);
		expect(report.findings[0].reasons).toEqual(["misnamed"]);
		expect(report.findings[0].suggestedLocation).toBe(
			"utils/__tests__/jwt.test.ts"
		);

		await cleanup(dir);
	});

	test("skips tests that import subjects from multiple directories", async () => {
		const dir = await makeFixture("multi-dir", {
			"src/core/cookies/foo.ts": "export const foo = 1;\n",
			"src/utils/jwt.ts": "export const isJWT = () => true;\n",
			"src/tests/mixed.test.ts":
				'import { foo } from "../core/cookies/foo";\nimport { isJWT } from "../utils/jwt";\nexport const result = foo + Number(isJWT());\n',
		});

		const result = await captureOutput(async () =>
			testRelocationCommand({ directory: path.join(dir, "src"), json: true })
		);
		const report = JSON.parse(result.stdout);
		expect(report.findings).toHaveLength(0);

		await cleanup(dir);
	});

	test("uses alongside placement when __tests__ convention is below threshold", async () => {
		const dir = await makeFixture("alongside-convention", {
			"src/core/cookies/foo.ts": "export const foo = 1;\n",
			"src/core/cookies/bar.ts": "export const bar = 2;\n",
			"src/core/cookies/bar.test.ts":
				'import { bar } from "./bar";\nexport const result = bar;\n',
			"src/tests/foo.test.ts":
				'import { foo } from "../core/cookies/foo";\nexport const result = foo;\n',
		});

		const result = await captureOutput(async () =>
			testRelocationCommand({
				directory: path.join(dir, "src"),
				json: true,
				conventionThreshold: 0.8,
			})
		);
		const report = JSON.parse(result.stdout);
		expect(report.summary.convention).toBe("alongside");
		expect(report.findings[0].suggestedLocation).toBe(
			"core/cookies/foo.test.ts"
		);

		await cleanup(dir);
	});

	test("--fix moves tests through the relocation path", async () => {
		const dir = await makeFixture("fix", {
			"src/core/cookies/foo.ts": "export const foo = 1;\n",
			"src/tests/foo.test.ts":
				'import { foo } from "../core/cookies/foo";\nexport const result = foo;\n',
		});

		const result = await captureOutput(async () =>
			testRelocationCommand({
				directory: path.join(dir, "src"),
				fix: true,
				force: true,
				json: true,
			})
		);
		const report = JSON.parse(result.stdout);
		expect(report.success).toBe(true);
		const target = path.join(dir, "src/core/cookies/__tests__/foo.test.ts");
		expect(await exists(target)).toBe(true);
		expect(await exists(path.join(dir, "src/tests/foo.test.ts"))).toBe(false);
		expect(await readFile(target, "utf8")).toContain(
			'import { foo } from "../foo";'
		);

		await cleanup(dir);
	});

	test("--fix keeps relocations when a pre-existing error only moves with the file", async () => {
		// Regression for #209: a relocated test file re-reports its pre-existing
		// error at the new path; raw-string diffing counted it as new and rolled
		// back a correct relocation (#128). translateBeforeFile maps old -> new.
		const dir = await makeFixture("fix-shifted-preexisting", {
			"src/core/cookies/foo.ts": "export const foo = 1;\n",
			"src/tests/foo.test.ts":
				'import { foo } from "../core/cookies/foo";\nexport const result: string = foo;\n',
		});

		const result = await captureOutput(async () =>
			testRelocationCommand({
				directory: path.join(dir, "src"),
				fix: true,
				force: true,
				json: true,
			})
		);
		const report = JSON.parse(result.stdout);
		expect(report.success).toBe(true);
		expect(report.rolledBack).toBe(false);
		const target = path.join(dir, "src/core/cookies/__tests__/foo.test.ts");
		expect(await exists(target)).toBe(true);
		expect(await exists(path.join(dir, "src/tests/foo.test.ts"))).toBe(false);

		await cleanup(dir);
	});

	test.each([
		false,
		true,
	])("preview and apply agree for a shared importer (conflict=%s)", async (conflict) => {
		const original = [
			'export { alphaResult } from "./tests/alpha.test";',
			'export { betaResult } from "./tests/beta.test";',
			"",
		].join("\n");
		const dir = await makeFixture("fix-shared-importer", {
			"src/domain/alpha.ts": "export const alpha = 1;\n",
			"src/domain/beta.ts": "export const beta = 2;\n",
			"src/tests/alpha.test.ts":
				'import { alpha } from "../domain/alpha"; export const alphaResult = alpha;\n',
			"src/tests/beta.test.ts":
				'import { beta } from "../domain/beta"; export const betaResult = beta;\n',
			"src/observer.ts": original,
			...(conflict
				? {
						"src/domain/__tests__/alpha.test.ts":
							"export const existing = 0;\n",
					}
				: {}),
		});
		try {
			const reportDirectory = path.join(dir, "src");
			const project = loadProject(path.join(dir, "tsconfig.json"));
			const report = await buildTestRelocationReport({
				directory: reportDirectory,
			});
			expect(report.findings).toHaveLength(2);
			const options = { project, reportDirectory };
			const preview = await applyRelocations(report, {
				...options,
				dryRun: true,
			});
			expect(preview.success).toBe(!conflict);
			expect(
				await readFile(path.join(reportDirectory, "observer.ts"), "utf8")
			).toBe(original);

			let previewText = original;
			for (const move of preview.moves) {
				const edits = move.edits.filter(
					(edit) => path.basename(edit.file) === "observer.ts"
				);
				expect(edits).toHaveLength(move.success ? 1 : 0);
				previewText = applyStructuredEdits(previewText, edits);
			}
			const expected = original.replace(
				"./tests/beta.test",
				"./domain/__tests__/beta.test"
			);
			expect(previewText).toBe(
				conflict
					? expected
					: expected.replace(
							"./tests/alpha.test",
							"./domain/__tests__/alpha.test"
						)
			);
			const applied = await applyRelocations(report, {
				...options,
				dryRun: false,
			});
			expect(applied.success).toBe(!conflict);
			expect(applied.report.summary.filesTouched).toBe(conflict ? 3 : 5);
			expect(applied.moves.map((move) => move.success)).toEqual([
				!conflict,
				true,
			]);
			expect(applied.moves.map((move) => move.movedFile)).toEqual(
				preview.moves.map((move) => move.movedFile)
			);
			expect(
				await readFile(path.join(reportDirectory, "observer.ts"), "utf8")
			).toBe(previewText);
		} finally {
			await cleanup(dir);
		}
	});

	test("registers the MCP tool", async () => {
		// Registrations moved to per-domain modules in #187; they sit inside
		// `register<Domain>Tools(server)`, hence the extra tab.
		const registrationSource = await readRegistrationSource();
		const toolSource = await readFile(
			path.resolve(import.meta.dir, "../mcp-tools/read-only.ts"),
			"utf8"
		);
		expect(registrationSource).toContain(
			'\tserver.registerTool(\n\t\t"test-relocation"'
		);
		expect(toolSource).toContain("buildTestRelocationReport");
	});
});
