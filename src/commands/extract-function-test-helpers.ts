import { createRangeMutationFixture } from "./range-mutation-test-helpers.ts";

export const EXTRACTION_STATEMENTS =
	"const subtotal = price * quantity;\n  const total = subtotal + fee;";
export const EXTRACTION_SOURCE = `// 😀 preserves UTF-16 selection offsets.\nexport function calculate(price: number, quantity: number, fee: number) {\n  ${EXTRACTION_STATEMENTS}\n  return total;\n}\n`;
export const EXTRACTION_FILES = {
	"source.ts": EXTRACTION_SOURCE,
	"consumer.ts":
		'import { calculate } from "./source"; export const result = calculate(4, 3, 2);\n',
	"keep.txt": "unrelated\n",
};

export const makeFunctionExtractionFixture = createRangeMutationFixture({
	command: "extract-function",
	name: "calculateTotal",
	selection: EXTRACTION_STATEMENTS,
	files: EXTRACTION_FILES,
});
