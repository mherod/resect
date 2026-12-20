import { afterEach, expect, test } from "bun:test";
import { type FileSystem, getRuntime, setRuntime } from "../runtime/index.ts";
import {
	applySpecifierChanges,
	planSpecifierEdits,
	type SpecifierChange,
} from "./specifier-edits.ts";
import {
	applyStructuredEdits,
	createStructuredEdit,
	serializeStructuredEdits,
} from "./text-changes.ts";

const runtime = getRuntime();
afterEach(() => {
	setRuntime(runtime);
});

const statement = 'import { item } from "./dep";\n';
const renamed = 'import { item } from "@app/module";\n';

function change(file: string, line = 1): SpecifierChange {
	return {
		file,
		line,
		oldSpecifier: "./dep",
		newSpecifier: "@app/module",
		strategy: "declared",
	};
}

function exact(file: string, source: string, next: string): SpecifierChange {
	const edit = createStructuredEdit(file, source, next);
	if (!edit) {
		throw new Error("Expected an exact edit");
	}
	return { ...change(file), edits: [edit] };
}

async function rejectedSpecifierMessage(
	task: Promise<unknown>
): Promise<string> {
	try {
		await task;
	} catch (error) {
		if (error instanceof Error) {
			return error.message;
		}
		throw error;
	}
	throw new Error("Expected a specifier edit failure");
}

function setup(
	initial: Record<string, string>,
	overrides: Partial<FileSystem> = {}
) {
	const contents = new Map(Object.entries(initial));
	const writes: string[] = [];
	setRuntime({
		...runtime,
		fs: {
			...runtime.fs,
			async readFile(file) {
				const content = contents.get(file);
				if (content === undefined) {
					throw new Error(`Unreadable input: ${file}`);
				}
				return content;
			},
			async writeFile(file, content) {
				writes.push(file);
				contents.set(
					file,
					typeof content === "string"
						? content
						: new TextDecoder().decode(content)
				);
			},
			...overrides,
		},
	});
	return { contents, writes };
}

test("semantic changes target module syntax only and preserve file and edit order", async () => {
	const source = [
		statement.trimEnd(),
		'const url = "./dep"; // "./dep"',
		'export { value } from "./dep";',
		'const lazy = import("./dep");',
		'const config = { path: "./dep" };',
		"",
	].join("\r\n");
	const next = source
		.replaceAll('from "./dep"', 'from "@app/module"')
		.replace('import("./dep")', 'import("@app/module")');
	const { contents, writes } = setup({ "a.ts": source, "z.ts": statement });
	const changes = [
		change("z.ts"),
		change("a.ts", 4),
		change("a.ts"),
		change("a.ts", 3),
		change("a.ts", 3),
	];
	const edits = await planSpecifierEdits(changes);
	expect(edits.map((e) => e.file)).toEqual(["z.ts", "a.ts"]);
	expect(writes).toEqual([]);
	const end = source.indexOf("const config");
	expect(serializeStructuredEdits(edits)).toEqual([
		{
			file: "z.ts",
			start: 0,
			end: statement.length,
			oldText: statement,
			newText: renamed,
		},
		{
			file: "a.ts",
			start: 0,
			end,
			oldText: source.slice(0, end),
			newText: next.slice(0, next.indexOf("const config")),
		},
	]);
	await applySpecifierChanges(changes);
	expect(contents.get("a.ts")).toBe(next);
	expect(contents.get("z.ts")).toBe(renamed);
	expect(writes.sort()).toEqual(["a.ts", "z.ts"]);
});

test("exact and semantic records share original coordinates and exact edits supersede lookup", async () => {
	const file = "mixed.ts";
	const second = 'export { canonical as local } from "./dep";\n';
	const source = statement + second;
	const next = second.replace("canonical", "original");
	const { contents, writes } = setup({ [file]: source });
	const binding = { ...exact(file, source, statement + next), line: 2 };
	const changes = [
		binding,
		change(file),
		binding,
		{ ...change(file, 2), edits: [] },
	];
	const edits = await planSpecifierEdits(changes);
	expect(edits).toHaveLength(1);
	expect(applyStructuredEdits(source, edits)).toBe(renamed + next);
	expect(writes).toEqual([]);
	await applySpecifierChanges(changes);
	expect(contents.get(file)).toBe(renamed + next);
	expect(writes).toEqual([file]);
});

