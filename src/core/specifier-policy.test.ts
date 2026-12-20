import { expect, mock, test } from "bun:test";
import type { ProjectConfig } from "../types.ts";
import { chooseSpecifier, prepareMoveSpecifiers } from "./specifier-policy.ts";
import type { WorkspaceInfo } from "./workspace.ts";

const project: ProjectConfig = {
	rootDir: "/repo",
	tsconfigPath: "/repo/tsconfig.json",
	compilerOptions: {},
	pathAliases: new Map([["@/*", ["/repo/b/src/*"]]]),
	include: [],
	exclude: [],
	files: [],
};
const workspace: WorkspaceInfo = {
	root: "/repo",
	type: "pnpm",
	patterns: ["a", "b"],
	packages: [
		{ name: "a", path: "/repo/a", packageJsonPath: "/repo/a/package.json" },
		{
			name: "b",
			path: "/repo/b",
			packageJsonPath: "/repo/b/package.json",
			srcDir: "src",
			barrelFiles: ["/repo/b/src/feature/index.ts"],
			exports: {
				"./public": {
					types: "./dist/feature/index.d.ts",
					import: "./dist/feature/index.js",
				},
				"./feature/single": "./dist/feature/single.js",
			},
		},
	],
};
const oldPath = "/repo/a/src/old.ts";
const fromFile = "/repo/b/src/use.ts";
const target = "/repo/b/src/feature/value.ts";

function direct(
	move: ReturnType<typeof prepareMoveSpecifiers>,
	specifier: string
) {
	return chooseSpecifier({
		kind: "move-reference",
		move,
		reference: { sourceFile: fromFile, specifier },
		via: "direct",
	});
}

test("moves can publish through an existing folder barrel while extraction cannot", () => {
	const move = prepareMoveSpecifiers({
		project,
		workspace,
		oldPath,
		newPath: target,
	});
	expect(direct(move, "../../a/src/old")).toBe("b/public");
	const extract = {
		kind: "extraction",
		fromFile,
		target,
		workspace,
		keepExtension: true,
		addingToBarrel: false,
	} as const;
	expect(chooseSpecifier(extract)).toBe("./feature/value.ts");
	expect(chooseSpecifier({ ...extract, fromFile: oldPath })).toBe(
		"b/src/feature/value"
	);
});

test("a dedicated route wins over the folder even with an explicit relative preference", () => {
	const newPath = "/repo/b/src/feature/single.ts";
	const move = prepareMoveSpecifiers({
		project,
		workspace,
		oldPath,
		newPath,
		prefer: "relative",
	});
	expect(direct(move, "../../a/src/old")).toBe("b/feature/single");
});

test("an unknown owner at either end keeps direct and barrel fallbacks separate", () => {
	const outside = "/repo/shared/item.ts";
	for (const [source, destination, expected] of [
		[outside, target, "./feature/value"],
		[oldPath, outside, "../../shared/item"],
	] as const) {
		const move = prepareMoveSpecifiers({
			project,
			workspace,
			oldPath: source,
			newPath: destination,
		});
		expect(move.crossPackage).toBe(false);
		expect(direct(move, "./old")).toBe(expected);
		expect(
			chooseSpecifier({
				kind: "move-reference",
				move,
				via: "barrel-binding",
				reference: { sourceFile: fromFile, specifier: "a" },
			})
		).toBe("a");
	}
});

test("default styles, shortest ties, declarations and explicit indexes retain their spelling", () => {
	const samePackage = {
		project,
		oldPath: "/repo/b/src/old.ts",
		newPath: "/repo/b/src/item.ts",
	};
	const move = prepareMoveSpecifiers(samePackage);
	expect(direct(move, "@/old")).toBe("@/item");
	expect(direct(move, "./old")).toBe("./item");
	expect(
		direct(
			prepareMoveSpecifiers({ ...samePackage, prefer: "shortest" }),
			"@/old"
		)
	).toBe("./item");
	const declaration = prepareMoveSpecifiers({
		...samePackage,
		newPath: "/repo/b/src/nested/value.d.ts",
	});
	expect(direct(declaration, "@/old")).toBe("@/nested/value");
	const index = { ...samePackage, newPath: "/repo/b/src/nested/index.ts" };
	expect(direct(prepareMoveSpecifiers(index), "./old")).toBe("./nested");
	expect(direct(prepareMoveSpecifiers(index), "./old.ts")).toBe(
		"./nested/index.ts"
	);
	expect(
		direct(prepareMoveSpecifiers({ ...index, extensions: "explicit" }), "./old")
	).toBe("./nested/index.ts");
});

test("only a bare import changing to relative needs defining-sibling analysis", () => {
	const findSibling = mock(() => target);
	const request = {
		kind: "internal-import",
		project,
		fromFile,
		target: "/repo/b/src/feature/index.ts",
		specifier: "b/public",
		preferRelative: false,
		findSibling,
	} as const;
	expect(chooseSpecifier(request)).toBe("b/public");
	expect(chooseSpecifier({ ...request, specifier: "../feature" })).toBe(
		"./feature"
	);
	expect(findSibling).not.toHaveBeenCalled();
	expect(chooseSpecifier({ ...request, preferRelative: true })).toBe(
		"./feature/value"
	);
	expect(findSibling).toHaveBeenCalledTimes(1);
	expect(
		chooseSpecifier({
			...request,
			preferRelative: true,
			findSibling: () => null,
		})
	).toBe("./feature");
});
