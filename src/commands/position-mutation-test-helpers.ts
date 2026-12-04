import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";

export function createPositionMutationFixture<
	Input extends { position: number },
>(config: {
	command: string;
	files: Record<string, string>;
	input: () => Input;
	positionals?: (input: Input) => string[];
	flags?: (input: Input) => string[];
}) {
	return async (git = false) => {
		const fixture = await makeProject({
			name: config.command,
			outsideRepo: true,
			git,
			tsconfig: "bundler",
			files: config.files,
		});
		const input = config.input();
		const options = {
			file: fixture.path("source.ts"),
			...input,
			verify: false,
		};
		return {
			fixture,
			options,
			project: loadProjectDirect(fixture.path("tsconfig.json")),
			args: [
				config.command,
				options.file,
				...(config.positionals?.(input) ?? []),
				"--position",
				String(input.position),
				...(config.flags?.(input) ?? []),
				"--no-verify",
				"--json",
			],
		};
	};
}
