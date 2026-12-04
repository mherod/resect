import type { RenameRefusal } from "./lexical-rename.ts";
import type { ModuleMutationInput } from "./module-mutation-inventory.ts";
import type { CompilerContextProof } from "./source-file.ts";
import type { TextChange } from "./text-changes.ts";

/** Plain results outlive the disposed selected-file compiler service. */
export interface TypedSourcePlan<Selection> {
	changes: TextChange[];
	selection?: Selection;
	inputs?: ModuleMutationInput[];
	compilerContext?: CompilerContextProof;
	error?: RenameRefusal;
}
