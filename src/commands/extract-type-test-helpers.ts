import { createRangeMutationFixture } from "./range-mutation-test-helpers.ts";

export const TYPE_EXTRACTION_SELECTION =
	"{ /* identity */ readonly entity: Entity; active?: boolean }";
export const TYPE_EXTRACTION_SOURCE = `// 😀 preserves type-selection offsets.\nimport type { Entity } from './entity';\nexport const state: ${TYPE_EXTRACTION_SELECTION} = { entity: { id: 'a' } };\n`;
export const TYPE_EXTRACTION_FILES = {
	"source.ts": TYPE_EXTRACTION_SOURCE,
	"entity.ts": "export interface Entity { id: string }\n",
	"consumer.ts":
		"import { state } from './source'; export const result = state.entity.id;\n",
	"keep.txt": "unrelated\n",
};

export const makeTypeExtractionFixture = createRangeMutationFixture({
	command: "extract-type",
	name: "UserState",
	selection: TYPE_EXTRACTION_SELECTION,
	files: TYPE_EXTRACTION_FILES,
});
