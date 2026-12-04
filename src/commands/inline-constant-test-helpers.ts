import { createPositionMutationFixture } from "./position-mutation-test-helpers.ts";

export const INLINING_SOURCE =
	"// 😀 Keep heading.\nexport function run() { const selected = 2 + 3; return selected * 4; }\nexport const retained = 1;\n";
export const INLINING_FILES = {
	"source.ts": INLINING_SOURCE,
	"consumer.ts":
		"import { run } from './source'; export const result = run();\n",
	"keep.txt": "unrelated\n",
	"package.json":
		'{"name":"constant-inlining-fixture","private":true,"type":"module"}',
};

export const makeInliningFixture = createPositionMutationFixture({
	command: "inline-constant",
	files: INLINING_FILES,
	input: () => ({
		position: INLINING_SOURCE.indexOf("selected ="),
	}),
});
