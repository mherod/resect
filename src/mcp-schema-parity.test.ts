import { describe, expect, test } from "bun:test";
import path from "node:path";
import { z } from "zod";
import {
	cleanup,
	makeFixture,
	makeProject,
	makeTempDir,
	parseMcpTextPayload,
} from "./commands/__test-helpers.ts";
import {
	CHANGE_SIGNATURE_OPTIONS,
	CHANGE_SIGNATURE_POSITIONALS,
} from "./commands/change-signature-descriptors.ts";
import {
	makeSignatureFixture,
	SIGNATURE_SOURCE,
} from "./commands/change-signature-test-helpers.ts";
import type { CommandDescriptor } from "./commands/command-descriptor.ts";
import { COMMAND_SPECS, cliHelp } from "./commands/command-spec.ts";
import {
	DELETION_SOURCE,
	makeDeletionFixture,
} from "./commands/delete-declaration-test-helpers.ts";
import { makeConstantExtractionFixture } from "./commands/extract-constant-test-helpers.ts";
import { makeFunctionExtractionFixture } from "./commands/extract-function-test-helpers.ts";
import {
	EXTRACT_INTERFACE_OPTIONS,
	EXTRACT_INTERFACE_POSITIONALS,
} from "./commands/extract-interface-descriptors.ts";
import {
	INTERFACE_SOURCE,
	makeInterfaceFixture,
} from "./commands/extract-interface-test-helpers.ts";
import {
	INLINING_SOURCE,
	makeInliningFixture,
} from "./commands/inline-constant-test-helpers.ts";
import { makeParameterIntroductionFixture } from "./commands/introduce-parameter-test-helpers.ts";
import { MCP_DESCRIPTIONS } from "./commands/mcp-descriptions.ts";
import {
	MOVE_MCP_OPTION_DESCRIPTORS,
	MOVE_POSITIONAL_DESCRIPTORS,
} from "./commands/move-descriptors.ts";
import { directoryFixture } from "./commands/move-directory-test-helpers.ts";
import { COMMANDS } from "./commands/registry.ts";
import { renameSpecifierInputSchema } from "./mcp-tools/register-mutation.ts";
import { recordRegisteredTools } from "./mcp-tools/registration-test-helpers.ts";

/**
 * MCP inputSchema ↔ CLI options parity guard (#129).
 * Record the actual schemas passed to the real registrations, including generated
 * schemas. Descriptor projections and explicit gaps account for the whole roster.
 * json/format remain CLI-only where MCP already returns structured JSON.
 */
const registeredTools = recordRegisteredTools();
const REGISTERED_HANDLERS = new Map(
	[...registeredTools].map(([name, tool]) => [name, tool.handler])
);
const REGISTERED_SCHEMAS = new Map(
	[...registeredTools].map(([name, tool]) => [name, tool.inputSchema])
);

// Frozen from the pre-migration registrations at 3e4bf3d. These compatibility
// receipts cover full schema descriptions/types/optionality and exact help bytes,
// independently of descriptor derivation.
const REPORT_BASELINE = {
	// Includes workspace and #303's apply-only force description. Tool prose
	// retains the post-refactor rebuild guidance.
	move: {
		help: "1a5c660e11a325b6b41942650084dc3fe0f86fd186fac7032ee50e5b9878bdeb",
		schema: "154821905533e0f6bbc9e35f09d02cb6adeb4edec9a7e90ec09c09329f1fb322",
		prose: "b9a20fb9e10c20d86e41810a79a779ce224a8197dc646d9f8123d68e7f4cbce6",
		flags: [
			"batch",
			"dry-run",
			"force",
			"journal",
			"json",
			"verbose",
			"verify",
			"no-verify",
			"project",
			"workspace",
			"transform",
			"prefer",
			"extensions",
		],
	},
	audit: {
		help: "423c239de021c7aa375bc8767c337f9eeaba2119d6964396809424d50fad7e8f",
		schema: "cf6b850f63c8a362b4840bdadfaf4d9fa4f43a5001a8de2518a7e5954c9ac374",
		flags: [
			"project",
			"json",
			"workspace",
			"fan-out-threshold",
			"fan-in-threshold",
			"export-threshold",
			"include-ignored",
		],
		prose: "f55d3ff8373a38c59f071bc9dc6c36d583134a1ecdd9b11857a9b69e769d7565",
	},
	barrel: {
		help: "fa077b7881330611658d39acaed4471412656e81936e7e5ee8392a6e525793fe",
		schema: "366afa9284b0bcf424c339b4272b9c3c0afffed2f0f45a0968866488282b13b8",
		flags: ["project", "json", "workspace", "verbose", "include-ignored"],
		prose: "0b125756c0cea2e60c36cbeff58cc85cd16c1e92df9edb3c87527754be4908d3",
	},
	unused: {
		help: "62bc72d0d0ced54fac48841fc07a96febd6975191a8e50587a296f854a271be8",
		schema: "9fcddd946cf323a38d284b44071e8f70a26f6599db0de80424fa5d3a72434fc2",
		flags: [
			"project",
			"json",
			"verbose",
			"ignore",
			"workspace",
			"entrypoint-globs",
			"include-ignored",
		],
		prose: "38d84b4e515ca50b3c88c0398eabbf31484c7240c4ef2d5229a2b741ea8221e1",
	},
	similar: {
		help: "adfcc15f5e26b25882f3484cdd1cb6741b40f658675ae5b3348cf5846a4d46d9",
		schema: "b93d0e41649a4ae44e83be95f5379fb6fc60b44cf1726468ca7779b300f2314c",
		flags: [
			"project",
			"json",
			"threshold",
			"max-groups",
			"strict",
			"workspace",
			"name-threshold",
			"same-name-only",
			"skip-same-file",
			"only-related-to",
			"min-lines",
			"skip-directives",
			"skip-wrappers",
			"kinds",
			"bucket",
			"format",
			"include-ignored",
		],
		prose: "3917d35d5128cdd6d145391e28305d93459238993116373b028d1c60838e0ee0",
	},
} as const;

