import { expect, test } from "bun:test";
import { realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildOrganiseReport, type OrganiseReport } from "../index.ts";
import { organiseTool } from "../mcp-tools/hygiene.ts";
import {
	createProjectFixtures,
	parseMcpTextPayload,
	runCli,
} from "./__test-helpers.ts";

const makeProject = createProjectFixtures();
const config = JSON.stringify({
	compilerOptions: { types: [], module: "preserve" },
	include: ["src/**/*.ts"],
});
const numeric = "export function parse(x:number){return x;}";
const other = "export function parse(x:string){return x;}";
const files = {
	"package.json": '{"private":true,"workspaces":["packages/*"]}',
	"packages/a/package.json": '{"name":"a"}',
	"packages/a/tsconfig.json": config,
	"packages/a/tsconfig.build.json": config,
	"packages/a/src/one/parse.ts": numeric,
	"packages/a/src/two/parse.ts": other,
	"packages/a/src/common.ts": numeric,
	"packages/a/src/solo.ts": "export const solo=1;",
	"packages/a/src/access.ts": "export const access=1;",
	"packages/a/src/shared/units.ts": "export const unit=1;",
	"packages/a/src/feature/use.ts":
		'import {unit} from "../shared/units"; import {solo} from "../solo"; import {access} from "../access";export const sum=unit+solo+access;',
	"packages/a/src/app/a/page.ts": numeric,
	"packages/a/src/app/b/page.ts": other,
	"packages/a/src/one/fake.test.ts": numeric,
	"packages/a/src/two/fake.test.ts": other,
	"packages/b/package.json": '{"name":"b"}',
	"packages/b/tsconfig.json": config,
	"packages/b/src/common.ts": other,
	"packages/b/src/consume.ts":
		'import {access} from "../../a/src/access"; export const used=access;',
};
async function fixture() {
	return realpath(
		(
			await makeProject({
				name: "workspace-organise",
				files,
				outsideRepo: true,
			})
		).dir
	);
}
function stable({ generatedAt: _, ...report }: OrganiseReport) {
	return report;
}

test("[BDD:WSH-002,WSH-005,WSH-007,WSH-012] rootless organisation uses package-local advice and sibling evidence", async () => {
	const directory = await fixture();
	const options = { directory, workspace: true };
	const report = await buildOrganiseReport(options);
	expect(report.coverage).toMatchObject({
		outcome: "success",
		workspaceRoot: directory,
		reportRoot: directory,
		scannedFiles: 13,
	});
	expect(report.summary).toEqual({
		scannedFiles: 13,
		totalCollisions: 1,
		totalMisplaced: 1,
	});
	expect(report.basenameCollisions[0]?.files).toEqual([
		"packages/a/src/one/parse.ts",
		"packages/a/src/two/parse.ts",
	]);
	expect(report.misplacedFiles[0]).toMatchObject({
		file: "packages/a/src/solo.ts",
		suggestedPath: "packages/a/src/feature/solo.ts",
		importerCount: 1,
	});
	expect(stable(await buildOrganiseReport(options))).toEqual(stable(report));
	const scoped = {
		...options,
		directory: path.join(directory, "packages/a/src"),
		project: path.join(directory, "packages/b/tsconfig.json"),
	};
	const narrow = await buildOrganiseReport(scoped);
	expect(narrow.summary).toEqual({
		scannedFiles: 11,
		totalCollisions: 1,
		totalMisplaced: 1,
	});
	expect(narrow.misplacedFiles.map((f) => f.file)).toEqual(["solo.ts"]);
	expect(narrow.coverage?.scannedFiles).toBe(13);
	expect(
		(await buildOrganiseReport({ ...scoped, ignore: "parse.ts" }))
			.basenameCollisions
	).toHaveLength(0);
	const local = await buildOrganiseReport({
		directory: scoped.directory,
		workspace: false,
	});
	expect(local).not.toHaveProperty("coverage");
	expect(local.misplacedFiles.map((f) => f.file)).toContain("access.ts");
});

test("[BDD:WSH-003,WSH-008,WSH-009,WSH-011,WSH-012] preserve usable collisions, withhold relocation advice and signal incomplete coverage on all surfaces", async () => {
	const directory = await fixture();
	const project = path.join(directory, "packages/a");
	const invoke = async () => {
		const flags = ["organise", directory, "--workspace", "--project", project];
		const cli = await runCli([...flags, "--json"]);
		const mcp = await organiseTool(directory, { workspace: true, project });
		const report = await buildOrganiseReport({
			directory,
			workspace: true,
			project,
		});
		expect(stable(JSON.parse(cli.stdout))).toEqual(stable(report));
		expect(stable(parseMcpTextPayload<OrganiseReport>(mcp))).toEqual(
			stable(report)
		);
		return { cli, mcp, report };
	};
	const complete = await invoke();
	expect(complete.cli.exitCode).toBe(0);
	expect(complete.mcp.isError).toBeFalsy();
	await writeFile(path.join(directory, "packages/b/tsconfig.json"), "{invalid");
	const { cli, mcp, report } = await invoke();
	expect(cli.exitCode).toBe(1);
	expect(mcp.isError).toBe(true);
	expect(report.coverage?.outcome).toBe("partial");
	expect(report.basenameCollisions).toHaveLength(1);
	expect(report.misplacedFiles).toHaveLength(0);
	const human = await runCli([
		"organise",
		directory,
		"--workspace",
		"--ignore",
		"parse.ts",
	]);
	expect(human.exitCode).toBe(1);
	expect(human.stdout).not.toContain("No organisation issues");
	expect(human.stdout + human.stderr).toContain("packages/b/tsconfig.json");
});

test("[BDD:WSH-004,WSH-010,WSH-011] invalid explicit project yields useful structural failure evidence", async () => {
	const directory = await fixture();
	const project = path.join(directory, "bad.json");
	const cli = await runCli([
		"organise",
		directory,
		"--project",
		project,
		"--json",
		"--workspace",
	]);
	const mcp = await organiseTool(directory, { project, workspace: true });
	expect(cli.exitCode).toBe(1);
	expect(mcp.isError).toBe(true);
	const report = parseMcpTextPayload<OrganiseReport>(mcp);
	expect(report.coverage?.outcome).toBe("failure");
	expect(report.coverage?.errors.join(" ")).toContain("bad.json");
	expect(stable(JSON.parse(cli.stdout))).toEqual(stable(report));
});

test("[BDD:WSH-002,WSH-007,WSH-009] a linked sibling is not another source or a collision inside the requested directory", async () => {
	const root = await fixture();
	const directory = path.join(root, "packages/a/src");
	const file = path.join(directory, "one/common.ts");
	await symlink(path.join(root, "packages/b/src/common.ts"), file);
	const report = await buildOrganiseReport({ directory, workspace: true });
	expect(report.basenameCollisions.map((item) => item.basename)).toEqual([
		"parse",
	]);
	expect(report.coverage?.outcome).toBe("partial");
	expect(report.coverage?.configs[0]?.reason).toContain(file);
	expect(report.misplacedFiles).toEqual([]);
	expect(report.summary.scannedFiles).toBe(
		Object.keys(files).filter((f) => f.startsWith("packages/a/src/")).length
	);
});
