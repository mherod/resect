import type { RenameRefusalCode } from "./lexical-rename.ts";
import type {
	ModuleNameBinding,
	PropagationInventory,
	PropagationModuleUsage,
	PropagationRefusal,
	PropagationSource,
} from "./rename-propagation-inventory.ts";
import type { TextChange } from "./text-changes.ts";

export interface PropagationFileRequest {
	position?: number;
	changes: TextChange[];
}

export interface PropagationRequests {
	files: Map<string, PropagationFileRequest>;
	errors: PropagationRefusal[];
}

interface PlanningState extends PropagationRequests {
	inventory: PropagationInventory;
	oldName: string;
	newName: string;
	publicFiles: Set<string>;
	queue: string[];
}

function refuse(
	state: PlanningState,
	file: string,
	code: RenameRefusalCode,
	message: string
): void {
	state.errors.push({ file, code, message });
}

function requestFor(
	state: PlanningState,
	file: string
): PropagationFileRequest {
	let request = state.files.get(file);
	if (!request) {
		request = { changes: [] };
		state.files.set(file, request);
	}
	return request;
}

function addBinding(
	state: PlanningState,
	file: string,
	position: number
): void {
	const request = requestFor(state, file);
	if (request.position !== undefined && request.position !== position) {
		refuse(
			state,
			file,
			"AmbiguousTarget",
			"Multiple local bindings would need the same propagated name."
		);
		return;
	}
	request.position = position;
}

function addName(
	state: PlanningState,
	file: string,
	name: { start: number; end: number }
): void {
	const changes = requestFor(state, file).changes;
	if (
		!changes.some(
			(change) => change.start === name.start && change.end === name.end
		)
	) {
		changes.push({ start: name.start, end: name.end, newText: state.newName });
	}
}

function addPublicSurface(state: PlanningState, file: string): void {
	if (state.publicFiles.has(file)) {
		return;
	}
	const source = state.inventory.sources.get(file);
	if (!source) {
		refuse(
			state,
			file,
			"IncompleteCoverage",
			"A required consumer is outside the selected project's source files."
		);
		return;
	}
	const matches = source.exports.filter(
		(entry) => entry.name === state.oldName
	);
	if (matches.length !== 1) {
		refuse(
			state,
			file,
			"AmbiguousTarget",
			`The propagated export "${state.oldName}" does not have one unambiguous public declaration.`
		);
		return;
	}
	if (
		state.oldName !== state.newName &&
		source.exports.some((entry) => entry.name === state.newName)
	) {
		refuse(
			state,
			file,
			"NameConflict",
			`The module already exports "${state.newName}".`
		);
		return;
	}
	if (source.usages.some((usage) => usage.type === "export-all")) {
		refuse(
			state,
			file,
			"IncompleteCoverage",
			"An export-star surface prevents proving the renamed module's complete public names."
		);
		return;
	}
	state.publicFiles.add(file);
	state.queue.push(file);
}

function selectRoot(state: PlanningState, source: PropagationSource): void {
	const matches = source.exports.filter(
		(entry) => entry.name === state.oldName
	);
	const root = matches[0];
	if (matches.length !== 1 || !root) {
		refuse(
			state,
			source.file,
			matches.length === 0 ? "UnresolvedTarget" : "AmbiguousTarget",
			`Expected one named export "${state.oldName}" declared in the selected source.`
		);
		return;
	}
	if (root.kind !== "declaration" && root.kind !== "local") {
		refuse(
			state,
			source.file,
			"UnsupportedTarget",
			"Select a named declaration or local export list; direct re-export, namespace and default roots are unsupported."
		);
		return;
	}
	const declarations = source.declarations.filter(
		(entry) => entry.name === root.local
	);
	const declaration = declarations[0];
	if (declarations.length !== 1 || !declaration) {
		refuse(
			state,
			source.file,
			declarations.length === 0 ? "UnresolvedTarget" : "AmbiguousTarget",
			"The export must refer to one local declaration; merged and overloaded roots are unsupported."
		);
		return;
	}
	if (declaration.imported) {
		refuse(
			state,
			source.file,
			"UnsupportedTarget",
			"An imported binding cannot be the propagation root; select its declaring module."
		);
		return;
	}
	if (root.explicitAlias) {
		addName(state, source.file, root);
	} else {
		addBinding(state, source.file, declaration.position);
	}
	addPublicSurface(state, source.file);
}

