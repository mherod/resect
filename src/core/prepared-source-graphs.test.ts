import { expect, test } from "bun:test";
import type { ModuleReference } from "../types/graph.ts";
import type { FrameworkGeneratedArtifact } from "./generated-artifacts.ts";
import type { DependencyGraph } from "./graph.ts";
import type { NonSourceClassifier, NonSourceFile } from "./non-source-files.ts";
import { prepareSourceGraphs } from "./prepared-source-graphs.ts";

function reference(sourceFile: string, resolvedPath: string): ModuleReference {
	return {
		sourceFile,
		resolvedPath,
		specifier: "@fixture/target",
		type: "import-named",
		line: 1,
		column: 1,
		isTypeOnly: false,
	};
}

function graphOf(
	files: string[],
	refs: ModuleReference[] = [],
	skippedFiles: string[] = []
): DependencyGraph {
	return {
		imports: new Map(
			files.map((file) => [file, refs.filter((ref) => ref.sourceFile === file)])
		),
		importedBy: new Map(
			refs.map(({ resolvedPath }) => [
				resolvedPath,
				refs.filter((ref) => ref.resolvedPath === resolvedPath),
			])
		),
		skippedFiles,
		barrelFiles: new Set(),
		barrelReExports: new Map(),
	};
}

function ignoredFiles(excluded: NonSourceFile[]): NonSourceClassifier {
	return {
		excluded,
		classify: (path) => excluded.find(({ file }) => file === path),
	};
}

test("reuses supplied graphs and per-config pairs when policy removes nothing", () => {
	const graph = graphOf(["/fixture/source.ts"], [], ["/fixture/skipped.ts"]);
	const pair = { tsconfigPath: "/fixture/tsconfig.json", graph };
	const pairs = [pair];
	const input = { graph, pairs, nonSourceCoverage: "pruned" } as const;
	const unchecked = prepareSourceGraphs(input, {});
	const classified = prepareSourceGraphs(input, {
		nonSource: ignoredFiles([]),
		framework: { classify: () => undefined },
	});

	expect(unchecked.graph).toBe(graph);
	expect(unchecked.sourcePairs).toBe(pairs);
	expect(classified.graph).toBe(graph);
	expect(classified.sourcePairs[0]).toBe(pair);
	expect(classified.skippedFiles).toBe(graph.skippedFiles);
	expect(classified.excludedNonSourceFiles).toEqual([]);
	expect(classified.excludedFrameworkGeneratedFiles).toEqual([]);
});

test("prunes Git exclusions ahead of overlapping framework exclusions and preserves coverage policy", () => {
	const authored = "/fixture/source.ts";
	const overlap = "/fixture/.next/types/ignored.ts";
	const generated = "/fixture/.next/types/route.ts";
	const actualRef = reference(authored, overlap);
	const graph = graphOf([authored, overlap, generated], [actualRef], [overlap]);
	const original = structuredClone(graph);
	const overlapReceipt: NonSourceFile = {
		file: overlap,
		reason: "git-ignored",
		directory: ".next",
	};
	const unvisitedReceipt: NonSourceFile = {
		file: "/fixture/unvisited.ts",
		reason: "git-ignored",
		directory: "unvisited.ts",
	};
	const frameworkReceipt: FrameworkGeneratedArtifact = {
		file: generated,
		framework: "next",
		generatedDirectory: "/fixture/.next",
		tsconfigPath: "/fixture/tsconfig.json",
	};
	const classifiers = {
		nonSource: ignoredFiles([unvisitedReceipt, overlapReceipt]),
		framework: {
			classify(file: string): FrameworkGeneratedArtifact | undefined {
				return file === overlap || file === generated
					? { ...frameworkReceipt, file }
					: undefined;
			},
		},
	};
	const pruned = prepareSourceGraphs(
		{ graph, nonSourceCoverage: "pruned" },
		classifiers
	);
	const classified = prepareSourceGraphs(
		{ graph, nonSourceCoverage: "classified" },
		classifiers
	);

	expect(pruned.excludedNonSourceFiles).toEqual([overlapReceipt]);
	expect(classified.excludedNonSourceFiles).toEqual([
		unvisitedReceipt,
		overlapReceipt,
	]);
	expect(pruned.excludedFrameworkGeneratedFiles).toEqual([frameworkReceipt]);
	expect(classified.excludedFrameworkGeneratedFiles).toEqual([
		frameworkReceipt,
	]);
	expect(pruned.graph.imports).toEqual(new Map([[authored, []]]));
	expect(pruned.graph.importedBy.size).toBe(0);
	expect(pruned.skippedFiles).toEqual([]);
	expect(graph).toEqual(original);
});

test("filters each config before merging and aggregates its skipped coverage", () => {
	const shared = "/fixture/shared.ts";
	const excluded = "/fixture/ignored-target.ts";
	const retained = "/fixture/authored-target.ts";
	const brokenA = "/fixture/a-broken.ts";
	const brokenB = "/fixture/b-broken.ts";
	const ignoredReference = reference(shared, excluded);
	const retainedReference = reference(shared, retained);
	const first = {
		tsconfigPath: "/fixture/tsconfig.json",
		graph: graphOf([shared, excluded], [ignoredReference], [brokenA, excluded]),
	};
	const second = {
		tsconfigPath: "/fixture/tsconfig.test.json",
		graph: graphOf([shared, retained], [retainedReference], [brokenB, brokenA]),
	};
	const original = structuredClone(first.graph);
	const receipt: NonSourceFile = {
		file: excluded,
		reason: "git-ignored",
		directory: "ignored-target.ts",
	};
	const result = prepareSourceGraphs(
		{ pairs: [first, second], nonSourceCoverage: "classified" },
		{
			nonSource: ignoredFiles([receipt]),
		}
	);

	expect(result.sourcePairs.map(({ tsconfigPath }) => tsconfigPath)).toEqual([
		first.tsconfigPath,
		second.tsconfigPath,
	]);
	expect(result.sourcePairs[0]?.graph.imports.get(shared)).toEqual([]);
	expect(result.sourcePairs[0]?.graph.skippedFiles).toEqual([brokenA]);
	expect(result.sourcePairs[1]).toBe(second);
	// Both configs resolved the same import syntax to different files. Filtering
	// after merge would deduplicate away the second config's retained reference.
	expect(result.graph?.imports.get(shared)).toEqual([retainedReference]);
	expect(result.graph?.importedBy.get(retained)).toEqual([retainedReference]);
	expect(result.excludedNonSourceFiles).toEqual([receipt]);
	expect(result.skippedFiles).toEqual([brokenA, brokenB]);
	expect(first.graph).toEqual(original);
});
