import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";

export async function makeCompilerInputFixture(source: string) {
	const fixture = await makeProject({
		name: "typed-selection-context",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"source.ts": source,
			"node_modules/external/package.json": '{"types":"./index.d.ts"}',
			"node_modules/external/index.d.ts":
				"export interface Value { value: number }",
			"node_modules/external/other.d.ts":
				"export interface Value { value: number }",
		},
	});
	return {
		file: fixture.path("source.ts"),
		project: loadProjectDirect(fixture.path("tsconfig.json")),
		async change(kind: "declaration" | "package" | "candidate") {
			if (kind === "declaration") {
				await Bun.write(
					fixture.path("node_modules/external/index.d.ts"),
					"export interface Value { value: string }"
				);
			} else if (kind === "package") {
				await Bun.write(
					fixture.path("node_modules/external/package.json"),
					'{"types":"./other.d.ts"}'
				);
			} else {
				// The absent candidate takes precedence over package metadata.
				await Bun.write(
					fixture.path("node_modules/external.ts"),
					"export interface Value { value: string }"
				);
			}
		},
	};
}