// D1 receipts captured from the shipped registrations at f05fa67 before migration.
const QUERY_BASELINE = {
	find: {
		help: "3ec09fcc9ff8934f4643acdf275310e363036e5e44a87aa8ed91202be5baad43",
		schema: "acbe04cab166250921b0d11ce0596c109aae6728c5cbae4cfa0c6c06d31c9233",
		prose: "671bd14dc9cf3bd5d550f2b9da7985dc4e67d6311d7b82f2c93acd90571767d1",
		flags: [
			"project",
			"type",
			"verbose",
			"workspace",
			"only-related-to",
			"json",
		],
	},
	analyze: {
		help: "0027f72533b7a3e7fafb64170faedd3e9ffee460aa151ac5dc53d4d055bac687",
		schema: "f4d2da0b8e6d99e0e6e1c9e76fcce7e7065953b1a52273f69ffb899757d22008",
		prose: "8bd9e65139bc3ac4086c4841bf61ded2e2ec25443712d0ecf8f0c20b38e8580f",
		flags: [
			"verbose",
			"project",
			"workspace",
			"only-related-to",
			"entrypoint-globs",
			"json",
		],
	},
	"analyze-impact": {
		help: "6897b589dcbe323c22312e2985e3bbb877e014ca87ebe8d61b3f64b413a89840",
		schema: "6d57ca1f802e97bded7f16860b8773362f7dcfec85b77a34ffdc4b5b6db21c98",
		prose: "8ba0d00c45971171d7b519e3127978a375695fc02a99e15b59037195c5d9917d",
		flags: ["verbose", "project", "workspace", "json"],
	},
	affected: {
		help: "ce089608185c429f80ac8eb376193e75804af086caa2a9092a269df052edcdd2",
		schema: "a953fcf831cdb6a070464035bb4a3cc3421ca87909bc77410f3c5d7740e77501",
		prose: "24bfbbca5b7f7b943a58e5166a20a9909dd2fd8d74dd2b3477b135aa4a207077",
		flags: ["verbose", "project", "workspace", "json"],
	},
} as const;

// D2 receipts captured from the shipped registrations at dcf7c9d before migration.
const DIRECTORY_BASELINE = {
	discover: {
		help: "3eaf8344ded74823831fec8a3e8736869eff7e415105ef337b7a79075fd377c9",
		schema: "5e3bf1f6862167e43c793d4f21aa0de773416eece53776958e8c570c069e7a0f",
		prose: "85e36882b5203b35f5835c286cc4d7431503d78347cdbaa06334db84cb6cf095",
		flags: ["verbose", "workspace", "only-related-to", "json"],
	},
	workspace: {
		help: "644b36a10757c62fbeb730826802a997840e7fdc5033b6dd502ec2c92448ba95",
		schema: "609a94907dd0e7f957e353bd858cbc3a35929ecbbb02bec9fec54fe6a0b91caa",
		prose: "321dae219e4998b71bed27c7cc4a7933ef8667da3cf21c02275a4c0e53a9f404",
		flags: ["verbose", "json"],
	},
	deps: {
		help: "374fa0059c14268989a150fb85ec92dbc5d861ef115247b80e95d56287e79bcf",
		schema: "5135281b7d564e0f60434b1f68823d19c35d19ae10c828aba261e54b6fd3b3da",
		prose: "7a09554ad7432a21f27ec0bb5969a2e1d8e2e3e6748404a3cbd80d720b613c59",
		flags: ["fix", "dry-run", "force", "strict", "json"],
	},
} as const;

function stableContract(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(stableContract);
	}
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value)
				.sort(([left], [right]) => left.localeCompare(right))
				.map(([key, item]) => [key, stableContract(item)])
		);
	}
	return value;
}

function contractHash(value: unknown): string {
	return new Bun.CryptoHasher("sha256")
		.update(
			typeof value === "string" ? value : JSON.stringify(stableContract(value))
		)
		.digest("hex");
}

// Preserve shipped fields while permitting the explicitly covered additions.
const ADDED_CAPABILITIES: Record<string, string[]> = {
	find: ["workspace", "onlyRelatedTo"],
	analyze: ["workspace", "onlyRelatedTo"],
	"analyze-impact": ["workspace"],
	discover: ["workspace", "onlyRelatedTo"],
	similar: [
		"strict",
		"workspace",
		"onlyRelatedTo",
		"skipDirectives",
		"skipWrappers",
	],
};

for (const [name, baseline] of Object.entries({
	...REPORT_BASELINE,
	...QUERY_BASELINE,
	...DIRECTORY_BASELINE,
})) {
	test(`${name} preserves its registered schema and exact CLI presentation`, () => {
		const command = COMMANDS.find((candidate) => candidate.name === name);
		const spec = COMMAND_SPECS.find((candidate) => candidate.name === name);
		expect(command).toBeDefined();
		expect(spec).toBeDefined();
		expect(command?.options).toEqual(baseline.flags);
		expect(contractHash(command?.helpText)).toBe(baseline.help);
		expect(
			contractHash([spec?.usage, spec?.summary, spec?.mcpDescription])
		).toBe(baseline.prose);
		const existingFields = Object.fromEntries(
			Object.entries(registeredSchema(name)).filter(
				([key]) => !ADDED_CAPABILITIES[name]?.includes(key)
			)
		);
		expect(contractHash(z.toJSONSchema(z.object(existingFields)))).toBe(
			baseline.schema
		);
	});
}

for (const { name, keys, required } of [
	{
		name: "find",
		keys: ["query", "project", "type", "workspace", "onlyRelatedTo"],
		required: { query: "", project: "" },
	},
	{
		name: "analyze",
		keys: ["file", "project", "workspace", "onlyRelatedTo", "entrypointGlobs"],
		required: { file: "" },
	},
	{
		name: "analyze-impact",
		keys: ["source", "target", "project", "workspace"],
		required: { source: "", target: "" },
	},
	{
		name: "affected",
		keys: ["files", "project", "workspace"],
		required: { files: [] },
	},
]) {
	test(`${name} MCP preserves exact keys, required inputs and empty values`, () => {
		const shape = registeredSchema(name);
		const schema = z.object(shape);
		expect(Object.keys(shape)).toEqual(keys);
		expect(schema.parse(required)).toEqual(required);
		for (const key of Object.keys(required)) {
			const missing = Object.fromEntries(
				Object.entries(required).filter(([name]) => name !== key)
			);
			expect(schema.safeParse(missing).success).toBeFalse();
			const invalid =
				key === "files"
					? ["", 1, false, null, {}, [1]]
					: [1, false, null, {}, []];
			for (const value of invalid) {
				expect(
					schema.safeParse({ ...required, [key]: value }).success
				).toBeFalse();
			}
		}
		if (name !== "find") {
			expect(schema.parse({ ...required, project: "" })).toEqual({
				...required,
				project: "",
			});
			expect(
				schema.safeParse({ ...required, project: [] }).success
			).toBeFalse();
		}
	});
}

