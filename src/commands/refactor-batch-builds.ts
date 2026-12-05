import { findPackageForPath } from "../core/resolver.ts";
import {
	discoverWorkspace,
	findBuildScript,
	type WorkspacePackage,
} from "../core/workspace.ts";
import { getRuntime } from "../runtime/index.ts";

export interface RefactorPackageBuild {
	name: string;
	cwd: string;
	command: string[];
}

function affectedDependencies(
	start: WorkspacePackage,
	packages: ReadonlyMap<string, WorkspacePackage>,
	affected: ReadonlySet<string>
): WorkspacePackage[] {
	const pending = [start];
	const seen = new Set([start.name]);
	const dependencies: WorkspacePackage[] = [];
	for (const pkg of pending) {
		const names = Object.keys({
			...pkg.dependencies,
			...pkg.devDependencies,
			...pkg.peerDependencies,
			...pkg.optionalDependencies,
		}).sort();
		for (const name of names) {
			const dependency = packages.get(name);
			if (!dependency || seen.has(name)) {
				continue;
			}
			seen.add(name);
			pending.push(dependency);
			if (affected.has(name)) {
				dependencies.push(dependency);
			}
		}
	}
	return dependencies;
}

export async function planRefactorBuilds(
	root: string,
	files: readonly string[]
): Promise<RefactorPackageBuild[]> {
	const workspace = await discoverWorkspace(root);
	if (!workspace) {
		throw new Error("Package rebuilds require a detected workspace.");
	}
	// The resolver takes the first match, so check nested packages before their parents.
	const packagesByPath = {
		...workspace,
		packages: workspace.packages.toSorted(
			(left, right) => right.path.length - left.path.length
		),
	};
	const affected = new Set(
		files.flatMap(
			(file) => findPackageForPath(file, packagesByPath)?.packageName ?? []
		)
	);
	const packages = new Map(workspace.packages.map((pkg) => [pkg.name, pkg]));
	const pending = new Set<string>();
	const completed = new Set<string>();
	const builds: RefactorPackageBuild[] = [];
	const manager = workspace.type === "unknown" ? "npm" : workspace.type;
	function visit(pkg: WorkspacePackage): void {
		if (completed.has(pkg.name)) {
			return;
		}
		if (pending.has(pkg.name)) {
			throw new Error(
				`Cannot order affected package rebuilds: dependency cycle at ${pkg.name}.`
			);
		}
		pending.add(pkg.name);
		for (const dependency of affectedDependencies(pkg, packages, affected)) {
			visit(dependency);
		}
		pending.delete(pkg.name);
		completed.add(pkg.name);
		const script = findBuildScript(pkg);
		if (script) {
			builds.push({
				name: pkg.name,
				cwd: pkg.path,
				command: [manager, "run", script],
			});
		}
	}
	for (const pkg of packages.values()) {
		if (affected.has(pkg.name)) {
			visit(pkg);
		}
	}
	return builds;
}

export async function runRefactorBuild(
	build: RefactorPackageBuild
): Promise<void> {
	const { exitCode, stderr, stdout } = await getRuntime().process.exec(
		build.command,
		{ cwd: build.cwd }
	);
	if (exitCode !== 0) {
		throw new Error(
			`Build failed for ${build.name} (exit ${exitCode}): ${(stderr || stdout).slice(-2000)}`
		);
	}
}
