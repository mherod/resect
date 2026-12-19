/**
 * Public API for resect — runtime-agnostic TypeScript/JavaScript refactoring.
 *
 * Use `setRuntime(bunRuntime)` (default) or `setRuntime(nodeRuntime)` before
 * calling any command that touches the filesystem.
 */

// ── Commands: affected ──────────────────────────────────────────────
export type { AffectedOptions } from "./commands/affected.ts";
export { affected, affectedCommand } from "./commands/affected.ts";
// ── Commands: alias ─────────────────────────────────────────────────
export type {
	AliasChange,
	AliasOptions,
	AliasResult,
	MissedEquivalent,
	WorkspaceAliasExecution,
} from "./commands/alias.ts";
export {
	aliasCommand,
	executeWorkspaceAlias,
	normalizeImports,
	planAliasEdits,
	renameImportSpecifiers,
} from "./commands/alias.ts";
// ── Commands: analyze ───────────────────────────────────────────────
export type {
	AnalyzeFileOptions,
	AnalyzeOptions,
} from "./commands/analyze.ts";
export { analyze, analyzeCommand } from "./commands/analyze.ts";
// ── Commands: analyze-impact ────────────────────────────────────────
export type { AnalyzeImpactOptions } from "./commands/analyze-impact.ts";
export {
	analyzeImpact,
	analyzeImpactCommand,
} from "./commands/analyze-impact.ts";
// ── Commands: audit ─────────────────────────────────────────────────
export type {
	AuditAnalysis,
	AuditJsonReport,
	AuditOptions,
	AuditProjectGraph,
	AuditReport,
	Cycle,
	ExcludedGeneratedFile,
	FileMetrics,
} from "./commands/audit.ts";
export {
	analyzeAudit,
	auditCommand,
	auditReportToJson,
	buildAuditReport,
	computeMetrics,
	detectCycles,
} from "./commands/audit.ts";
// ── Commands: barrel ────────────────────────────────────────────────
export type {
	BarrelOptions,
	BarrelReportContext,
} from "./commands/barrel.ts";
export {
	analyzeBarrels,
	barrelCommand,
	barrelReportToJson,
	buildBarrelReport,
} from "./commands/barrel.ts";
export type {
	ChangeSignatureExecutionContext,
	ChangeSignatureOptions,
	ChangeSignatureResult,
} from "./commands/change-signature.ts";
export {
	changeSignatureCommand,
	executeChangeSignature,
	serializeChangeSignatureOutcome,
} from "./commands/change-signature.ts";
// ── Commands: convert-export ────────────────────────────────────────
export type {
	ConvertExportExecutionContext,
	ConvertExportOptions,
	ConvertExportResult,
} from "./commands/convert-export.ts";
export {
	convertExportCommand,
	executeConvertExport,
} from "./commands/convert-export.ts";
export type {
	DeleteDeclarationExecutionContext,
	DeleteDeclarationOptions,
	DeleteDeclarationResult,
} from "./commands/delete-declaration.ts";
export {
	deleteDeclarationCommand,
	executeDeleteDeclaration,
	serializeDeleteDeclarationOutcome,
} from "./commands/delete-declaration.ts";
// ── Commands: deps ──────────────────────────────────────────────────
export type {
	DepsExecutionDependencies,
	DepsOptions,
	LockfileRefreshResult,
} from "./commands/deps.ts";
export {
	buildDependencyContractReport,
	depsCommand,
	executeDeps,
	formatDependencyContractReport,
	planDependencyManifestEdits,
	refreshWorkspaceLockfile,
} from "./commands/deps.ts";
// ── Commands: discover ──────────────────────────────────────────────
export type {
	DiscoverOptions,
	DiscoverProjectResult,
} from "./commands/discover.ts";
export {
	discoverCommand,
	discoverProjectReport,
	discoverProjects,
} from "./commands/discover.ts";
// ── Commands: extract-common ────────────────────────────────────────
export type {
	ExtractCommonOptions,
	ExtractCommonResult,
} from "./commands/extract-common.ts";
export {
	extractCommonCommand,
	runExtractCommon,
} from "./commands/extract-common.ts";
// ── Commands: extract-component ─────────────────────────────────────
export type {
	ComponentCodegenResult,
	ComponentNames,
	ExtractComponentApplyResult,
	ExtractComponentOptions,
	ExtractComponentPreview,
	ExtractComponentReport,
	ExtractComponentTypecheck,
	ExtractComponentWrite,
	FreeVariableReport,
	JsxNodeKind,
	LocatedJsxNode,
	PropCandidate,
	UnliftableHook,
} from "./commands/extract-component.ts";
export {
	analyzeExtractComponentFreeVariables,
	buildExtractComponentModule,
	classifyFreeVariables,
	collectJsxImports,
	componentNamesFromNewFile,
	executeExtractComponent,
	extractComponentCommand,
	generateComponentModule,
	locateExtractComponentTarget,
	locateJsxNode,
	parseSelector,
	planExtractComponentWrites,
	previewExtractComponent,
	reindentJsx,
	renderPropsInterface,
	resolveJsxTsNode,
	toPascalCase,
} from "./commands/extract-component.ts";
export type {
	ExtractConstantExecutionContext,
	ExtractConstantOptions,
	ExtractConstantResult,
} from "./commands/extract-constant.ts";
export {
	executeExtractConstant,
	extractConstantCommand,
	serializeExtractConstantOutcome,
} from "./commands/extract-constant.ts";
export type {
	ExtractFunctionExecutionContext,
	ExtractFunctionOptions,
	ExtractFunctionResult,
} from "./commands/extract-function.ts";
export {
	executeExtractFunction,
	extractFunctionCommand,
	serializeExtractFunctionOutcome,
} from "./commands/extract-function.ts";
export type {
	ExtractInterfaceExecutionContext,
	ExtractInterfaceOptions,
	ExtractInterfaceResult,
} from "./commands/extract-interface.ts";
export {
	executeExtractInterface,
	extractInterfaceCommand,
	serializeExtractInterfaceOutcome,
} from "./commands/extract-interface.ts";
export type {
	ExtractTypeExecutionContext,
	ExtractTypeOptions,
	ExtractTypeResult,
} from "./commands/extract-type.ts";
export {
	executeExtractType,
	extractTypeCommand,
	serializeExtractTypeOutcome,
} from "./commands/extract-type.ts";
// ── Commands: find ──────────────────────────────────────────────────
export type {
	ExportMatch,
	FileMatch,
	FindOptions,
	FindResult,
} from "./commands/find.ts";
export {
	findCommand,
	findInProject,
	search,
	searchAsync,
} from "./commands/find.ts";
// ── Commands: inline ────────────────────────────────────────────────
export type {
	InlineConflict,
	InlineOptions,
	InlineResult,
	InlineRewrite,
} from "./commands/inline.ts";
export { inlineBarrel, inlineCommand } from "./commands/inline.ts";
export type {
	InlineConstantExecutionContext,
	InlineConstantOptions,
	InlineConstantResult,
} from "./commands/inline-constant.ts";
export {
	executeInlineConstant,
	inlineConstantCommand,
	serializeInlineConstantOutcome,
} from "./commands/inline-constant.ts";
export type {
	IntroduceParameterExecutionContext,
	IntroduceParameterOptions,
	IntroduceParameterResult,
} from "./commands/introduce-parameter.ts";
export {
	executeIntroduceParameter,
	introduceParameterCommand,
	serializeIntroduceParameterOutcome,
} from "./commands/introduce-parameter.ts";
// ── Commands: mock-cleanup ─────────────────────────────────────────
export {
	applyMockCleanup,
	applyWorkspaceMockCleanup,
	buildMockCleanupReport,
	findMockOrphans,
	formatMockCleanupReport,
	mockCleanupCommand,
} from "./commands/mock-cleanup.ts";
// ── Commands: move ──────────────────────────────────────────────────
export type { MoveOptions } from "./commands/move.ts";
export {
	moveCommand,
	moveModule,
	rollbackTransformMove,
} from "./commands/move.ts";
export type {
	MoveBatchEntry,
	MoveBatchItemResult,
	MoveBatchOptions,
	MoveBatchResult,
} from "./commands/move-batch.ts";
export {
	loadMoveBatchFile,
	moveBatch,
	moveBatchCommand,
	serializeMoveBatchResult,
	validateMoveBatch,
} from "./commands/move-batch.ts";
export type {
	MoveDeclarationExecutionContext,
	MoveDeclarationOptions,
	MoveDeclarationResult,
} from "./commands/move-declaration.ts";
export {
	executeMoveDeclaration,
	moveDeclarationCommand,
} from "./commands/move-declaration.ts";
// ── Commands: directory movement ───────────────────────────────────
export type {
	MoveDirectoryExecutionContext,
	MoveDirectoryOptions,
	MoveDirectoryResult,
} from "./commands/move-directory.ts";
export {
	executeMoveDirectory,
	moveDirectoryCommand,
	serializeMoveDirectoryOutcome,
} from "./commands/move-directory.ts";
// ── Commands: naming ───────────────────────────────────────────────
export type { NamingFixResult } from "./commands/naming.ts";
export {
	applyNamingFix,
	buildNamingReport,
	findNamingViolations,
	formatNamingReport,
	namingCommand,
} from "./commands/naming.ts";
// ── Commands: organise ─────────────────────────────────────────────
export {
	buildOrganiseReport,
	organiseCommand,
} from "./commands/organise.ts";
// ── Commands: package-audit ────────────────────────────────────────
export type {
	PackageAuditFinding,
	PackageAuditMove,
	PackageAuditOptions,
	PackageAuditReport,
} from "./commands/package-audit.ts";
export { auditPackage, packageAuditCommand } from "./commands/package-audit.ts";
export type {
	RefactorBatchJob,
	RefactorBatchProgress,
	RefactorBatchReport,
} from "./commands/refactor-batch.ts";
export {
	executeRefactorBatch,
	recoverRefactorBatchCommand,
	refactorBatchCommand,
	refactorBatchStatus,
	startRefactorBatch,
} from "./commands/refactor-batch.ts";
export type {
	RefactorBatchManifest,
	RefactorBatchStep,
} from "./commands/refactor-batch-input.ts";
// ── Commands: rename ────────────────────────────────────────────────
export type {
	RenameExecutionContext,
	RenameOptions,
	RenameResult,
} from "./commands/rename.ts";
export {
	executeRename,
	renameCommand,
	renameInSourceFile,
	renameSymbol,
} from "./commands/rename.ts";
// ── Commands: similar ───────────────────────────────────────────────
export type { SimilarOptions } from "./commands/similar.ts";
export { similarCommand } from "./commands/similar.ts";
// ── Commands: test-relocation ──────────────────────────────────────
export {
	applyRelocations,
	buildTestRelocationReport,
	findTestRelocations,
	formatTestRelocationReport,
	testRelocationCommand,
} from "./commands/test-relocation.ts";
export {
	applyTidyFixes,
	buildTidyReport,
	formatTidyReport,
	previewTidyFixes,
	tidyCommand,
} from "./commands/tidy.ts";
// ── Commands: tidy ─────────────────────────────────────────────────
export type { TidyApplyResult } from "./commands/tidy-plans.ts";
// ── Commands: undo ─────────────────────────────────────────────────
export type {
	UndoOptions,
	UndoResult,
	UndoVerification,
} from "./commands/undo.ts";
export { executeUndo, undoCommand } from "./commands/undo.ts";
// ── Commands: unused ────────────────────────────────────────────────
export type {
	PublicApiExport,
	UnusedExport,
	UnusedOptions,
	UnusedReport,
} from "./commands/unused.ts";
export {
	buildImportedBindingsMap,
	computeOrphanFiles,
	countInternalReferences,
	findUnusedExports,
	findUnusedExportsFromGraphs,
	hasNoExternalUsage,
	isExportUsed,
	unusedCommand,
} from "./commands/unused.ts";
// ── Commands: workspace ─────────────────────────────────────────────
export type { WorkspaceOptions } from "./commands/workspace.ts";
export { workspaceCommand } from "./commands/workspace.ts";
export type { ConstantExtractionSelection } from "./core/constant-extraction.ts";
export type { ConstantInliningSelection } from "./core/constant-inlining.ts";
export type {
	DeclarationDeletionReference,
	DeclarationDeletionSelection,
} from "./core/declaration-deletion.ts";
export type {
	DeclarationDependencyGroup,
	DeclarationGroupMember,
} from "./core/declaration-move-group.ts";
// ── Core: dependency contracts ──────────────────────────────────────
export { analyzeDependencyContracts } from "./core/dependency-contracts.ts";
export type {
	EvaluateExportLivenessOptions,
	ExportLivenessCandidate,
	ExportLivenessFileVerdict,
	ExportLivenessResult,
} from "./core/export-liveness.ts";
export { evaluateExportLiveness } from "./core/export-liveness.ts";
export type { FunctionExtractionSelection } from "./core/function-extraction.ts";
export type { DependencyGraph, GraphBuildOptions } from "./core/graph.ts";
export {
	buildDependencyGraph,
	findAllReferences,
	findBarrelReExports,
	getImports,
	isBarrelFile,
} from "./core/graph.ts";
export type { InterfaceExtractionSelection } from "./core/interface-extraction.ts";
export type { InterfaceExtractionInput } from "./core/interface-extraction-input.ts";
export type { RenameRefusalCode } from "./core/lexical-rename.ts";
// ── Core: mutation failures ─────────────────────────────────────────
export { MutationExecutionError } from "./core/mutation-pipeline.ts";
// ── Core: project & graph ───────────────────────────────────────────
export {
	createProgram,
	getProjectFiles,
	loadProject,
	resolveTsConfig,
} from "./core/project.ts";
// ── Core: resolver ──────────────────────────────────────────────────
export type { ResolutionContext } from "./core/resolver.ts";
export {
	calculateNewSpecifier,
	calculateRelativeSpecifier,
	createResolutionContext,
	findAliasForPath,
	findCrossPackageImport,
	findPackageForPath,
	isBareImport,
	isCrossPackageMove,
	isRelativeImport,
	normalizePath,
	resolveModuleSpecifier,
} from "./core/resolver.ts";
// ── Core: scanner ───────────────────────────────────────────────────
export type { ExternalImport } from "./core/scanner.ts";
export {
	scanBarrelExports,
	scanExports,
	scanExternalImports,
	scanModuleReferences,
} from "./core/scanner.ts";
export type { SignatureCall } from "./core/signature-change-analysis.ts";
export type {
	SignatureCallArgument,
	SignatureParameter,
} from "./core/signature-change-input.ts";
// ── Core: similarity ────────────────────────────────────────────────
export type {
	AnalyzeSimilarityOptions,
	SimilarityDiscoveryOptions,
	SimilarityFilterOptions,
} from "./core/similarity.ts";
export { analyzeSimilarity } from "./core/similarity.ts";
// ── Core types ──────────────────────────────────────────────────────
export type {
	SerializedEdit,
	StructuredEdit,
	TextChange,
} from "./core/text-changes.ts";
export {
	applyStructuredEdits,
	createStructuredEdit,
	formatUnifiedDiff,
	serializeStructuredEdits,
} from "./core/text-changes.ts";
// ── Core: transform config (epic #103) ─────────────────────────────
export {
	DEFAULT_TRANSFORM_CONFIG_PATH,
	loadTransformConfig,
	validateTransformConfig,
} from "./core/transform-config.ts";
export {
	applyTransformRules,
	planTransformRewrites,
} from "./core/transform-visitor.ts";
// ── Core: tsconfig discovery ────────────────────────────────────────
export type {
	ProjectDiscovery,
	TsConfigInfo,
} from "./core/tsconfig-discovery.ts";
export {
	discoverProject,
	findOwningConfig,
} from "./core/tsconfig-discovery.ts";
export {
	analyzeTurboDependencyContracts,
	planTurboDependencyEdits,
} from "./core/turbo-deps.ts";
export type { TypeExtractionSelection } from "./core/type-extraction.ts";
// ── Core: verification ──────────────────────────────────────────────
export {
	canTypeCheck,
	runTypeCheck,
	verifyTypeChecking,
} from "./core/verify.ts";
// ── Core: workspace ─────────────────────────────────────────────────
export type { WorkspaceInfo, WorkspacePackage } from "./core/workspace.ts";
export { discoverWorkspace } from "./core/workspace.ts";
// ── Runtime abstraction ─────────────────────────────────────────────
export type { FileSystem, GlobRunner, Runtime } from "./runtime/index.ts";
export {
	bunRuntime,
	getRuntime,
	nodeRuntime,
	setRuntime,
} from "./runtime/index.ts";
export type { AnalysisResult, ExportInfo } from "./types/analysis.ts";
// ── Types: barrel ──────────────────────────────────────────────────
export type {
	BarrelInfo,
	BarrelReport,
	BarrelScan,
	SubpathShadowing,
} from "./types/barrel.ts";
export type {
	MutatingCommandOptions,
	PlannedFileWrite,
} from "./types/commands.ts";
// ── Types: dependency contracts ─────────────────────────────────────
export type {
	ConsumerDependencyContract,
	ConsumerDependencyContractInput,
	DependencyContractChange,
	DependencyContractConflict,
	DependencyContractConflictRequirement,
	DependencyContractIssue,
	DependencyContractIssueCode,
	DependencyContractPolicy,
	DependencyContractReport,
	DependencyContractRequirement,
	DependencyContractSummary,
	DependencyRequirementKind,
	DependencyRequirementReason,
	DependencySection,
	DepsApplyResult,
	TurboDependencyChange,
} from "./types/deps.ts";
export { DEPENDENCY_SECTIONS } from "./types/deps.ts";
export type {
	BarrelExport,
	BarrelExportEntry,
	ImportBinding,
	ModuleReference,
	ReferenceType,
} from "./types/graph.ts";
export type { BreakingRisk, ImpactReport } from "./types/impact.ts";
export type {
	MockCleanupApplyResult,
	MockCleanupOptions,
	MockCleanupReport,
	MockCleanupSkipped,
	MockCleanupSummary,
	MockCleanupTypecheck,
	MockFactoryEntry,
	MockFactorySkip,
	MockFactorySkipReason,
	MockFactoryValueKind,
	MockOrphan,
	MockSourceRange,
	UnknownMockTarget,
} from "./types/mock-cleanup.ts";
export type {
	DependencyChange,
	DependencyField,
	MoveError,
	MoveOperation,
	MoveResult,
	UpdatedReference,
} from "./types/move.ts";
// ── Types: naming ──────────────────────────────────────────────────
export type {
	DetectedFilenameCasing,
	FilenameCasing,
	NamingAnalysisOptions,
	NamingOptions,
	NamingReport,
	NamingViolation,
	PrimaryExportKind,
} from "./types/naming.ts";
// ── Types: organise ────────────────────────────────────────────────
export type {
	BasenameCollision,
	ExportConflict,
	MisplacedFile,
	OrganiseOptions,
	OrganiseReport,
	SignatureInfo,
} from "./types/organise.ts";
export type { ProgressCallback } from "./types/progress.ts";
export type {
	DeclarationKind,
	FunctionInfo,
	SimilarityBucket,
	SimilarityGroup,
	SimilarityReport,
} from "./types/similar.ts";
export type {
	TestRelocation,
	TestRelocationApplyResult,
	TestRelocationImport,
	TestRelocationOptions,
	TestRelocationReason,
	TestRelocationReport,
} from "./types/test-relocation.ts";
export type {
	TidyAuditFinding,
	TidyFinding,
	TidyOptions,
	TidyReport,
	TidySimilarFinding,
	TidySimilarMember,
	TidyUnusedFinding,
} from "./types/tidy.ts";
export type {
	TransformConfig,
	TransformRewrite,
	TransformRule,
} from "./types/transform.ts";
export type {
	WorkspaceCoverage,
	WorkspacePackageScan,
	WorkspaceScanEntry,
	WorkspaceVerification,
} from "./types/workspace-coverage.ts";
export type { ProjectConfig, ProjectReference } from "./types.ts";
