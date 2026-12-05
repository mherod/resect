import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanup, makeTempDir } from "../commands/__test-helpers.ts";
import { withRefactorBatchLock } from "./refactor-batch-lock.ts";

const lockModule = fileURLToPath(
	new URL("./refactor-batch-lock.ts", import.meta.url)
);

function startOwner(root: string, body: string) {
	return Bun.spawn(
		[
			process.execPath,
			"-e",
			`import { withRefactorBatchLock } from ${JSON.stringify(lockModule)};
await withRefactorBatchLock(${JSON.stringify(root)}, async () => { ${body} });`,
		],
		{ stdin: "pipe", stdout: "pipe", stderr: "inherit" }
	);
}

test("a separate live owner blocks the same checkout until it releases its claim", async () => {
	const root = await makeTempDir("batch-lock");
	const otherRoot = await makeTempDir("other-batch-lock");
	try {
		const owner = startOwner(
			root,
			'console.log("ready"); await Bun.stdin.text();'
		);
		const output = owner.stdout.getReader();
		try {
			const { value } = await output.read();
			expect(new TextDecoder().decode(value)).toContain("ready");
			await assert.rejects(
				withRefactorBatchLock(root, async () => Promise.resolve("ran")),
				/Another refactor batch already owns/u
			);
			expect(
				await withRefactorBatchLock(otherRoot, async () =>
					Promise.resolve("independent")
				)
			).toBe("independent");
		} finally {
			output.releaseLock();
			await owner.stdin.end();
			await owner.exited;
		}
		expect(owner.exitCode).toBe(0);
		expect(
			await withRefactorBatchLock(root, async () =>
				Promise.resolve("reacquired")
			)
		).toBe("reacquired");
	} finally {
		await cleanup(root);
		await cleanup(otherRoot);
	}
});

test("a new process can recover the checkout after the lock owner exits abruptly", async () => {
	const root = await makeTempDir("abandoned-batch-lock");
	try {
		const owner = startOwner(root, 'console.log("locked"); process.exit(0);');
		const stdout = await new Response(owner.stdout).text();
		await owner.exited;
		expect(owner.exitCode).toBe(0);
		expect(stdout).toContain("locked");
		expect(
			await withRefactorBatchLock(root, async () =>
				Promise.resolve("recovered")
			)
		).toBe("recovered");
	} finally {
		await cleanup(root);
	}
});
