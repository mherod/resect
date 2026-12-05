import type {
	ModuleMutationInventory,
	ModuleMutationRefusal,
	ModuleMutationResolution,
	ModuleMutationUsage,
} from "./module-mutation-inventory.ts";
import { reachableNodes } from "./reachability.ts";

function evaluatesModule(edge: ModuleMutationResolution): boolean {
	return (
		!edge.typeOnly &&
		edge.type !== "require-resolve" &&
		edge.type !== "import-dynamic"
	);
}

/** Only added edges can introduce a cycle; unrelated existing cycles stay outside the refusal. */
export function introducedModuleCycle(
	inventory: ModuleMutationInventory,
	proposed: ReadonlyMap<string, ModuleMutationUsage[]>
): ModuleMutationRefusal | undefined {
	const targets = (usages: ModuleMutationUsage[]) =>
		new Set(
			usages
				.filter((usage) => usage.type !== "require-resolve")
				.map((usage) => usage.target)
		);
	const graph = new Map(
		[...inventory.sources].map(([file, source]) => [
			file,
			targets(source.usages),
		])
	);
	for (const [file, usages] of proposed) {
		graph.set(file, targets(usages));
	}
	const reachable = new Map<string, ReadonlySet<string>>();
	for (const [file, usages] of proposed) {
		const before = targets(inventory.sources.get(file)?.usages ?? []);
		for (const target of targets(usages)) {
			if (before.has(target)) {
				continue;
			}
			let closure = reachable.get(target);
			if (!closure) {
				closure = reachableNodes([target], (node) => graph.get(node) ?? []);
				reachable.set(target, closure);
			}
			if (closure.has(file)) {
				return {
					file,
					code: "UnsupportedTarget",
					message:
						"Declaration movement would introduce a module dependency cycle.",
				};
			}
		}
	}
	return undefined;
}

/** Prove eager runtime dependencies using detached records from the bounded inventory. */
export function validateRuntimeClosure(
	inventory: ModuleMutationInventory,
	roots: Iterable<string>
): ModuleMutationRefusal | undefined {
	const rootFiles = new Set(roots);
	const parentEdges = new Map<string, ModuleMutationResolution>();
	const trace = (file: string): string => {
		const chain = [file];
		for (
			let edge = parentEdges.get(file);
			edge;
			edge = parentEdges.get(edge.file)
		) {
			chain.push(`${edge.file} via "${edge.specifier}"`);
		}
		return ` Initialization path: ${chain.reverse().join(" → ")}.`;
	};
	let failure: ModuleMutationRefusal | undefined;
	reachableNodes(rootFiles, (file) => {
		if (failure) {
			return [];
		}
		const source = inventory.sources.get(file);
		if (!source) {
			failure = {
				file,
				code: "IncompleteCoverage",
				message: `A runtime dependency is outside the proven module inventory.${trace(file)}`,
			};
			return [];
		}
		if (source.initializationError) {
			failure = {
				file,
				code: "UnsupportedTarget",
				message: `${source.initializationError}${trace(file)}`,
			};
			return [];
		}
		const targets: string[] = [];
		for (const edge of source.resolutions) {
			if (!evaluatesModule(edge)) {
				continue;
			}
			if (edge.kind !== "resolved" || !edge.target) {
				failure = {
					file,
					code: "UnsupportedTarget",
					message: `Runtime dependency "${edge.specifier}" has no proven initialization behavior.${trace(file)}`,
				};
				return [];
			}
			if (!(rootFiles.has(edge.target) || parentEdges.has(edge.target))) {
				parentEdges.set(edge.target, edge);
			}
			targets.push(edge.target);
		}
		return targets;
	});
	return failure;
}
