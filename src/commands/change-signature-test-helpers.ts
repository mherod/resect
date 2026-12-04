import type { SignatureParameter } from "../core/signature-change-input.ts";
import { createPositionMutationFixture } from "./position-mutation-test-helpers.ts";

export const SIGNATURE_SOURCE =
	"// 😀 original offsets remain public call identities.\nexport function format(value: number, label: string) { return label + value; }\n";
export const SIGNATURE_FILES = {
	"source.ts": SIGNATURE_SOURCE,
	"barrel.ts": "export { format as render } from './source';\n",
	"consumer.ts":
		"import { render as show } from './barrel'; export const result = show(3, 'x');\n",
	"keep.txt": "unrelated\n",
};

export const makeSignatureFixture = createPositionMutationFixture({
	command: "change-signature",
	files: SIGNATURE_FILES,
	input: () => {
		const parameters: SignatureParameter[] = [
			{ from: 1, name: "prefix" },
			{ from: 0 },
		];
		return { position: SIGNATURE_SOURCE.indexOf("format"), parameters };
	},
	flags: ({ parameters }) => ["--parameters", JSON.stringify(parameters)],
});
