import { z } from "zod";

const name = z.string().min(1);
const offset = z.number().int().nonnegative();
const boundary = z
	.strictObject({
		owner: name,
		rule: name,
		measure: z.strictObject({
			kind: z.enum(["dependency", "cycle"]),
			from: name,
			to: name,
		}),
	})
	.optional();

const step = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("move-declaration"),
		file: name,
		target: name,
		position: offset,
		additionalPositions: z.array(offset).optional(),
		preserveSourceExport: z.boolean().optional(),
		project: name.optional(),
		boundary,
	}),
	z.strictObject({
		kind: z.literal("extract-component"),
		file: name,
		selector: name,
		newFile: name,
		project: name.optional(),
		boundary,
	}),
	z.strictObject({
		kind: z.literal("substitute-import"),
		file: name,
		fromModule: name,
		fromName: name,
		toModule: name,
		toName: name,
		localName: name.optional(),
		returnProperty: name.optional(),
		project: name.optional(),
		boundary,
	}),
]);

export const refactorBatchManifestSchema = z.strictObject({
	root: name,
	steps: z.array(step).min(1).max(100),
	rebuild: z.boolean().optional(),
});

export type RefactorBatchManifest = z.infer<typeof refactorBatchManifestSchema>;
export type RefactorBatchStep = RefactorBatchManifest["steps"][number];
