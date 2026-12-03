import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";

export async function makeModuleMutationFixture<
	T extends Record<string, string>,
>(files: T, git = false, mode: "propagation" | "conversion" = "propagation") {
	const fixture = await makeProject({
		name: `${mode}-mutation`,
		files,
		tsconfig: "bundler",
		outsideRepo: true,
		git,
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const options = {
		file: fixture.path("source.ts"),
		oldName: "foo",
		newName: mode === "propagation" ? "bar" : "default",
		...(mode === "propagation" ? { propagate: true } : {}),
		verify: false,
	};
	return { fixture, files, project, options };
}
