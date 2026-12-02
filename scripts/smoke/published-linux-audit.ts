#!/usr/bin/env bun
/**
 * Issue #261: run on Linux with Bun 1.3.14 after installing the published
 * @mherod/resect@1.9.0 into an isolated prefix with pnpm.
 * Usage: bun scripts/smoke/published-linux-audit.ts <prefix> [receipt-directory]
 * Requires GNU timeout. Keeps the fixture, stdout, stderr and receipt for review.
 */
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { release, tmpdir } from "node:os";
import path from "node:path";

const PACKAGE_VERSION = "1.9.0";
const BUN_VERSION = "1.3.14";
const FILE_COUNT = 800;
const AUDIT_TIMEOUT_SECONDS = 60;
const VERSION_TIMEOUT_SECONDS = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

if (process.platform !== "linux" || Bun.version !== BUN_VERSION) {
	throw new Error(`Run this acceptance check on Linux with Bun ${BUN_VERSION}`);
}

const [prefixArgument, receiptArgument] = Bun.argv.slice(2);
if (!prefixArgument) {
	throw new Error(
		"Provide the isolated prefix containing the published package"
	);
}
const prefix = await realpath(prefixArgument);
const installedPackage: unknown = await Bun.file(
	path.join(prefix, "node_modules/@mherod/resect/package.json")
).json();
if (
	!isRecord(installedPackage) ||
	installedPackage.name !== "@mherod/resect" ||
	installedPackage.version !== PACKAGE_VERSION
) {
	throw new Error(`Expected installed @mherod/resect@${PACKAGE_VERSION}`);
}

const receiptRoot = path.resolve(receiptArgument ?? tmpdir());
await mkdir(receiptRoot, { recursive: true });
const directory = await mkdtemp(path.join(receiptRoot, "linux-audit-"));
const fixture = path.join(directory, "fixture");
const sourceDirectory = path.join(fixture, "src");
await mkdir(sourceDirectory, { recursive: true });
await Bun.write(
	path.join(fixture, "tsconfig.json"),
	JSON.stringify({
		compilerOptions: {
			target: "ESNext",
			module: "ESNext",
			moduleResolution: "bundler",
			strict: true,
			noEmit: true,
		},
		include: ["src/**/*.ts"],
	})
);
const filename = (index: number): string =>
	`file-${String(index).padStart(4, "0")}`;
for (const index of Array.from({ length: FILE_COUNT }, (_, item) => item)) {
	const source =
		index === 0
			? "export const value = 0;\n"
			: `import { value as previous } from "./${filename(index - 1)}";\nexport const value = previous + 1;\n`;
	await Bun.write(path.join(sourceDirectory, `${filename(index)}.ts`), source);
}

const executable = path.join(prefix, "node_modules/.bin/resect");
const environment = {
	...process.env,
	PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ""}`,
};

async function runInstalled(
	name: string,
	args: string[],
	timeoutSeconds: number
) {
	const started = performance.now();
	const child = Bun.spawn(
		["timeout", "--signal=KILL", `${timeoutSeconds}s`, executable, ...args],
		{
			cwd: fixture,
			env: environment,
			stdout: Bun.file(path.join(directory, `${name}.stdout`)),
			stderr: Bun.file(path.join(directory, `${name}.stderr`)),
		}
	);
	const exitCode = await child.exited;
	return {
		exitCode,
		elapsedMs: Math.round(performance.now() - started),
		stdout: await Bun.file(path.join(directory, `${name}.stdout`)).text(),
		stderr: await Bun.file(path.join(directory, `${name}.stderr`)).text(),
	};
}

const version = await runInstalled(
	"version",
	["--version"],
	VERSION_TIMEOUT_SECONDS
);
const audit = await runInstalled(
	"audit",
	[
		"audit",
		sourceDirectory,
		"--project",
		path.join(fixture, "tsconfig.json"),
		"--json",
	],
	AUDIT_TIMEOUT_SECONDS
);
let report: unknown;
try {
	report = JSON.parse(audit.stdout);
} catch {
	report = null;
}
const validCoverage =
	isRecord(report) &&
	report.totalFiles === FILE_COUNT &&
	report.skippedFileCount === 0 &&
	Array.isArray(report.cycles) &&
	report.cycles.length === 0 &&
	Array.isArray(report.warnings) &&
	report.warnings.length === 0;
const passed =
	version.exitCode === 0 &&
	version.stdout.trim() === `resect v${PACKAGE_VERSION}` &&
	audit.exitCode === 0 &&
	validCoverage;
const receipt = {
	schemaVersion: 1,
	issue: 261,
	status: passed ? "passed" : "failed",
	checkedAt: new Date().toISOString(),
	platform: process.platform,
	architecture: process.arch,
	kernel: release(),
	osRelease: await Bun.file("/etc/os-release").text(),
	bunVersion: Bun.version,
	packageVersion: installedPackage.version,
	installedExecutable: executable,
	fixtureFileCount: FILE_COUNT,
	auditTimeoutSeconds: AUDIT_TIMEOUT_SECONDS,
	version,
	audit: {
		exitCode: audit.exitCode,
		elapsedMs: audit.elapsedMs,
		stdoutBytes: Buffer.byteLength(audit.stdout),
		stderrBytes: Buffer.byteLength(audit.stderr),
		stdoutSha256: new Bun.CryptoHasher("sha256")
			.update(audit.stdout)
			.digest("hex"),
		report,
	},
};
await Bun.write(
	path.join(directory, "receipt.json"),
	`${JSON.stringify(receipt, null, 2)}\n`
);
process.stdout.write(`${JSON.stringify({ directory, ...receipt }, null, 2)}\n`);
if (!passed) {
	process.exitCode = 1;
}