for (const { name, keys, cliOnly } of [
	{
		name: "discover",
		keys: ["directory", "workspace", "onlyRelatedTo"],
		cliOnly: ["verbose", "json"],
	},
	{ name: "workspace", keys: ["directory"], cliOnly: ["verbose", "json"] },
	{
		name: "deps",
		keys: ["directory", "fix", "dryRun", "force", "strict"],
		cliOnly: ["json"],
	},
]) {
	test(`${name} MCP keeps a required plain directory and no CLI-only fields`, () => {
		const shape = registeredSchema(name);
		const schema = z.object(shape);
		expect(Object.keys(shape)).toEqual(keys);
		for (const key of cliOnly) {
			expect(shape).not.toHaveProperty(key);
		}
		expect(schema.parse({ directory: "" })).toEqual({ directory: "" });
		expect(schema.safeParse({}).success).toBeFalse();
		for (const directory of [1, false, null, {}, []]) {
			expect(schema.safeParse({ directory }).success).toBeFalse();
		}
		for (const flag of keys.filter((key) => key !== "directory")) {
			if (flag === "onlyRelatedTo") {
				expect(schema.parse({ directory: ".", onlyRelatedTo: "src" })).toEqual({
					directory: ".",
					onlyRelatedTo: "src",
				});
				expect(
					schema.safeParse({ directory: ".", onlyRelatedTo: false }).success
				).toBeFalse();
				continue;
			}
			// Omitted flags stay undefined: handler defaults, never schema defaults.
			expect(schema.parse({ directory: "." })).not.toHaveProperty(flag);
			for (const value of [true, false]) {
				expect(schema.parse({ directory: ".", [flag]: value })).toEqual({
					directory: ".",
					[flag]: value,
				});
			}
			for (const value of ["true", 1, null, []]) {
				expect(
					schema.safeParse({ directory: ".", [flag]: value }).success
				).toBeFalse();
			}
		}
	});
}

test("registered find accepts a project directory or an explicit tsconfig (#257)", async () => {
	const handler = REGISTERED_HANDLERS.get("find");
	if (!handler) {
		throw new Error("Missing find handler");
	}
	const schema = z.object(registeredSchema("find"));
	// Both project forms remain valid alongside workspace/filter additions.
	expect(Object.keys(registeredSchema("find"))).toEqual([
		"query",
		"project",
		"type",
		"workspace",
		"onlyRelatedTo",
	]);
	expect(MCP_DESCRIPTIONS.project.required).toContain(
		"project root or a tsconfig.json"
	);
	const root = await makeTempDir("find-registered-config");
	try {
		await Bun.write(
			`${root}/tsconfig.json`,
			JSON.stringify({ include: ["src/*.ts", "scripts/*.ts"] })
		);
		await Bun.write(
			`${root}/tsconfig.build.json`,
			JSON.stringify({ include: ["src/*.ts"] })
		);
		await Bun.write(`${root}/src/gadget.ts`, "export const gadget = 1;");
		await Bun.write(`${root}/scripts/gadget-tool.ts`, "export const tool = 2;");
		const run = async (project: string) =>
			parseMcpTextPayload<{ files: string[] }>(
				await handler(schema.parse({ query: "gadget", project, type: "file" }))
			).files;
		expect(await run(root)).toEqual([
			"src/gadget.ts",
			"scripts/gadget-tool.ts",
		]);
		expect(await run(`${root}/tsconfig.json`)).toEqual(await run(root));
		const relativeBuild = path.relative(
			process.cwd(),
			`${root}/tsconfig.build.json`
		);
		expect(await run(relativeBuild)).toEqual(["src/gadget.ts"]);
	} finally {
		await cleanup(root);
	}
});

test("deps MCP handler still defaults an omitted dryRun to a safe preview", async () => {
	const handler = REGISTERED_HANDLERS.get("deps");
	if (!handler) {
		throw new Error("Missing deps handler");
	}
	const root = await makeTempDir("deps-default-preview");
	try {
		await Bun.write(
			`${root}/pnpm-workspace.yaml`,
			"packages:\n  - 'packages/*'\n"
		);
		await Bun.write(
			`${root}/package.json`,
			`${JSON.stringify({ name: "root", private: true })}\n`
		);
		const schema = z.object(registeredSchema("deps"));
		const result = parseMcpTextPayload<{ dryRun: boolean; applied: boolean }>(
			await handler(schema.parse({ directory: root, fix: true }))
		);
		expect(result.dryRun).toBeTrue();
		expect(result.applied).toBeFalse();
	} finally {
		await cleanup(root);
	}
});

test("query MCP cardinalities and optional fields retain their existing domains", async () => {
	const find = z.object(registeredSchema("find"));
	for (const type of ["file", "export", "all"]) {
		expect(find.parse({ query: "", project: "", type })).toEqual({
			query: "",
			project: "",
			type,
		});
	}
	for (const type of ["", "invalid", [], false]) {
		expect(
			find.safeParse({ query: "", project: "", type }).success
		).toBeFalse();
	}
	const analyze = z.object(registeredSchema("analyze"));
	for (const entrypointGlobs of [
		"",
		"hooks/**",
		[],
		["hooks/**", "scripts/**"],
	]) {
		expect(analyze.parse({ file: "", entrypointGlobs })).toEqual({
			file: "",
			entrypointGlobs,
		});
	}
	for (const entrypointGlobs of [1, false, null, [1]]) {
		expect(
			analyze.safeParse({ file: "", entrypointGlobs }).success
		).toBeFalse();
	}
	const affected = z.object(registeredSchema("affected"));
	expect(affected.parse({ files: [""], workspace: false })).toEqual({
		files: [""],
		workspace: false,
	});
	expect(
		affected.safeParse({ files: [], workspace: "false" }).success
	).toBeFalse();
	const handler = REGISTERED_HANDLERS.get("affected");
	if (!handler) {
		throw new Error("Missing affected handler");
	}
	expect(
		parseMcpTextPayload<string[]>(await handler(affected.parse({ files: [] })))
	).toEqual([]);
});

