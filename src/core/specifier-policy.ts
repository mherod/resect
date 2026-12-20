import path from "node:path";
import type {
	ExtensionPolicy,
	PreferStrategy,
} from "../commands/option-domains.ts";
import type { ModuleReference } from "../types/graph.ts";
import type { ProjectConfig } from "../types.ts";
import {
	calculateNewSpecifier,
	calculateRelativeSpecifier,
	findCrossPackageImport,
	findCrossPackageMoveImport,
	isCrossPackageMove,
	isRelativeImport,
	matchPathAlias,
	type ResolutionContext,
	resolveMovedAliasSpecifier,
} from "./resolver.ts";
import type { WorkspaceInfo } from "./workspace.ts";

interface Style {
	project: ProjectConfig;
	workspace?: WorkspaceInfo;
	prefer?: PreferStrategy;
	extensions?: ExtensionPolicy;
}

interface Move extends Style {
	oldPath: string;
	newPath: string;
}

/** The moved module determines ownership, even for a consumer already at the destination. */
export function prepareMoveSpecifiers(move: Move) {
	const { oldPath, newPath, workspace } = move;
	const crossPackage = workspace
		? isCrossPackageMove(oldPath, newPath, workspace)
		: false;
	// Source barrels remove outgoing exports without needing a destination route.
	// For consumers, share both successful and missing routes across all bindings.
	let route: string | null | undefined;
	return {
		...move,
		crossPackage,
		get packageSpecifier() {
			if (route === undefined) {
				route =
					crossPackage && workspace
						? findCrossPackageMoveImport(oldPath, newPath, workspace)
						: null;
			}
			return route;
		},
	};
}

interface MoveReference {
	kind: "move-reference";
	move: ReturnType<typeof prepareMoveSpecifiers>;
	reference: Pick<ModuleReference, "sourceFile" | "specifier">;
	via: "direct" | "barrel-binding";
}

interface InternalImport extends Style {
	kind: "internal-import";
	fromFile: string;
	target: string;
	specifier: string;
	preferRelative: boolean;
	/** The caller owns binding analysis. Query it only for a possible self-import. */
	findSibling?: () => string | null;
	destination?: { project: ProjectConfig; resolution?: ResolutionContext };
}

interface Extraction {
	kind: "extraction";
	fromFile: string;
	target: string;
	workspace?: WorkspaceInfo;
	addingToBarrel: false;
	keepExtension: boolean;
}

function extractionSpecifier({
	fromFile,
	target,
	workspace,
	addingToBarrel,
	keepExtension,
}: Extraction) {
	// Compare the importer and generated target. Extraction adds no barrel exports.
	if (workspace && isCrossPackageMove(fromFile, target, workspace)) {
		const route = findCrossPackageImport(target, workspace, addingToBarrel);
		if (route) {
			return route;
		}
	}
	const relative = calculateRelativeSpecifier(fromFile, target);
	const extension = keepExtension ? path.extname(target) : "";
	return extension && !relative.endsWith(extension)
		? `${relative}${extension}`
		: relative;
}

function internalSpecifier(request: InternalImport) {
	const {
		fromFile,
		specifier,
		target,
		project,
		prefer,
		extensions,
		workspace,
		destination,
	} = request;
	// A transform supplies a relative default only when no preference was given.
	let proposed =
		request.preferRelative && prefer === undefined
			? calculateRelativeSpecifier(fromFile, target, specifier, extensions)
			: calculateNewSpecifier(
					specifier,
					fromFile,
					target,
					target,
					project,
					prefer,
					extensions,
					workspace
				);
	const sibling =
		!isRelativeImport(specifier) && proposed.startsWith(".")
			? request.findSibling?.()
			: undefined;
	if (sibling) {
		proposed = calculateRelativeSpecifier(
			fromFile,
			sibling,
			specifier,
			extensions
		);
	}
	if (destination && workspace && matchPathAlias(specifier, project)) {
		return resolveMovedAliasSpecifier(
			specifier,
			proposed,
			fromFile,
			sibling ?? target,
			destination.project,
			workspace,
			extensions,
			destination.resolution
		);
	}
	return proposed;
}

/** A moved file's own dependency may have no valid spelling in its destination config. */
export function chooseSpecifier(request: InternalImport): string | null;
export function chooseSpecifier(request: Extraction | MoveReference): string;
export function chooseSpecifier(
	request: InternalImport | Extraction | MoveReference
): string | null {
	if (request.kind === "extraction") {
		return extractionSpecifier(request);
	}
	if (request.kind === "internal-import") {
		return internalSpecifier(request);
	}
	const {
		move,
		reference: { specifier, sourceFile },
	} = request;
	if (request.via === "barrel-binding") {
		return move.packageSpecifier ?? specifier;
	}
	return (
		move.packageSpecifier ??
		calculateNewSpecifier(
			specifier,
			sourceFile,
			move.oldPath,
			move.newPath,
			move.project,
			move.prefer,
			move.extensions,
			move.workspace
		)
	);
}
