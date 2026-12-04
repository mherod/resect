import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";

export function createRangeMutationFixture(config: {
	command: string;
	name: string;
	selection: string;
	files: Record<string, string> & { "source.ts": string };
}) {
	return async (git = false) => {
		const fixture = await makeProject({
			name: config.command,
			outsideRepo: true,
			git,
			tsconfig: "bundler",
			files: config.files,
		});
		const start = config.files["source.ts"].indexOf(config.selection);
		if (start < 0) {
			throw new Error(`Missing ${config.command} fixture selection`);
		}
		const options = {
			file: fixture.path("source.ts"),
			name: config.name,
			start,
			end: start + config.selection.length,
			verify: false,
		};
		return {
			fixture,
			options,
			project: loadProjectDirect(fixture.path("tsconfig.json")),
			args: [
				config.command,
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
	};
}