test("registered query MCP handlers preserve CLI results on a real project", async () => {
	const fixture = await makeProject({
		name: "query-mcp",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"src/model.ts": "export const Widget = 1;\n",
			"src/consumer.ts":
				'import { Widget } from "./model"; export const value = Widget;\n',
			"src/hooks/dispatch.ts": "export function dispatch() { return 1; }\n",
		},
	});
	const model = fixture.path("src/model.ts");
	const hook = fixture.path("src/hooks/dispatch.ts");
	const target = fixture.path("src/renamed.ts");
	const cases = [
		{
			name: "find",
			input: { query: "Widget", project: fixture.dir, type: "export" },
			args: ["find", "Widget", "-p", fixture.dir, "-t", "export", "--json"],
		},
		{
			name: "analyze",
			input: {
				file: hook,
				project: fixture.dir,
				entrypointGlobs: "src/hooks/**",
			},
			args: [
				"analyze",
				hook,
				"-p",
				fixture.dir,
				"--entrypoint-globs=src/hooks/**",
				"--json",
			],
		},
		{
			name: "analyze",
			input: {
				file: hook,
				project: fixture.dir,
				entrypointGlobs: ["src/hooks/**", "src/scripts/**"],
			},
			args: [
				"analyze",
				hook,
				"-p",
				fixture.dir,
				"--entrypoint-globs=src/hooks/**",
				"--entrypoint-globs=src/scripts/**",
				"--json",
			],
		},
		{
			name: "analyze-impact",
			input: { source: model, target, project: fixture.dir },
			args: ["analyze-impact", model, target, "-p", fixture.dir, "--json"],
		},
		{
			name: "affected",
			input: { files: [model], project: fixture.dir },
			args: ["affected", model, "-p", fixture.dir, "--json"],
		},
	];
	for (const { name, input, args } of cases) {
		const handler = REGISTERED_HANDLERS.get(name);
		if (!handler) {
			throw new Error(`Missing ${name} handler`);
		}
		const mcp = await handler(z.object(registeredSchema(name)).parse(input));
		expect(mcp.isError).not.toBeTrue();
		const cli = await fixture.run(args, { cwd: process.cwd() });
		expect(cli.exitCode).toBe(0);
		expect(parseMcpTextPayload<unknown>(mcp)).toEqual(JSON.parse(cli.stdout));
	}
});

test("move MCP inputs retain optional scalars and non-empty structured batches", () => {
	const schema = z.object(registeredSchema("move"));
	expect(schema.parse({})).toEqual({});
	for (const key of [
		"dryRun",
		"force",
		"journal",
		"verify",
		"verbose",
		"workspace",
	]) {
		expect(schema.parse({ [key]: false })).toEqual({ [key]: false });
		expect(schema.safeParse({ [key]: "false" }).success).toBeFalse();
	}
	for (const prefer of ["alias", "relative", "shortest"]) {
		expect(schema.parse({ prefer })).toEqual({ prefer });
	}
	for (const extensions of ["preserve", "explicit"]) {
		expect(schema.parse({ extensions })).toEqual({ extensions });
	}
	for (const key of ["prefer", "extensions"]) {
		for (const invalid of ["", "invalid", [], 1]) {
			expect(schema.safeParse({ [key]: invalid }).success).toBeFalse();
		}
	}
	for (const batch of [
		[],
		"moves.json",
		[{}],
		[{ source: "", target: "b.ts" }],
		[{ source: "a.ts", target: "" }],
	]) {
		expect(schema.safeParse({ batch }).success).toBeFalse();
	}
	const batch = [
		{ source: "a.ts", target: "b.ts" },
		{ source: "c.ts", target: "d.ts" },
	];
	expect(schema.parse({ batch })).toEqual({ batch });
	// Cross-field mode checks remain in the handler, not the scalar schema.
	expect(schema.parse({ source: "", target: "", batch })).toEqual({
		source: "",
		target: "",
		batch,
	});
	for (const key of ["json", "noVerify"]) {
		expect(registeredSchema("move")).not.toHaveProperty(key);
	}
});

test("move registration keeps default previews and rejects mixed or missing modes", async () => {
	const handler = REGISTERED_HANDLERS.get("move");
	if (!handler) {
		throw new Error("Move handler was not registered");
	}
	const sourceText = "export const value = 1;\n";
	const dir = await makeFixture(
		"move-mcp-descriptor-preview",
		{
			"tsconfig.json": JSON.stringify({
				compilerOptions: { module: "ESNext", moduleResolution: "Bundler" },
				include: ["*.ts"],
			}),
			"source.ts": sourceText,
		},
		{ outsideRepo: true }
	);
	const source = `${dir}/source.ts`;
	const target = `${dir}/moved.ts`;
	const batch = [{ source, target }];
	for (const mode of [{ source, target }, { batch }]) {
		const response = await handler({ ...mode, project: dir });
		expect(response.isError).not.toBeTrue();
		expect(parseMcpTextPayload<{ success: boolean }>(response)).toMatchObject({
			success: true,
		});
		expect(await Bun.file(source).text()).toBe(sourceText);
		expect(await Bun.file(target).exists()).toBeFalse();
	}
	for (const mode of [
		{},
		{ source },
		{ target },
		{ source, batch },
		{ target, batch },
	]) {
		const response = await handler(mode);
		expect(response.isError).toBeTrue();
		const expected =
			"batch" in mode
				? "Provide either batch or source+target for move, not both."
				: "Move requires source+target or a non-empty batch.";
		expect(response.content).toEqual([{ type: "text", text: expected }]);
	}
});

test("report MCP input cardinality and optionality remain independent of CLI parsing", () => {
	const unused = z.object(registeredSchema("unused"));
	for (const entrypointGlobs of ["hooks/**", ["hooks/**", "scripts/*"], []]) {
		expect(
			unused.parse({ directory: "", entrypointGlobs }).entrypointGlobs
		).toEqual(entrypointGlobs);
	}
	expect(
		unused.safeParse({ directory: ".", entrypointGlobs: 1 }).success
	).toBeFalse();
	expect(unused.parse({ directory: "." }).entrypointGlobs).toBeUndefined();
	expect(unused.safeParse({}).success).toBeFalse();
	const similar = z.object(registeredSchema("similar"));
	expect(Object.keys(registeredSchema("similar"))).toHaveLength(16);
	expect(Object.keys(registeredSchema("unused"))).toHaveLength(6);
	expect(Object.keys(registeredSchema("barrel"))).toHaveLength(4);
	expect(
		similar.parse({
			directory: ".",
			threshold: -1,
			maxGroups: 1.5,
			minLines: -2,
		})
	).toMatchObject({ threshold: -1, maxGroups: 1.5, minLines: -2 });
	expect(similar.parse({ directory: "." }).threshold).toBeUndefined();
	for (const kinds of [[], ["function", "interface", "type"]]) {
		expect(similar.parse({ directory: ".", kinds }).kinds).toEqual(kinds);
	}
	for (const kinds of ["function", ["invalid"], [1]]) {
		expect(similar.safeParse({ directory: ".", kinds }).success).toBeFalse();
	}
	for (const bucket of ["exact", "high", "medium"]) {
		expect(similar.parse({ directory: ".", bucket }).bucket).toBe(bucket);
	}
	for (const bucket of ["", "unknown", 1]) {
		expect(similar.safeParse({ directory: ".", bucket }).success).toBeFalse();
	}
	for (const key of ["json", "format"]) {
		expect(registeredSchema("similar")).not.toHaveProperty(key);
	}
});

