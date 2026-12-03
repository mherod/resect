import { expect, test } from "bun:test";
import { symlink } from "node:fs/promises";
import path from "node:path";
import {
	initializeGitRepository,
	makeProject,
	runGitCommand,
} from "../commands/__test-helpers.ts";
import { prepareOperationJournal } from "./journal.ts";

async function repository() {
	return makeProject({
		name: "journal-planned-paths",
		outsideRepo: true,
		git: true,
		files: {
			"a.ts": "export const value = 1;\n",
			".gitignore": "ignored/\nnested/\n",
		},
	});
}

test("journal preflight accepts tracked and new nested paths", async () => {
	const fixture = await repository();
	const context = await prepareOperationJournal(fixture.dir, true, [
		fixture.path("a.ts"),
		fixture.path("new/deep/output.ts"),
	]);
	expect(context?.baseRevision).toBeString();
	expect(await Bun.file(fixture.path("new/deep/output.ts")).exists()).toBe(
		false
	);
});

test("journal preflight accepts tracked files that match an ignore rule", async () => {
	const fixture = await repository();
	await Bun.write(
		fixture.path("ignored/tracked.ts"),
		"export const tracked = true;\n"
	);
	await runGitCommand(fixture.dir, ["add", "--force", "ignored/tracked.ts"]);
	await runGitCommand(fixture.dir, ["commit", "-m", "track ignored file"]);
	const context = await prepareOperationJournal(fixture.dir, true, [
		fixture.path("ignored/tracked.ts"),
	]);
	expect(context?.baseRevision).toBeString();
});

for (const exists of [false, true]) {
	test(`journal preflight refuses ${exists ? "existing" : "new"} ignored untracked targets`, async () => {
		const fixture = await repository();
		const target = fixture.path("ignored/output.ts");
		if (exists) {
			await Bun.write(target, "keep ignored content\n");
		}
		const error = await prepareOperationJournal(fixture.dir, true, [
			fixture.path("a.ts"),
			target,
		]).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(Error);
		expect(error).toMatchObject({
			message: expect.stringMatching(/ignored|untracked/i),
		});
		if (exists) {
			expect(await Bun.file(target).text()).toBe("keep ignored content\n");
		} else {
			expect(await Bun.file(target).exists()).toBe(false);
		}
	});
}

test("journal preflight refuses outside-repository targets", async () => {
	const fixture = await repository();
	const error = await prepareOperationJournal(fixture.dir, true, [
		path.join(fixture.dir, "..", "outside-output.ts"),
	]).catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(Error);
	expect(error).toMatchObject({
		message: expect.stringMatching(/outside|same Git repository/i),
	});
});

test("journal preflight refuses a tracked symbolic-link write target", async () => {
	const fixture = await repository();
	await symlink("a.ts", fixture.path("linked.ts"));
	await runGitCommand(fixture.dir, ["add", "linked.ts"]);
	await runGitCommand(fixture.dir, ["commit", "-m", "track link"]);
	const error = await prepareOperationJournal(fixture.dir, true, [
		fixture.path("linked.ts"),
	]).catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(Error);
	expect(error).toMatchObject({
		message: expect.stringMatching(/symbolic|symlink/i),
	});
	expect(await Bun.file(fixture.path("a.ts")).text()).toBe(
		"export const value = 1;\n"
	);
});

for (const file of ["new.ts", "existing.ts"]) {
	test(`journal preflight refuses an escaped parent symlink for ${file}`, async () => {
		const fixture = await repository();
		const outside = await makeProject({
			name: "journal-symlink-outside",
			outsideRepo: true,
			files: { "existing.ts": "outside contents\n" },
		});
		await symlink(outside.dir, fixture.path("linked"));
		await runGitCommand(fixture.dir, ["add", "linked"]);
		await runGitCommand(fixture.dir, ["commit", "-m", "track directory link"]);
		const error = await prepareOperationJournal(fixture.dir, true, [
			fixture.path(`linked/${file}`),
		]).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(Error);
		expect(error).toMatchObject({
			message: expect.stringMatching(/symbolic|outside/i),
		});
		expect(await Bun.file(outside.path("existing.ts")).text()).toBe(
			"outside contents\n"
		);
		expect(await Bun.file(outside.path("new.ts")).exists()).toBe(false);
	});
}

test("journal preflight refuses a nested repository", async () => {
	const fixture = await repository();
	await Bun.write(fixture.path("nested/a.ts"), "export const nested = true;\n");
	await initializeGitRepository(fixture.path("nested"));
	const error = await prepareOperationJournal(fixture.dir, true, [
		fixture.path("nested/output.ts"),
	]).catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(Error);
	expect(error).toMatchObject({
		message: expect.stringMatching(/same Git repository|nested repository/i),
	});
});

test("journal preflight reserves its own history path", async () => {
	const fixture = await repository();
	const error = await prepareOperationJournal(fixture.dir, true, [
		fixture.path(".resect/history.json"),
	]).catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(Error);
	expect(error).toMatchObject({ message: expect.stringMatching(/history/i) });
});

test("journal path checks remain opt-in", async () => {
	const fixture = await repository();
	expect(
		await prepareOperationJournal(fixture.dir, false, [
			fixture.path("ignored/output.ts"),
		])
	).toBeNull();
});