function propagateLocalExports(
	state: PlanningState,
	file: string,
	local: string
): void {
	const source = state.inventory.sources.get(file);
	if (
		source?.exports.some(
			(entry) =>
				entry.kind === "local" && entry.local === local && !entry.explicitAlias
		)
	) {
		addPublicSurface(state, file);
	}
}

function propagateBinding(
	state: PlanningState,
	usage: PropagationModuleUsage,
	binding: ModuleNameBinding
): void {
	if (binding.imported !== state.oldName) {
		return;
	}
	if (binding.explicitAlias || usage.type === "export-from") {
		addName(state, usage.file, binding);
	} else {
		addBinding(state, usage.file, binding.localStart);
		propagateLocalExports(state, usage.file, binding.local);
	}
	if (usage.type === "export-from" && !binding.explicitAlias) {
		addPublicSurface(state, usage.file);
	}
}

function propagateUsage(
	state: PlanningState,
	usage: PropagationModuleUsage
): void {
	if (
		usage.type === "import-side-effect" ||
		usage.type === "require-resolve" ||
		usage.type === "import"
	) {
		return;
	}
	if (
		usage.nested ||
		(usage.type !== "import-named" && usage.type !== "export-from")
	) {
		refuse(
			state,
			usage.file,
			"IncompleteCoverage",
			`Line ${usage.line}: ${usage.type} of affected module "${usage.specifier}" is not supported by propagation.`
		);
		return;
	}
	for (const binding of usage.bindings) {
		propagateBinding(state, usage, binding);
	}
}

/** Traverse original file/export identities, never rewritten ultimate targets.
 * Explicit aliases end public-name propagation, including same-spelling aliases. */
export function planPropagationRequests(
	inventory: PropagationInventory,
	file: string,
	oldName: string,
	newName: string
): PropagationRequests {
	const state: PlanningState = {
		inventory,
		oldName,
		newName,
		files: new Map(),
		errors: [...inventory.errors],
		publicFiles: new Set(),
		queue: [],
	};
	const source = inventory.sources.get(file);
	if (state.errors.length > 0) {
		return { files: state.files, errors: state.errors };
	}
	if (!source) {
		refuse(
			state,
			file,
			"InvalidScope",
			"The selected file is not included in this project."
		);
	} else if (oldName === "default" || newName === "default") {
		refuse(
			state,
			file,
			"UnsupportedTarget",
			"Propagation supports named exports; default export conversion is unsupported."
		);
	} else {
		selectRoot(state, source);
	}
	for (const member of inventory.sources.values()) {
		for (const usage of member.usages) {
			if (
				usage.type !== "require-resolve" &&
				!inventory.sources.has(usage.target)
			) {
				refuse(
					state,
					member.file,
					"IncompleteCoverage",
					`Line ${usage.line}: local module "${usage.specifier}" resolves outside the selected project, so its consumer chain cannot be proven complete.`
				);
			}
		}
	}
	for (
		let next = 0;
		next < state.queue.length && state.errors.length === 0;
		next++
	) {
		const target = state.queue[next];
		if (!target) {
			continue;
		}
		for (const usage of inventory.consumers.get(target) ?? []) {
			propagateUsage(state, usage);
		}
	}
	for (const affected of state.files.keys()) {
		if (inventory.sources.get(affected)?.ambient) {
			refuse(
				state,
				affected,
				"UnsupportedTarget",
				"Ambient declaration files cannot be changed by propagation."
			);
		}
	}
	return {
		files: state.errors.length > 0 ? new Map() : state.files,
		errors: state.errors,
	};
}
