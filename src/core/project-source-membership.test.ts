import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeProject } from "../commands/__test-helpers.ts";
import { loadProjectDirect } from "./project.ts";
import {
	includesProposedSource,
	proposedSourceMembership,
} from "./project-source-membership.ts";

const membershipCases = [
	{
		config: { include: ["src/**/*.ts"], exclude: ["src/ignored/**"] },
		target: "src/nested/new.ts",
		expected: true,
	},
	{
		config: { include: ["src/**/*.ts"], exclude: ["src/ignored/**"] },
		target: "src/ignored/new.ts",
		expected: false,
	},
	{
		config: { include: ["src/**/*.ts"] },
		target: "other/new.ts",
		expected: false,
	},
	{
		config: { files: ["src/source.ts"] },
		target: "src/new.ts",
		expected: false,
	},
	{
		config: { files: ["src/source.ts", "src/new.ts"], exclude: ["src/new.ts"] },
		target: "src/new.ts",
		expected: true,
	},
	{
		config: { compilerOptions: { outDir: "dist" } },
		target: "dist/new.ts",
		expected: false,
	},
	{ config: {}, target: "node_modules/new.ts", expected: false },
	{ config: { include: ["src"] }, target: "src/nested/new.ts", expected: true },
	{
		config: { include: ["src/**/new?.ts"] },
		target: "src/nested/new1.ts",
		expected: true,
	},
	{
		config: { include: ["src/**/*.ts"] },
		target: "src/new.tsx",
		expected: false,
	},
];

for (const [index, item] of membershipCases.entries()) {
	test(`[BDD:MDEC-010] virtual destination matches real compiler membership ${index}`, async () => {
		const fixture = await makeProject({
			name: "destination-membership",
			outsideRepo: true,
			tsconfig: item.config,
			files: { "src/source.ts": "export {};" },
		});
		const config = fixture.path("tsconfig.json");
		const target = fixture.path(item.target);
		expect(includesProposedSource(config, target)).toBe(item.expected);
		expect(await Bun.file(target).exists()).toBe(false);
		await mkdir(path.dirname(target), { recursive: true });
		await writeFile(target, "export {};");
		expect(loadProjectDirect(config).files.includes(target)).toBe(
			item.expected
		);
	});
}

test("[BDD:MDEC-010] inherited include and exclude rules keep their declaring directory", async () => {
	const fixture = await makeProject({
		name: "destination-inherited",
		outsideRepo: true,
		files: {
			"base/tsconfig.json": JSON.stringify({
				include: ["../src/**/*.ts"],
				exclude: ["../src/private/**"],
			}),
			"config/tsconfig.json": JSON.stringify({
				extends: "../base/tsconfig.json",
			}),
			"src/source.ts": "export {};",
		},
	});
	const config = fixture.path("config/tsconfig.json");
	for (const [relative, expected] of [
		["src/new.ts", true],
		["src/private/new.ts", false],
		["config/src/new.ts", false],
	] as const) {
		const target = fixture.path(relative);
		expect(includesProposedSource(config, target)).toBe(expected);
		await mkdir(path.dirname(target), { recursive: true });
		await writeFile(target, "export {};");
		expect(loadProjectDirect(config).files.includes(target)).toBe(expected);
	}
});

test("[BDD:MDEC-010] compiler extension precedence excludes a shadowed proposed source", async () => {
	const fixture = await makeProject({
		name: "destination-shadowed",
		outsideRepo: true,
		tsconfig: { include: ["src/**/*"] },
		files: { "src/new.ts": "export {};" },
	});
	expect(
		includesProposedSource(
			fixture.path("tsconfig.json"),
			fixture.path("src/new.tsx")
		)
	).toBe(false);
});

test("[BDD:DIRM-006,DIRM-008] one proposed tree proves every final path after removing its old spellings", async () => {
	const fixture = await makeProject({
		name: "directory-membership",
		outsideRepo: true,
		tsconfig: { include: ["src/**/*.ts"], exclude: ["src/private/**"] },
		files: {
			"src/cart/a.ts": "export {};",
			"src/cart/nested/b.ts": "export {};",
		},
	});
	const old = new Set([
		fixture.path("src/cart/a.ts"),
		fixture.path("src/cart/nested/b.ts"),
	]);
	const targets = [
		fixture.path("src/Cart/a.ts"),
		fixture.path("src/Cart/nested/b.ts"),
		fixture.path("src/private/hidden.ts"),
	];
	const included = proposedSourceMembership(
		fixture.path("tsconfig.json"),
		targets,
		new Map(),
		old
	);
	expect(targets.map((file) => included.has(file))).toEqual([
		true,
		true,
		false,
	]);
	expect([...old].some((file) => included.has(file))).toBe(false);
});
