import { createRangeMutationFixture } from "./range-mutation-test-helpers.ts";

export const INTRODUCTION_SOURCE =
	"// 😀 precise expression selection.\nexport function discount(price: number) { return price * 0.9; }\n";
export const INTRODUCTION_FILES = {
	"source.ts": INTRODUCTION_SOURCE,
	"barrel.ts": "export { discount as calculate } from './source';\n",
	"consumer.ts":
		"import { calculate as run } from './barrel'; export const events: string[] = []; function price() { events.push('price'); return 10; } export const result = run(price());\n",
	"keep.txt": "unrelated\n",
};

export const makeParameterIntroductionFixture = createRangeMutationFixture({
	command: "introduce-parameter",
	name: "rate",
	selection: "0.9",
	files: INTRODUCTION_FILES,
});
