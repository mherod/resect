import { createPositionMutationFixture } from "./position-mutation-test-helpers.ts";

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

export const makeDeletionFixture = createPositionMutationFixture({
	command: "delete-declaration",
	files: DELETION_FILES,
	input: () => ({
		position: DELETION_SOURCE.indexOf("selected(value"),
	}),
});