function registeredSchema(toolName: string): z.ZodRawShape {
	const schema = REGISTERED_SCHEMAS.get(toolName);
	if (!schema) {
		throw new Error(`Tool "${toolName}" was not registered`);
	}
	return schema;
}

function registeredInputKeys(toolName: string): string[] {
	return Object.keys(registeredSchema(toolName));
}

function descriptorInputKeys({
	options = [],
	positionals = [],
}: CommandDescriptor): string[] {
	return [...positionals, ...options]
		.filter((input) => input.mcp)
		.map((input) => input.key);
}

// Only declarations not fully represented by command descriptors live here.
// #129: json/format are CLI rendering options, omitted from exact MCP key sets.
const MCP_PARITY_GAPS = {
	hybrid: {
		"extract-interface": [
			...descriptorInputKeys({
				options: EXTRACT_INTERFACE_OPTIONS,
				positionals: EXTRACT_INTERFACE_POSITIONALS,
			}),
			"members", // Structured MCP selection; CLI supplies JSON text.
		],
		"change-signature": [
			...descriptorInputKeys({
				options: CHANGE_SIGNATURE_OPTIONS,
				positionals: CHANGE_SIGNATURE_POSITIONALS,
			}),
			"parameters", // Structured MCP mapping; CLI supplies JSON text.
		],
		move: [
			...descriptorInputKeys({
				options: MOVE_MCP_OPTION_DESCRIPTORS,
				positionals: MOVE_POSITIONAL_DESCRIPTORS,
			}),
			"batch", // Structured MCP pairs; the CLI descriptor accepts a file path.
		],
	},
	manual: {
		organise: ["directory", "project", "ignore", "workspace"],
		"mock-cleanup": [
			"directory",
			"project",
			"dryRun",
			"fix",
			"force",
			"verify",
			"workspace",
		],
		"refactor-batch": [
			"action",
			"manifest",
			"dryRun",
			"id",
			"root",
			"checkpoint",
		],
		rename: [
			"file",
			"oldName",
			"newName",
			"position",
			"propagate",
			"project",
			"workspace",
			"dryRun",
			"force",
			"journal",
			"verify",
			"verbose",
		],
		alias: [
			"target",
			"prefer",
			"extensions",
			"renameSpecifiers",
			"workspace",
			"project",
			"dryRun",
			"force",
			"journal",
			"verify",
		],
		undo: ["id", "project", "dryRun", "force", "verify"],
		tidy: [
			"directory",
			"experimental",
			"project",
			"scope",
			"workspace",
			"dryRun",
			"fix",
			"out",
			"force",
			"journal",
			"fixCategories",
			"aliasPrefer",
			"maxChanges",
			"fanOutThreshold",
			"fanInThreshold",
			"exportThreshold",
		],
		"extract-common": [
			"directory",
			"project",
			"threshold",
			"group",
			"output",
			"workspace",
			"dryRun",
			"force",
			"journal",
			"verify",
			"nameThreshold",
			"sameNameOnly",
			"skipSameFile",
			"onlyRelatedTo",
			"minLines",
			"skipDirectives",
			"skipWrappers",
			"strict", // #129
		],
		"extract-component": [
			"file",
			"selector",
			"newFile",
			"project",
			"dryRun",
			"force",
			"journal",
		],
		naming: [
			"directory",
			"project",
			"workspace",
			"minSiblings",
			"majorityThreshold",
			"case",
			"includeTests",
			"includeIgnored", // #202
			"fix",
			"dryRun",
			"force",
		],
	},
	uncovered: ["inline", "test-relocation"],
};

test("[BDD:WSH-011,WSH-015] registered mock cleanup retains coverage on failure and honors explicit fix=false", async () => {
	const schema = z.object(registeredSchema("mock-cleanup"));
	const directory = await makeTempDir("mock-scope");
	try {
		const handler = REGISTERED_HANDLERS.get("mock-cleanup");
		if (!handler) {
			throw new Error("Missing mock cleanup handler");
		}
		const input = {
			directory,
			project: path.join(directory, "missing.json"),
			workspace: true,
		};
		expect(schema.safeParse({ ...input, workspace: 1 }).success).toBe(false);
		for (const options of [{}, { fix: false, dryRun: false }]) {
			const response = await handler(schema.parse({ ...input, ...options }));
			expect(response.isError).toBe(true);
			expect(parseMcpTextPayload<unknown>(response)).toMatchObject({
				dryRun: true,
				report: { coverage: { outcome: "failure" } },
			});
		}
	} finally {
		await cleanup(directory);
	}
});

test("[BDD:WSH-001,WSH-004,WSH-011] registered organise delegates workspace selection and preserves error coverage", async () => {
	const schema = z.object(registeredSchema("organise"));
	const directory = await makeTempDir("organise-scope");
	try {
		const handler = REGISTERED_HANDLERS.get("organise");
		if (!handler) {
			throw new Error("Missing organise handler");
		}
		expect(schema.safeParse({ directory, workspace: "true" }).success).toBe(
			false
		);
		expect(schema.parse({ directory })).not.toHaveProperty("workspace");
		const result = await handler(
			schema.parse({
				directory,
				workspace: true,
				project: path.join(directory, "missing.json"),
			})
		);
		expect(result.isError).toBe(true);
		expect(parseMcpTextPayload<unknown>(result)).toMatchObject({
			coverage: { outcome: "failure" },
		});
	} finally {
		await cleanup(directory);
	}
});

