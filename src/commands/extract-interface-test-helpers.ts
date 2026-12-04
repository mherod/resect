import { createPositionMutationFixture } from "./position-mutation-test-helpers.ts";

export const INTERFACE_SOURCE =
	'// 😀 Keep heading.\nexport class Repository { readonly id: string = "item"; load(value: number): number { return value + 3; } private hidden = 1; }\nexport const retained = 1;\nexport function run() { return new Repository().load(4); }\n';
export const INTERFACE_FILES = {
	"source.ts": INTERFACE_SOURCE,
	"consumer.ts":
		'import { run } from "./source"; export const result = run();\n',
	"keep.txt": "unrelated\n",
	"package.json":
		'{"name":"interface-extraction-fixture","private":true,"type":"module"}',
};

export const makeInterfaceFixture = createPositionMutationFixture({
	command: "extract-interface",
	files: INTERFACE_FILES,
	input: () => ({
		name: "RepositoryContract",
		position: INTERFACE_SOURCE.indexOf("Repository"),
		members: ["load", "id"],
	}),
	positionals: ({ name }) => [name],
	flags: ({ members }) => ["--members", JSON.stringify(members)],
});
