import { expect, test } from "bun:test";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import { type PlannedFileWrite, previewExtractComponent } from "../index.ts";
import { registerMutationTools } from "../mcp-tools/register-mutation.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import { extractionFixture } from "./extraction-test-helpers.ts";

interface ExtractionPayload {
	writes: PlannedFileWrite[];
	modifiedFiles?: string[];
	journalEntryId?: string;
	success?: boolean;
	result?: ExtractionPayload;
}

const cliOptions = {
	env: {
		PATH: `${path.resolve(import.meta.dir, "../../node_modules/.bin")}${path.delimiter}${process.env.PATH ?? ""}`,
	},
};

async function callExtractionTool(name: string, args: Record<string, unknown>) {
	const server = new McpServer({
		name: "extraction-test-server",
		version: "1",
	});
	registerMutationTools(server);
	const client = new Client({ name: "extraction-test-client", version: "1" });
	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	await server.connect(serverTransport);
	await client.connect(clientTransport);
	try {
		return CallToolResultSchema.parse(
			await client.callTool({ name, arguments: args })
		);
	} finally {
		await client.close();
		await server.close();
	}
}

for (const kind of ["component", "common"] as const) {
	for (const surface of ["CLI", "MCP"] as const) {
		test(`${surface} ${kind} extraction previews exact writes, journals apply, and exposes the entry ID`, async () => {
			const fixture = await extractionFixture(kind);
			const planned = await fixture.apply(true, { dryRun: true });
			expect(planned.success).toBe(true);
			if (kind === "component") {
				const preview = previewExtractComponent({
					file: fixture.path("Card.tsx"),
					selector: "aside",
					newFile: fixture.path(fixture.target),
				});
				expect(preview.writes).toEqual(planned.writes);
			}
			let preview: ExtractionPayload;
			if (surface === "CLI") {
				preview = await fixture.runJson<ExtractionPayload>(
					[...fixture.cliArgs, "--dry-run", "--journal", "--json"],
					cliOptions
				);
			} else {
				// The registered MCP tool must keep its default dryRun=true even with journaling requested.
				const response = await callExtractionTool(`extract-${kind}`, {
					...fixture.mcpArgs,
					journal: true,
				});
				expect(response.isError).not.toBe(true);
				preview = parseMcpTextPayload<ExtractionPayload>(response);
			}
			const normalizedWrites = preview.writes.map((write) => ({
				...write,
				file: path.resolve(fixture.dir, write.file),
			}));
			expect(normalizedWrites).toEqual(planned.writes);
			expect(preview.journalEntryId).toBeUndefined();
			expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(false);
			for (const [file, original] of Object.entries(fixture.files)) {
				expect(await Bun.file(fixture.path(file)).text()).toBe(original);
			}
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);

			let applied: ExtractionPayload;
			if (surface === "CLI") {
				applied = await fixture.runJson<ExtractionPayload>(
					[...fixture.cliArgs, "--journal", "--json"],
					cliOptions
				);
			} else {
				const response = await callExtractionTool(`extract-${kind}`, {
					...fixture.mcpArgs,
					journal: true,
					dryRun: false,
				});
				expect(response.isError).not.toBe(true);
				const payload = parseMcpTextPayload<ExtractionPayload>(response);
				applied = payload.result ?? payload;
			}
			const { entries } = await readOperationJournal(fixture.dir);
			expect(entries).toHaveLength(1);
			expect(applied.journalEntryId).toBe(entries[0]?.id);
			expect(
				applied.modifiedFiles
					?.map((file) => path.resolve(fixture.dir, file))
					.sort()
			).toEqual(planned.writes.map((write) => write.file).sort());
			for (const write of normalizedWrites) {
				expect(await Bun.file(write.file).text()).toBe(write.content);
			}
			await undoJournalOperation(fixture.dir);
			for (const [file, original] of Object.entries(fixture.files)) {
				expect(await Bun.file(fixture.path(file)).text()).toBe(original);
			}
			expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(false);
		});

		test(`${surface} ${kind} extraction keeps journaling disabled by default`, async () => {
			const fixture = await extractionFixture(kind);
			if (surface === "CLI") {
				const result = await fixture.run(
					[...fixture.cliArgs, "--json"],
					cliOptions
				);
				expect(result.exitCode, result.stderr).toBe(0);
			} else {
				const response = await callExtractionTool(`extract-${kind}`, {
					...fixture.mcpArgs,
					dryRun: false,
				});
				expect(response.isError).not.toBe(true);
			}
			expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(true);
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
		});
	}
}