test("exact-only binding replacements preserve the original specifier and diff metadata", async () => {
	const file = "binding.ts";
	const source = `// before\n${statement}`;
	const target = source.replace("item", "canonical as item");
	const { contents } = setup({ [file]: source });
	const edits = [{ ...exact(file, source, target), line: 2 }];
	const preview = await planSpecifierEdits(edits);
	expect(preview[0]?.line).toBe(2);
	expect(Object.keys(preview[0] ?? {})).not.toContain("line");
	expect(applyStructuredEdits(source, preview)).toBe(target);
	await applySpecifierChanges(edits);
	expect(contents.get(file)).toBe(target);
});

test("empty, unmatched, unchanged and unreadable semantic inputs yield no writes", async () => {
	const file = "empty.ts";
	const { writes } = setup({ [file]: statement });
	const inputs = [
		change("missing.ts"),
		change(file, 99),
		{ ...change(file), newSpecifier: "./dep" },
		{ ...change(file), edits: [] },
	];
	expect(await planSpecifierEdits([])).toEqual([]);
	expect(await planSpecifierEdits(inputs)).toEqual([]);
	await applySpecifierChanges([]);
	await applySpecifierChanges(inputs);
	expect(writes).toEqual([]);
});

test("unreadable exact inputs or stale original spans block all writes, including valid siblings", async () => {
	const { contents, writes } = setup({
		"ok.ts": statement,
		"stale.ts": renamed,
	});
	const missing = change("absent.ts");
	for (const edits of [[], exact(missing.file, statement, renamed).edits]) {
		const records = [change("ok.ts"), missing, { ...missing, edits }];
		expect(
			await rejectedSpecifierMessage(planSpecifierEdits(records))
		).toContain("Unreadable input");
		expect(
			await rejectedSpecifierMessage(applySpecifierChanges(records))
		).toContain("Unreadable input");
	}
	const stale = exact("stale.ts", statement, renamed);
	expect(
		await rejectedSpecifierMessage(
			applySpecifierChanges([change("ok.ts"), stale])
		)
	).toContain("does not match");
	expect(contents.get("ok.ts")).toBe(statement);
	expect(contents.get(stale.file)).toBe(renamed);
	expect(writes).toEqual([]);
});

test.each([
	"read",
	"stale",
])("apply-time %s failure leaves the changed input alone", async (kind) => {
	let reads = 0;
	const { writes } = setup(
		{},
		{
			async readFile() {
				reads++;
				if (reads === 1) {
					return statement;
				}
				if (kind === "read") {
					throw new Error("apply read failed");
				}
				return renamed;
			},
		}
	);
	expect(
		await rejectedSpecifierMessage(applySpecifierChanges([change("input.ts")]))
	).toContain(kind === "read" ? "apply read failed" : "does not match");
	expect(reads).toBe(2);
	expect(writes).toEqual([]);
});

test("a failed writer stops new scheduling and rejects only after all four started writes settle", async () => {
	const paths = Array.from({ length: 7 }, (_, i) => `input-${i}.ts`);
	const failure = new Error("write failed");
	const failed = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const started: string[] = [];
	const finished: string[] = [];
	setup(Object.fromEntries(paths.map((file) => [file, statement])), {
		async writeFile(file) {
			started.push(file);
			if (file === paths[0]) {
				failed.resolve();
				throw failure;
			}
			await release.promise;
			finished.push(file);
		},
	});
	let finishedAtRejection: number | undefined;
	const done = applySpecifierChanges(paths.map((file) => change(file))).catch(
		(error: unknown) => {
			finishedAtRejection = finished.length;
			return error;
		}
	);
	await failed.promise;
	await new Promise<void>((resolve) => setImmediate(resolve));
	const rejectedEarly = finishedAtRejection !== undefined;
	release.resolve();
	expect(await done).toBe(failure);
	expect(started).toEqual(paths.slice(0, 4));
	expect(rejectedEarly).toBe(false);
	expect(finishedAtRejection).toBe(3);
	expect(finished.sort()).toEqual(paths.slice(1, 4));
});
