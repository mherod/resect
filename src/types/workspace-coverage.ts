/** One selected package or configuration in a workspace-enabled report. */
export interface WorkspaceScanEntry {
	path: string;
	status: "scanned" | "omitted" | "failed";
	scannedFiles: number;
	reason?: string;
}

export interface WorkspacePackageScan extends WorkspaceScanEntry {
	manifest: string;
	name?: string;
}

export interface WorkspaceCoverage {
	outcome: "success" | "partial" | "failure";
	reportRoot: string;
	workspaceRoot: string | null;
	fallback?: "no-workspace" | "empty-workspace";
	packages: WorkspacePackageScan[];
	configs: WorkspaceScanEntry[];
	/** Unique sources across all selected configurations, including sibling context. */
	scannedFiles: number;
	errors: string[];
}

export interface WorkspaceVerification {
	config: string;
	phase: "baseline" | "closing";
	errorsBefore: string[];
	errorsAfter: string[];
	newErrors: string[];
	verificationIncomplete: boolean;
	verificationException?: string;
}
