import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";

export const INTRODUCTION_SOURCE =
	"// 😀 precise expression selection.\nexport function discount(price: number) { return price * 0.9; }\n";
export const INTRODUCTION_FILES = {
	"source.ts": INTRODUCTION_SOURCE,
	"barrel.ts": "export { discount as calculate } from './source';\n",
	"consumer.ts":
		"import { calculate as run } from './barrel'; export const events: string[] = []; function price() { events.push('price'); return 10; } export const result = run(price());\n",
	"keep.txt": "unrelated\n",
};

export async function makeParameterIntroductionFixture(git = false) {
	const fixture = await makeProject({
		name: "introduce-parameter",
		outsideRepo: true,
		git,
		tsconfig: "bundler",
		files: INTRODUCTION_FILES,
	});
	const start = INTRODUCTION_SOURCE.indexOf("0.9");
	const options = {
		file: fixture.path("source.ts"),
		name: "rate",
		start,
		end: start + 3,
		verify: false,
	};
	return {
		fixture,
		options,
		project: loadProjectDirect(fixture.path("tsconfig.json")),
		args: [
			"introduce-parameter",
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