test("[BDD:LINL-001,LINL-010,LINL-019] registered constant inlining validates position and defaults to preview", async () => {
	const schema = z.object(registeredSchema("inline-constant"));
	const { fixture, options } = await makeInliningFixture();
	for (const position of [
		undefined,
		-1,
		0.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		"16",
	]) {
		expect(schema.safeParse({ ...options, position }).success).toBe(false);
	}
	const handler = REGISTERED_HANDLERS.get("inline-constant");
	if (!handler) {
		throw new Error("Missing inline-constant handler");
	}
	const report = parseMcpTextPayload<{ success: boolean; dryRun: boolean }>(
		await handler(schema.parse({ ...options, journal: true }))
	);
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(await Bun.file(options.file).text()).toBe(INLINING_SOURCE);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

test("[BDD:CINT-001,CINT-020] registered interface extraction validates selection and defaults to preview", async () => {
	const schema = z.object(registeredSchema("extract-interface"));
	const { fixture, options } = await makeInterfaceFixture();
	for (const position of [
		undefined,
		-1,
		0.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		"16",
	]) {
		expect(schema.safeParse({ ...options, position }).success).toBe(false);
	}
	for (const members of [undefined, [], "id", [1], [""]]) {
		expect(schema.safeParse({ ...options, members }).success).toBe(false);
	}
	const handler = REGISTERED_HANDLERS.get("extract-interface");
	if (!handler) {
		throw new Error("Missing extract-interface handler");
	}
	const report = parseMcpTextPayload<{ success: boolean; dryRun: boolean }>(
		await handler(schema.parse({ ...options, journal: true }))
	);
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(await Bun.file(options.file).text()).toBe(INTERFACE_SOURCE);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

test("[BDD:DDEL-007,DDEL-008] registered deletion requires a numeric position and defaults to preview", async () => {
	const schema = z.object(registeredSchema("delete-declaration"));
	const { fixture, options } = await makeDeletionFixture();
	for (const position of [
		undefined,
		-1,
		0.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		"16",
	]) {
		expect(schema.safeParse({ ...options, position }).success).toBe(false);
	}
	expect(
		schema.safeParse({ ...options, entrypointGlobs: ["hooks/**"] }).success
	).toBe(true);
	expect(
		schema.safeParse({ ...options, entrypointGlobs: "hooks/**" }).success
	).toBe(false);
	const handler = REGISTERED_HANDLERS.get("delete-declaration");
	if (!handler) {
		throw new Error("Missing delete-declaration handler");
	}
	const report = parseMcpTextPayload<{ success: boolean; dryRun: boolean }>(
		await handler(schema.parse({ ...options, journal: true }))
	);
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(await Bun.file(options.file).text()).toBe(DELETION_SOURCE);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

test("[BDD:DIRM-018] registered directory move requires both roots and defaults to preview", async () => {
	const schema = z.object(registeredSchema("move-directory"));
	const { files, project, source, target } = await directoryFixture();
	for (const input of [
		{ source },
		{ target },
		{ source, target, prefer: "invalid" },
		{ source, target, extensions: "invalid" },
	]) {
		expect(schema.safeParse(input).success).toBe(false);
	}
	const handler = REGISTERED_HANDLERS.get("move-directory");
	if (!handler) {
		throw new Error("Missing directory move handler");
	}
	const report = parseMcpTextPayload<{ success: boolean; dryRun: boolean }>(
		await handler(
			schema.parse({
				source,
				target,
				project: project.tsconfigPath,
				journal: true,
			})
		)
	);
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(await Bun.file(files.path("src/cart/a.ts")).exists()).toBe(true);
	expect(await Bun.file(files.path(".resect/history.json")).exists()).toBe(
		false
	);
});

const MCP_PARITY_ROWS = [
	...COMMAND_SPECS.filter(
		(command) => command.options && !(command.name in MCP_PARITY_GAPS.hybrid)
	).map((command) => [command.name, descriptorInputKeys(command)] as const),
	...Object.entries(MCP_PARITY_GAPS.hybrid),
	...Object.entries(MCP_PARITY_GAPS.manual),
];

test("[BDD:SIG-006,SIG-010] registered signature schema rejects malformed nested inputs and defaults to preview", async () => {
	const schema = z.object(registeredSchema("change-signature"));
	const { fixture, options } = await makeSignatureFixture();
	for (const parameters of [
		undefined,
		"[]",
		{},
		[{ from: -1 }],
		[{ from: 0.5 }],
		[{ from: 0, extra: true }],
		[
			{
				name: "x",
				type: "number",
				arguments: [{ file: "source.ts", position: -1, value: "2" }],
			},
		],
	]) {
		expect(schema.safeParse({ ...options, parameters }).success).toBe(false);
	}
	for (const position of [
		undefined,
		-1,
		0.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		"16",
	]) {
		expect(schema.safeParse({ ...options, position }).success).toBe(false);
	}
	const handler = REGISTERED_HANDLERS.get("change-signature");
	if (!handler) {
		throw new Error("Missing change-signature handler");
	}
	const report = parseMcpTextPayload<{
		success: boolean;
		dryRun: boolean;
		callCount: number;
	}>(await handler(schema.parse({ ...options, journal: true })));
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(report.callCount).toBe(1);
	expect(await Bun.file(options.file).text()).toBe(SIGNATURE_SOURCE);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const [command, makeRangeFixture] of [
	["extract-function", makeFunctionExtractionFixture],
	["extract-type", makeTypeExtractionFixture],
	["extract-constant", makeConstantExtractionFixture],
	["introduce-parameter", makeParameterIntroductionFixture],
] as const) {
	test(`[BDD:EFUN-005,EFUN-008,IPAR-006,IPAR-009,ETYP-005,ETYP-008,LCON-005,LCON-008] registered ${command} requires numeric bounds and defaults to preview`, async () => {
		const schema = z.object(registeredSchema(command));
		const { fixture, options } = await makeRangeFixture();
		const before = await Bun.file(options.file).text();
		for (const key of ["start", "end"]) {
			for (const value of [
				undefined,
				-1,
				1.5,
				Number.NaN,
				Number.POSITIVE_INFINITY,
				"16",
			]) {
				expect(schema.safeParse({ ...options, [key]: value }).success).toBe(
					false
				);
			}
			expect(schema.safeParse({ ...options, [key]: 0 }).success).toBe(true);
		}
		const handler = REGISTERED_HANDLERS.get(command);
		if (!handler) {
			throw new Error(`Missing ${command} handler`);
		}
		const report = parseMcpTextPayload<{
			success: boolean;
			dryRun: boolean;
			edits: unknown[];
		}>(await handler(schema.parse({ ...options, journal: true })));
		expect(report.success).toBe(true);
		expect(report.dryRun).toBe(true);
		expect(report.edits.length).toBeGreaterThan(0);
		expect(await Bun.file(options.file).text()).toBe(before);
		expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
			false
		);
	});
}

test("[BDD:MDEC-006,MDEC-012] registered declaration movement requires a valid position and defaults to preview", async () => {
	const schema = z.object(registeredSchema("move-declaration"));
	const source = "export function selected<T>(value: T): T { return value; }";
	const fixture = await makeProject({
		name: "registered-declaration-movement",
		files: { "source.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const required = {
		file: fixture.path("source.ts"),
		target: fixture.path("target.ts"),
		position: source.indexOf("selected"),
	};
	for (const position of [
		undefined,
		-1,
		1.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		"16",
	]) {
		expect(schema.safeParse({ ...required, position }).success).toBe(false);
	}
	expect(schema.safeParse({ ...required, position: 0 }).success).toBe(true);
	const handler = REGISTERED_HANDLERS.get("move-declaration");
	if (!handler) {
		throw new Error("Missing move-declaration handler");
	}
	const report = parseMcpTextPayload<{
		success: boolean;
		dryRun: boolean;
		createdDestination: boolean;
		edits: unknown[];
	}>(await handler(schema.parse({ ...required, journal: true })));
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(report.createdDestination).toBe(true);
	expect(report.edits).toHaveLength(2);
	expect(await Bun.file(required.file).text()).toBe(source);
	expect(await Bun.file(required.target).exists()).toBe(false);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

test("[BDD:MDEC-012,MDEC-020,MDEC-023] registered declaration groups validate repeated offsets and report their closure", async () => {
	const schema = z.object(registeredSchema("move-declaration"));
	const source =
		"const helper = 7; export function selected() { return helper; }";
	const fixture = await makeProject({
		name: "registered-declaration-group",
		files: { "source.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const request = {
		file: fixture.path("source.ts"),
		target: fixture.path("target.ts"),
		position: source.indexOf("selected"),
		additionalPositions: [source.indexOf("helper")],
	};
	for (const additionalPositions of [
		1,
		"1",
		[-1],
		[1.5],
		[Number.NaN],
		[Number.POSITIVE_INFINITY],
		["1"],
	]) {
		expect(schema.safeParse({ ...request, additionalPositions }).success).toBe(
			false
		);
	}
	expect(
		schema.safeParse({ ...request, additionalPositions: [] }).success
	).toBe(true);
	const handler = REGISTERED_HANDLERS.get("move-declaration");
	if (!handler) {
		throw new Error("Missing move-declaration handler");
	}
	const report = parseMcpTextPayload<{
		success: boolean;
		dryRun: boolean;
		dependencyGroup: { declarations: { name: string; selected: boolean }[] };
	}>(await handler(schema.parse(request)));
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(report.dependencyGroup.declarations).toMatchObject([
		{ name: "helper", selected: true },
		{ name: "selected", selected: true },
	]);
	expect(await Bun.file(request.file).text()).toBe(source);
	expect(await Bun.file(request.target).exists()).toBe(false);
});

test("[BDD:EXPC-009] registered export conversion validates its inputs and defaults to preview", async () => {
	const schema = z.object(registeredSchema("convert-export"));
	const required = { file: "source.ts", oldName: "Foo", newName: "default" };
	for (const input of [
		{ ...required, oldName: 1 },
		{ ...required, file: null },
		{ ...required, dryRun: "false" },
	]) {
		expect(schema.safeParse(input).success).toBe(false);
	}
	const source = "export const Foo = 1;";
	const fixture = await makeProject({
		name: "registered-conversion",
		files: { "source.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const handler = REGISTERED_HANDLERS.get("convert-export");
	if (!handler) {
		throw new Error("Missing convert-export handler");
	}
	const report = parseMcpTextPayload<{
		success: boolean;
		dryRun: boolean;
		edits: unknown[];
	}>(
		await handler(
			schema.parse({
				...required,
				file: fixture.path("source.ts"),
				journal: true,
			})
		)
	);
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(report.edits).toHaveLength(1);
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

test("registered rename accepts an optional integer position and defaults to preview", async () => {
	const schema = z.object(registeredSchema("rename"));
	const required = { file: "value.ts", oldName: "count", newName: "amount" };
	expect(schema.parse(required)).not.toHaveProperty("position");
	for (const position of [
		-1,
		1.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		"22",
		null,
	]) {
		expect(schema.safeParse({ ...required, position }).success).toBe(false);
	}
	expect(schema.safeParse({ ...required, position: 0 }).success).toBe(true);
	const source = "export function total(count: number) { return { count }; }\n";
	const fixture = await makeProject({
		name: "registered-lexical-rename",
		files: { "value.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const handler = REGISTERED_HANDLERS.get("rename");
	if (!handler) {
		throw new Error("Missing rename handler");
	}
	const input = {
		...required,
		file: fixture.path("value.ts"),
		position: source.indexOf("count"),
		journal: true,
	};
	const report = parseMcpTextPayload<{
		success: boolean;
		dryRun: boolean;
		renamedSymbol: { position: number };
		edits: unknown[];
	}>(await handler(schema.parse(input)));
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(report.renamedSymbol.position).toBe(input.position);
	expect(report.edits.length).toBeGreaterThan(0);
	expect(await Bun.file(input.file).text()).toBe(source);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

test("[BDD:REN-014] registered propagation is boolean and defaults to no-write preview", async () => {
	const schema = z.object(registeredSchema("rename"));
	const required = { file: "source.ts", oldName: "foo", newName: "bar" };
	expect(schema.parse(required)).not.toHaveProperty("propagate");
	for (const propagate of ["true", 1, null]) {
		expect(schema.safeParse({ ...required, propagate }).success).toBe(false);
	}
	const files = {
		"source.ts": "export const foo = 1;",
		"consumer.ts": 'import { foo } from "./source"; export const value = foo;',
	};
	const fixture = await makeProject({
		name: "registered-propagation",
		outsideRepo: true,
		tsconfig: "bundler",
		files,
	});
	const handler = REGISTERED_HANDLERS.get("rename");
	if (!handler) {
		throw new Error("Missing rename handler");
	}
	const report = parseMcpTextPayload<{
		success: boolean;
		dryRun: boolean;
		renamedSymbol: { propagate: boolean };
		edits: unknown[];
	}>(
		await handler(
			schema.parse({
				...required,
				file: fixture.path("source.ts"),
				propagate: true,
				journal: true,
			})
		)
	);
	expect(report.success).toBe(true);
	expect(report.dryRun).toBe(true);
	expect(report.renamedSymbol.propagate).toBe(true);
	expect(report.edits).toHaveLength(2);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

describe("MCP inputSchema ↔ CLI options parity (#129)", () => {
	const presentationOnly = new Set(["json", "verbose", "format"]);
	const transportNames: Record<string, string> = {
		"no-verify": "verify",
		"rename-specifier": "renameSpecifiers",
		"fix-category": "fixCategories",
		"with-position": "additionalPositions",
	};
	for (const command of COMMANDS) {
		test(`${command.name} exposes every non-presentation CLI capability through MCP`, () => {
			const keys = registeredInputKeys(command.name);
			for (const flag of command.options) {
				if (presentationOnly.has(flag)) {
					continue;
				}
				const key =
					transportNames[flag] ??
					flag.replace(/-([a-z])/g, (_, letter: string) =>
						letter.toUpperCase()
					);
				expect(keys, `${command.name} --${flag}`).toContain(key);
			}
		});
	}

	test("parity categories are disjoint and cover every registered tool", () => {
		const names = [
			...MCP_PARITY_ROWS.map(([name]) => name),
			...MCP_PARITY_GAPS.uncovered,
		];
		expect(new Set(names).size).toBe(names.length);
		expect(names.toSorted()).toEqual([...REGISTERED_SCHEMAS.keys()].sort());
	});

	for (const [toolName, expectedKeys] of MCP_PARITY_ROWS) {
		test(`"${toolName}" MCP schema has exactly its declared keys`, () => {
			expect(registeredInputKeys(toolName).sort()).toEqual(
				expectedKeys.toSorted()
			);
		});
	}

	test('"extract-component" schema intentionally omits json (CLI-only text rendering)', () => {
		expect(registeredInputKeys("extract-component")).not.toContain("json");
	});

	test('"alias" rejects malformed rename specifiers at the MCP schema boundary', () => {
		const result = renameSpecifierInputSchema.safeParse("@scope/old");

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues[0]?.message).toBe("Must be '<from>=<to>'");
		}
		expect(
			renameSpecifierInputSchema.safeParse("@scope/old=@scope/new").success
		).toBe(true);
	});
});

const AUDIT_BASELINE = {
	help: "\nUsage: resect audit <directory> [options]\n\nAnalyze module health metrics: fan-out, fan-in, instability ratios,\nand circular dependency detection.\n\nArguments:\n  directory    Path to the project directory to scan\n\nOptions:\n  -p, --project          Path to project directory or tsconfig.json\n  --json                 Output results as JSON\n  --workspace            Scan across all workspace packages\n  --fan-out-threshold    Flag files with more than N imports (default: 10)\n  --fan-in-threshold     Flag files with more than N consumers (default: 10)\n  --export-threshold     Flag files with more than N exports (default: 8)\n  --include-ignored      Analyse git-ignored files too. Off by default: a file\n                         excluded from version control is not source, so build\n                         output cannot distort coupling metrics\n\nMetrics:\n  Fan-out       Number of distinct modules a file imports\n  Fan-in        Number of distinct files that import a module\n  Instability   fan-out / (fan-in + fan-out) — 0 = maximally stable, 1 = maximally unstable\n\nExamples:\n  resect audit src\n  resect audit . --json\n  resect audit . --workspace\n  resect audit src --fan-out-threshold=8 --export-threshold=5\n",
	schema: {
		$schema: "https://json-schema.org/draft/2020-12/schema",
		type: "object",
		properties: {
			directory: {
				type: "string",
				description:
					"Absolute or cwd-relative path to the project directory to scan",
			},
			project: {
				description:
					"Optional path to the project root or tsconfig.json. Omit to auto-resolve the tsconfig for `directory`",
				type: "string",
			},
			workspace: {
				description: "Scan across all workspace packages (default false)",
				type: "boolean",
			},
			fanOutThreshold: {
				description:
					"Flag files that import more than N distinct modules (default 10). Lower to surface more candidates",
				type: "number",
			},
			fanInThreshold: {
				description:
					"Flag files imported by more than N distinct files (default 10). High fan-in marks hub modules",
				type: "number",
			},
			exportThreshold: {
				description:
					"Flag files exporting more than N symbols (default 8). High counts suggest a module doing too much",
				type: "number",
			},
			includeIgnored: {
				description:
					"Analyse git-ignored files too (#202). Off by default: a file excluded from version control is not source, so build output cannot distort the result. Set true only to deliberately analyse generated output",
				type: "boolean",
			},
		},
		required: ["directory"],
		additionalProperties: false,
	},
};

test("audit generated presentation preserves shipped help and schema bytes", () => {
	expect(cliHelp("audit")).toBe(AUDIT_BASELINE.help);
	expect(
		JSON.stringify(z.toJSONSchema(z.object(registeredSchema("audit"))))
	).toBe(JSON.stringify(AUDIT_BASELINE.schema));
});

test("audit schema keeps directory required and thresholds optional plain numbers", () => {
	const schema = z.object(registeredSchema("audit"));
	expect(schema.safeParse({}).success).toBeFalse();
	expect(schema.parse({ directory: "." })).toEqual({ directory: "." });
	for (const key of ["fanOutThreshold", "fanInThreshold", "exportThreshold"]) {
		expect(
			schema.safeParse({ directory: ".", [key]: -0.5 }).success
		).toBeTrue();
		expect(
			schema.safeParse({ directory: ".", [key]: "10" }).success
		).toBeFalse();
	}
});

test("unregistered tools fail explicitly instead of borrowing neighboring keys", () => {
	expect(() => registeredInputKeys("missing-tool")).toThrow(
		'Tool "missing-tool" was not registered'
	);
});

test("shared describe catalogue retains every shipped variant", () => {
	const descriptions = [...REGISTERED_SCHEMAS.values()].flatMap((schema) =>
		Object.values(schema).map((leaf) => z.globalRegistry.get(leaf)?.description)
	);
	for (const family of Object.values(MCP_DESCRIPTIONS)) {
		for (const text of Object.values(family)) {
			expect(descriptions).toContain(text);
		}
	}
	expect(String(MCP_DESCRIPTIONS.includeIgnored.naming)).not.toBe(
		MCP_DESCRIPTIONS.includeIgnored.analysis
	);
});

import { makeTypeExtractionFixture } from "./commands/extract-type-test-helpers.ts";
