import type { ModuleMutationResult } from "./module-mutation-plan.ts";
import type { ExtensionPolicy, PreferStrategy } from "./option-domains.ts";

export interface DirectoryMovePreferences {
	prefer?: PreferStrategy;
	extensions?: ExtensionPolicy;
}

export interface MoveDirectoryResult extends ModuleMutationResult {
	movedDirectory: { from: string; to: string };
	movedFiles: { from: string; to: string }[];
	directories: string[];
	coverage: { complete: boolean; scannedFiles: number };
	/** Actual retained changes after a failed apply or verification. */
	retainedPaths?: string[];
}
