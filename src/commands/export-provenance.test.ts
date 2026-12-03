import { expect, test } from "bun:test";
import type { AnalysisResult, ExportInfo } from "../index.ts";
import { analysisReportToJson } from "./analyze.ts";
import { findReportToJson } from "./find.ts";

test.each([
	"./origin",
	"",
])("[BDD:EXPT-003] all structured export arrays preserve optional source %j", (from) => {
	const entries: ExportInfo[] = [
		{ name: "Alias", type: "named", isType: true, line: 2, from },
		{ name: "local", type: "named", isType: false, line: 3 },
	];
	const result: AnalysisResult = {
		file: "/project/barrel.ts",
		exports: entries,
		imports: [],
		referencedBy: [],
		barrelExports: [],
		unresolvable: [],
		unusedExports: entries.map((entry) => ({
			...entry,
			internalUsage: false,
			internalRefCount: 0,
		})),
		publicApiExports: entries,
		publicApiTraceIncomplete: false,
		noExternalUsage: true,
		externalUsageAssumed: false,
		packageBinEntrypoint: false,
		skippedFiles: [],
	};
	const report = analysisReportToJson(result, "/project");
	const expected = [
		{ name: "Alias", line: 2, isType: true, kind: "named", from },
		{ name: "local", line: 3, isType: false, kind: "named" },
	] as const;
	expect(report.exports).toEqual(expected);
	expect(report.publicApiExports).toEqual(expected);
	expect(report.unusedExports).toEqual([
		{
			name: "Alias",
			line: 2,
			isType: true,
			internalUsage: false,
			internalRefCount: 0,
			from,
		},
		{
			name: "local",
			line: 3,
			isType: false,
			internalUsage: false,
			internalRefCount: 0,
		},
	]);
	const find = findReportToJson("value", {
		files: [],
		exports: entries.map((entry) => ({
			file: result.file,
			relativePath: "barrel.ts",
			export: entry,
		})),
	});
	expect(find.exports).toEqual(
		expected.map((entry) => ({ ...entry, file: "barrel.ts" }))
	);
	expect(Object.hasOwn(find.exports[1] ?? {}, "from")).toBe(false);
	for (const key of ["exports", "unusedExports", "publicApiExports"] as const) {
		expect(Object.hasOwn((report[key] as unknown[])[1] ?? {}, "from")).toBe(
			false
		);
	}
});
