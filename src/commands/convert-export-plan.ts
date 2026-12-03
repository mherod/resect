import path from "node:path";
import {
	planExportConversionEdits,
	selectExportConversion,
} from "../core/export-conversion.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationRefusal,
} from "../core/module-mutation-inventory.ts";
import { normalizePath } from "../core/resolver.ts";
import type { ProjectConfig } from "../types.ts";
import type { ConvertExportResult } from "./convert-export.ts";
import {
	composeModuleMutationPlan,
	type ModuleMutationPlan,
} from "./module-mutation-plan.ts";

export type ConvertExportPlan = ModuleMutationPlan<ConvertExportResult>;

export function refusedExportConversion(
	file: string,
	oldName: string,
	newName: string,
	errors: ModuleMutationRefusal[]
): ConvertExportPlan {
	return {
		result: {
			success: false,
			convertedExport: { file, oldName, newName },
			edits: [],
			updatedReferences: [],
			errors,
		},
		writes: [],
	};
}

export async function planConvertExport(
	filePath: string,
	oldName: string,
	newName: string,
	project: ProjectConfig
): Promise<ConvertExportPlan> {
	const file = normalizePath(path.resolve(filePath));
	const inventory = await buildModuleMutationInventory(
		project,
		"export conversion"
	);
	const { selection, errors } = selectExportConversion(
		inventory,
		file,
		oldName,
		newName
	);
	if (!selection) {
		return refusedExportConversion(file, oldName, newName, errors);
	}
	return composeModuleMutationPlan<ConvertExportResult>(
		project,
		inventory,
		{
			success: true,
			convertedExport: { file, oldName, newName },
			edits: [],
			updatedReferences: [],
			errors: [],
		},
		selection.files.keys(),
		{ oldName, newName, operation: "export conversion" },
		(target, content) =>
			planExportConversionEdits(
				target,
				content,
				selection,
				project.compilerOptions
			)
	);
}
