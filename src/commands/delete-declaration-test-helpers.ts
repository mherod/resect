import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";

export const DELETION_SOURCE =
	"// 😀 Keep heading.\nimport { fee } from './fees';\n/** Remove selected docs. */\nfunction selected(value: number): number { return value + fee; } // Keep trailing.\nexport const retained = fee + 3;\n";
export const DELETION_FILES = {
	"source.ts": DELETION_SOURCE,
	"fees.ts": "export const fee = 2;\n",
	"consumer.ts":
		"import { retained } from './source'; export const result = retained;\n",
	"keep.txt": "unrelated\n",
	"package.json": '{"name":"deletion-fixture","private":true,"type":"module"}',
};

export async function makeDeletionFixture(git = false) {
	const fixture = await makeProject({
		name: "delete-declaration",
		outsideRepo: true,
		git,
		tsconfig: "bundler",
		files: DELETION_FILES,
	});
	const options = {
		file: fixture.path("source.ts"),
		position: DELETION_SOURCE.indexOf("selected(value"),
		verify: false,
	};
	return {
		fixture,
		options,
		project: loadProjectDirect(fixture.path("tsconfig.json")),
		args: [
			"delete-declaration",
			options.file,
			"--position",
			String(options.position),
			"--no-verify",
			"--json",
		],
	};
}
