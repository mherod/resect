import { executeExtractComponent, runExtractCommon } from "../index.ts";
import { makeProject } from "./__test-helpers.ts";

export type Extraction = "component" | "common";

const DATE_FUNCTION = `function formatDate(input: Date): string {
  const iso = input.toISOString();
  const parts = iso.split("T");
  return parts[0] ?? "";
}
`;

export async function extractionFixture(
	kind: Extraction,
	options: {
		files?: Record<string, string>;
		git?: boolean;
		types?: string[];
		target?: string;
	} = {}
) {
	const files: Record<string, string> =
		kind === "component"
			? {
					"globals.d.ts":
						"declare namespace JSX { interface IntrinsicElements { [name: string]: unknown; } interface Element {} }\n",
					"Card.tsx":
						"export function Card() { return <aside>Hello</aside>; }\n",
				}
			: {
					"a.ts": `export ${DATE_FUNCTION}`,
					"b.ts": `${DATE_FUNCTION}\nexport const today = formatDate(new Date());\n`,
				};
	Object.assign(files, options.files);
	const project = await makeProject({
		name: `extract-journal-${kind}`,
		outsideRepo: true,
		git: options.git ?? true,
		tsconfig: {
			compilerOptions: {
				jsx: "preserve",
				module: "ESNext",
				moduleResolution: "Bundler",
				target: "ES2020",
				strict: true,
				noEmit: true,
				types: options.types ?? [],
			},
			include: ["**/*.ts", "**/*.tsx"],
		},
		files,
	});
	const target =
		options.target ?? (kind === "component" ? "Part.tsx" : "shared.ts");
	return {
		...project,
		files,
		target,
		cliArgs:
			kind === "component"
				? [
						"extract-component",
						project.path("Card.tsx"),
						"aside",
						project.path(target),
					]
				: ["extract-common", project.dir, "--output", project.path(target)],
		mcpArgs:
			kind === "component"
				? {
						file: project.path("Card.tsx"),
						selector: "aside",
						newFile: project.path(target),
					}
				: { directory: project.dir, output: project.path(target) },
		apply: async (
			journal: boolean,
			applyOptions: { dryRun?: boolean; force?: boolean; output?: boolean } = {}
		) =>
			kind === "component"
				? executeExtractComponent({
						...applyOptions,
						file: project.path("Card.tsx"),
						selector: "aside",
						newFile: project.path(target),
						journal,
					})
				: runExtractCommon({
						...applyOptions,
						directory: project.dir,
						output:
							applyOptions.output === false ? undefined : project.path(target),
						threshold: 0.95,
						journal,
					}),
	};
}
