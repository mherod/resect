import { loadProjectDirect } from "../core/project.ts";
import type { SignatureParameter } from "../core/signature-change-input.ts";
import { makeProject } from "./__test-helpers.ts";

export const SIGNATURE_SOURCE =
	"// 😀 original offsets remain public call identities.\nexport function format(value: number, label: string) { return label + value; }\n";
export const SIGNATURE_FILES = {
	"source.ts": SIGNATURE_SOURCE,
	"barrel.ts": "export { format as render } from './source';\n",
	"consumer.ts":
		"import { render as show } from './barrel'; export const result = show(3, 'x');\n",
	"keep.txt": "unrelated\n",
};

export async function makeSignatureFixture(git = false) {
	const fixture = await makeProject({
		name: "change-signature",
		outsideRepo: true,
		git,
		tsconfig: "bundler",
		files: SIGNATURE_FILES,
	});
	const parameters: SignatureParameter[] = [
		{ from: 1, name: "prefix" },
		{ from: 0 },
	];
	const options = {
		file: fixture.path("source.ts"),
		position: SIGNATURE_SOURCE.indexOf("format"),
		parameters,
		verify: false,
	};
	return {
		fixture,
		project: loadProjectDirect(fixture.path("tsconfig.json")),
		options,
		args: [
			"change-signature",
			options.file,
			"--position",
			String(options.position),
			"--parameters",
			JSON.stringify(parameters),
			"--no-verify",
			"--json",
		],
	};
}
