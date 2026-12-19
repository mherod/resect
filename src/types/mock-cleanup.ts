import type {
	WorkspaceCoverage,
	WorkspaceVerification,
} from "./workspace-coverage.ts";

export interface UnknownMockTarget {
	mockFile: string;
	specifier: string;
	line: number;
	column: number;
	reason: string;
}

export type MockFactoryValueKind = "vi.fn" | "jest.fn" | "literal" | "other";

export type MockFactorySkipReason =
	| "async-factory"
	| "computed-property"
	| "non-object-literal-return"
	| "spread"
	| "unsupported-factory";

export interface MockSourceRange {
	start: number;
	end: number;
	line: number;
	column: number;
}

export interface MockFactoryEntry {
	key: string;
	valueNodeKind: MockFactoryValueKind;
	keyNode: MockSourceRange;
	propertyNode: MockSourceRange;
	factoryNode: MockSourceRange;
}

export interface MockFactorySkip {
	reason: MockFactorySkipReason;
	message: string;
	factoryNode?: MockSourceRange;
}

export interface MockCleanupSkipped {
	type: "mock-cleanup-skipped";
	mockFile: string;
	specifier: string;
	targetFile: string;
	reason: MockFactorySkipReason;
	message: string;
	factoryNode?: MockSourceRange;
}

export interface MockOrphan {
	mockFile: string;
	specifier: string;
	targetFile: string;
	orphanKey: string;
	valueNodeKind: MockFactoryValueKind;
	keyNode: MockSourceRange;
	propertyNode: MockSourceRange;
	factoryNode: MockSourceRange;
	factoryEntries: MockFactoryEntry[];
}

export interface MockCleanupSummary {
	totalMocks: number;
	totalOrphans: number;
	totalSkipped: number;
	filesWithOrphans: number;
	filesTouched: number;
}

export interface MockCleanupTypecheck {
	errorsBefore: string[];
	errorsAfter: string[];
	newErrors: string[];
	verificationIncomplete: boolean;
}

export interface MockCleanupReport {
	/** Workspace evidence is absent on single-project reports. */
	coverage?: WorkspaceCoverage;
	unknown?: UnknownMockTarget[];
	workspaceSnapshot?: string;
	schemaVersion: "1";
	directory: string;
	generatedAt: string;
	orphans: MockOrphan[];
	skipped: MockCleanupSkipped[];
	summary: MockCleanupSummary;
}

export interface MockCleanupApplyResult {
	checks?: WorkspaceVerification[];
	unrestoredFiles?: string[];
	dryRun: boolean;
	success: boolean;
	report: MockCleanupReport;
	modifiedFiles: string[];
	rolledBack: boolean;
	worktreeDirtyRollbackDisabled: boolean;
	errors: string[];
	typecheck?: MockCleanupTypecheck;
}

export interface MockCleanupOptions {
	/** Opt in to declared sibling packages and strict, verified workspace fixes. */
	workspace?: boolean;
	directory: string;
	project?: string;
	json?: boolean;
	fix?: boolean;
	dryRun?: boolean;
	force?: boolean;
	verify?: boolean;
}
