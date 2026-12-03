import { expect, test } from "bun:test";
import path from "node:path";
import { readOperationJournal } from "../core/journal.ts";
import type { VerificationResult } from "../core/verify.ts";
import { moveTool } from "../mcp-tools/mutating.ts";
import { makeProject, parseMcpTextPayload, runCli } from "./__test-helpers.ts";

type Surface = "cli" | "mcp" | "library";
const verificationEnv = {
	...process.env,
	PATH: `${path.resolve(import.meta.dir, "../../node_modules/.bin")}${path.delimiter}${process.env.PATH ?? ""}`,
};
interface MoveReport {
	success: boolean;
	rolledBack: boolean;
	typecheck: VerificationResult;
	journalEntryId?: string;
	journalError?: string;
}

async function runMove(
	surface: Surface,
	dir: string
): Promise<{ report: MoveReport; exitCode?: number | null; stderr?: string }> {
	const options = {
		source: path.join(dir, "src/value.ts"),
		target: path.join(dir, "src/moved/value.ts"),
		project: path.join(dir, "tsconfig.json"),
		dryRun: false,
		force: false,
		journal: true,
		verify: true,
		verbose: false,
		json: true,
	};
	if (surface === "mcp") {
		return { report: parseMcpTextPayload<MoveReport>(await moveTool(options)) };
	}
	if (surface === "cli") {
		const result = await runCli(
			[
				"move",
				options.source,
				options.target,
				"-p",
				options.project,
				"--journal",
				"--json",
			],
			{ cwd: dir, env: verificationEnv }
		);
		return {
			report: JSON.parse(result.stdout),
			exitCode: result.exitCode,
			stderr: result.stderr,
		};
	}
	// Exercise the public library export in a child because command renderers own exit codes.
	const module = path.resolve(import.meta.dir, "../index.ts");
	const script = `import { moveCommand } from ${JSON.stringify(module)}; await moveCommand(${JSON.stringify(options)});`;
	const child = Bun.spawn([process.execPath, "--eval", script], {
		cwd: dir,
		env: verificationEnv,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { report: JSON.parse(stdout), exitCode, stderr };
}

async function makeMoveProject(
	name: string,
	incomplete = true,
	journalFailure = false
) {
	return makeProject({
		name,
		git: true,
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				noEmit: true,
				types: incomplete ? ["resect-deliberately-missing-types"] : [],
			},
			include: ["src/**/*.ts"],
		},
		files: {
			"src/value.ts": `${incomplete ? "" : '/// <reference path="./ambient.d.ts" />\n'}export const value = 1;\n`,
			"src/ambient.d.ts": "declare const ambientValue: string;\n",
			"src/consumer.ts":
				'import { value } from "./value";\nexport { value };\n',
			// A tracked file at this path deterministically prevents creating the history directory.
			...(journalFailure ? { ".resect": "directory unavailable\n" } : {}),
		},
	});
}

for (const surface of ["cli", "mcp", "library"] as const) {
	for (const incomplete of [false, true]) {
		test(`${surface} retains an undo entry after ${incomplete ? "incomplete verification" : "new diagnostics"}`, async () => {
			const fixture = await makeMoveProject(
				`move-journal-${surface}`,
				incomplete
			);
			const { report, exitCode, stderr } = await runMove(surface, fixture.dir);
			expect(exitCode, stderr).toBe(surface === "mcp" ? undefined : 1);
			expect(report.success).toBe(false);
			expect(report.rolledBack).toBe(false);
			expect(report.typecheck.success).toBe(false);
			expect(
				report.typecheck.verificationIncomplete,
				JSON.stringify(report.typecheck)
			).toBe(incomplete);
			expect(report.typecheck.errorsAfter.join("\n")).toContain(
				incomplete ? "TS2688" : "TS6053"
			);
			if (!incomplete) {
				expect(report.typecheck.errorsBefore).toEqual([]);
				expect(report.typecheck.newErrors).toHaveLength(1);
			}
			expect(report.journalError, JSON.stringify(report)).toBeUndefined();
			expect(report.journalEntryId, JSON.stringify(report)).toBeString();
			const entries = (await readOperationJournal(fixture.dir)).entries;
			expect(entries, JSON.stringify(report)).toHaveLength(1);
			expect(report.journalEntryId).toBe(entries[0]?.id);
			expect(await Bun.file(fixture.path("src/value.ts")).exists()).toBe(false);
			expect(await Bun.file(fixture.path("src/moved/value.ts")).exists()).toBe(
				true
			);
		});
	}

	test(`${surface} preserves verification failure when recording history fails`, async () => {
		const fixture = await makeMoveProject(
			`move-journal-failure-${surface}`,
			true,
			true
		);
		const { report, exitCode, stderr } = await runMove(surface, fixture.dir);
		expect(exitCode, stderr).toBe(surface === "mcp" ? undefined : 1);
		expect(report.success).toBe(false);
		expect(report.rolledBack).toBe(false);
		expect(report.typecheck.verificationIncomplete).toBe(true);
		expect(report.typecheck.errorsAfter.join("\n")).toContain("TS2688");
		expect(report.journalError).toContain(".resect");
		expect(report.journalEntryId).toBeUndefined();
		expect(await Bun.file(fixture.path("src/moved/value.ts")).exists()).toBe(
			true
		);
		expect(await Bun.file(fixture.path(".resect")).text()).toBe(
			"directory unavailable\n"
		);
	});
}

test("human CLI output identifies the retained move's undo entry before exiting unsuccessfully", async () => {
	const fixture = await makeMoveProject("move-journal-human");
	const result = await runCli(
		[
			"move",
			fixture.path("src/value.ts"),
			fixture.path("src/moved/value.ts"),
			"-p",
			fixture.path("tsconfig.json"),
			"--journal",
		],
		{ cwd: fixture.dir, env: verificationEnv }
	);
	const entry = (await readOperationJournal(fixture.dir)).entries[0];
	expect(result.exitCode).toBe(1);
	expect(entry?.id).toBeString();
	expect(result.stdout).toContain(`Journaled operation ${entry?.id}`);
	expect(`${result.stdout}${result.stderr}`).toContain(
		"verification was incomplete"
	);
});
