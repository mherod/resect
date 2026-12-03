import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";

export const EXTRACTION_STATEMENTS =
	"const subtotal = price * quantity;\n  const total = subtotal + fee;";
export const EXTRACTION_SOURCE = `// 😀 preserves UTF-16 selection offsets.\nexport function calculate(price: number, quantity: number, fee: number) {\n  ${EXTRACTION_STATEMENTS}\n  return total;\n}\n`;
export const EXTRACTION_FILES = {
	"source.ts": EXTRACTION_SOURCE,
	"consumer.ts":
		'import { calculate } from "./source"; export const result = calculate(4, 3, 2);\n',
	"keep.txt": "unrelated\n",
};

export async function makeFunctionExtractionFixture(git = false) {
	const fixture = await makeProject({
		name: "function-extraction",
		outsideRepo: true,
		git,
		tsconfig: "bundler",
		files: EXTRACTION_FILES,
	});
	const start = EXTRACTION_SOURCE.indexOf(EXTRACTION_STATEMENTS);
	const options = {
		file: fixture.path("source.ts"),
		name: "calculateTotal",
		start,
		end: start + EXTRACTION_STATEMENTS.length,
		verify: false,
	};
	return {
		fixture,
		options,
		project: loadProjectDirect(fixture.path("tsconfig.json")),
		args: [
			"extract-function",
			options.file,
			options.name,
			"--start",
			String(options.start),
			"--end",
			String(options.end),
			"--no-verify",
			"--json",
		],
	};
}
