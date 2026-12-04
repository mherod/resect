import ts from "typescript";
import { makeProject } from "../commands/__test-helpers.ts";
import { loadProject } from "./project.ts";
import { applyTextChanges } from "./text-changes.ts";
import type { TypedSourcePlan } from "./typed-source-plan.ts";

interface ExtractionSettings {
	name?: string;
	files?: Record<string, string>;
	options?: ts.CompilerOptions;
	start?: number;
	end?: number;
}

export function createExtractionAnalyzer<Selection>(
	planner: (
		file: string,
		content: string,
		start: number,
		end: number,
		name: string,
		options: ts.CompilerOptions,
		root: string
	) => TypedSourcePlan<Selection>,
	defaultName: string
) {
	return async (
		source: string,
		selected: string,
		settings: ExtractionSettings = {}
	) => {
		const fixture = await makeProject({
			name: "selected-source-extraction",
			files: { "source.ts": source, ...settings.files },
			tsconfig: "bundler",
			outsideRepo: true,
		});
		const project = loadProject(fixture.path("tsconfig.json"));
		const start = settings.start ?? source.lastIndexOf(selected);
		const end = settings.end ?? start + selected.length;
		const options = { ...project.compilerOptions, ...settings.options };
		const result = planner(
			fixture.path("source.ts"),
			source,
			start,
			end,
			settings.name ?? defaultName,
			options,
			project.rootDir
		);
		return {
			fixture,
			project,
			options,
			source,
			start,
			result,
			updated: applyTextChanges(source, result.changes),
		};
	};
}

export async function evaluateExtractedSource(
	content: string
): Promise<unknown> {
	const javascript = ts.transpile(content, {
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
	});
	const module: { run: () => unknown } = await import(
		`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`
	);
	return module.run();
}
