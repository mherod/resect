import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";
import type { RenameOptions } from "./rename.ts";

export async function makePropagationFixture<T extends Record<string, string>>(
	files: T,
	git = false
) {
	const fixture = await makeProject({
		name: "propagation-mutation",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
		git,
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const options: RenameOptions = {
		file: fixture.path("source.ts"),
		oldName: "foo",
		newName: "bar",
		propagate: true,
		verify: false,
	};
	return { fixture, files, project, options };
}
