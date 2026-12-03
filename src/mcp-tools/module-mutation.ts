import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { setupCommandContext } from "../commands/command-context.ts";
import type { ModuleMutationResult } from "../commands/module-mutation-plan.ts";
import type {
	ModuleMutationCommandOptions,
	ModuleMutationExecutor,
	ModuleMutationSerializer,
} from "../commands/module-mutation-presentation.ts";
import {
	errorText,
	jsonText,
	tsconfigNotFound,
	WORKTREE_BLOCKED_MESSAGE,
} from "./shared.ts";

/** Apply MCP preview/dirty-worktree defaults around the shared data operation. */
export function createModuleMutationTool<
	Options extends ModuleMutationCommandOptions,
	Result extends ModuleMutationResult,
>(
	execute: ModuleMutationExecutor<Options, Result>,
	serialize: ModuleMutationSerializer<Result>
): (args: Options) => Promise<CallToolResult> {
	return async (args) => {
		const file = path.resolve(args.file);
		const context = await setupCommandContext({
			project: args.project,
			searchPath: path.dirname(file),
			targetFile: file,
			workspace: "none",
		});
		if (!context) {
			return tsconfigNotFound(file);
		}
		const outcome = await execute(
			{ ...args, file, dryRun: args.dryRun ?? true },
			context.project,
			{ blockDirtyDryRun: true, guardDir: context.project.rootDir }
		);
		if (outcome.blocked || !outcome.result) {
			return errorText(WORKTREE_BLOCKED_MESSAGE);
		}
		return jsonText(
			serialize(outcome.result, outcome, context.project.rootDir)
		);
	};
}
