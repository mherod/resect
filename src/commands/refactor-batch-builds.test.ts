import { expect, test } from "bun:test";
import path from "node:path";
import { cleanup, makeFixture } from "./__test-helpers.ts";
import { planRefactorBuilds } from "./refactor-batch-builds.ts";

test("writes in a nested workspace schedule only the owning package build", async () => {
	const root = await makeFixture(
		"nested-batch-builds",
		{
			"package.json":
				'{"private":true,"workspaces":["packages/*","packages/*/plugins/*"]}',
			"packages/app/package.json":
				'{"name":"a-parent","scripts":{"build":"node build.cjs"}}',
			"packages/app/plugins/sub/package.json":
				'{"name":"z-child","scripts":{"build":"node build.cjs"}}',
			"packages/app/plugins/sub/existing.ts": "export const child = true;\n",
		},
		{ outsideRepo: true }
	);
	try {
		const child = path.join(root, "packages/app/plugins/sub");
		const builds = await planRefactorBuilds(root, [
			path.join(child, "existing.ts"),
			path.join(child, "generated.ts"),
		]);
		expect(builds).toEqual([
			{ name: "z-child", cwd: child, command: ["npm", "run", "build"] },
		]);
	} finally {
		await cleanup(root);
	}
});
