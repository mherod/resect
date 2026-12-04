import { createRangeMutationFixture } from "./range-mutation-test-helpers.ts";

export const CONSTANT_EXTRACTION_SELECTION =
	"price /* unit */ * quantity + fee";
export const CONSTANT_EXTRACTION_SOURCE = `// 😀 preserves expression offsets.\nimport { fee } from './fees';\nexport function calculate(price: number, quantity: number) { return ${CONSTANT_EXTRACTION_SELECTION}; }\n`;
export const CONSTANT_EXTRACTION_FILES = {
	"source.ts": CONSTANT_EXTRACTION_SOURCE,
	"fees.ts": "export const fee = 2;\n",
	"consumer.ts":
		"import { calculate } from './source'; export const result = calculate(3, 4);\n",
	"keep.txt": "unrelated\n",
};

export const makeConstantExtractionFixture = createRangeMutationFixture({
	command: "extract-constant",
	name: "total",
	selection: CONSTANT_EXTRACTION_SELECTION,
	files: CONSTANT_EXTRACTION_FILES,
});
