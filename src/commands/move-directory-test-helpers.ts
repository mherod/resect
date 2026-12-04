import { mkdir } from "node:fs/promises";
import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";

export async function directoryFixture(
	extra: Record<string, string> = {},
	git = false
) {
	const files = await makeProject({
		name: "move-directory",
		outsideRepo: true,
		git,
		tsconfig: "bundler",
		files: {
			"package.json": '{"name":"directory-fixture","private":true}',
			"src/cart/a.ts":
				'import { b } from "./nested/b";\nexport const a = b + 1;\n',
			"src/cart/nested/b.ts":
				'import { value } from "../../value";\nexport const b = value;\n',
			"src/cart/index.ts":
				'export { a } from "./a";\nexport * from "./nested/b";\n',
			"src/value.ts": "export const value = 2;\n",
			"src/use.ts": 'import { a } from "./cart";\nexport const result = a;\n',
			"src/lazy.ts": 'export const lazy = () => import("./cart/nested/b");\n',
			...extra,
		},
	});
	await mkdir(files.path("src/cart/empty"));
	return {
		files,
		project: loadProjectDirect(files.path("tsconfig.json")),
		source: files.path("src/cart"),
		target: files.path("src/domain/cart"),
	};
}
