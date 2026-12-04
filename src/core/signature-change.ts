import path from "node:path";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import { diffDiagnostics } from "./diagnostics.ts";
import type {
	ModuleMutationInput,
	ModuleMutationInventory,
	ModuleMutationRefusal,
} from "./module-mutation-inventory.ts";
import { outsideModuleInputs } from "./module-mutation-inventory.ts";
import {
	type ParameterIntroductionSelection,
	selectParameterIntroduction,
} from "./parameter-introduction.ts";
import { normalizePath } from "./resolver.ts";
import {
	analyzeSignatureBinding,
	type SignatureCallPlan,
	type SignatureTarget,
} from "./signature-change-analysis.ts";
import {
	parseSignatureParameters,
	type SignatureParameter,
} from "./signature-change-input.ts";
import {
	signatureCallChanges,
	transformSignature,
} from "./signature-change-transform.ts";
import {
	type CompilerContextProof,
	changedCompilerContext,
	createTypeAwareLanguageService,
	languageServiceErrors,
} from "./source-file.ts";
import { applyTextChanges, hashPlannedContent } from "./text-changes.ts";

export interface SignatureChangePlan {
	target?: SignatureTarget;
	introduction?: ParameterIntroductionSelection;
	parameters?: SignatureParameter[];
	calls: SignatureCallPlan[];
	contents: Map<string, string>;
	inputs: ModuleMutationInput[];
	compilerContext: CompilerContextProof;
	errors: ModuleMutationRefusal[];
}

function validateMapping(
	target: SignatureTarget,
	parameters: SignatureParameter[]
): void {
	const names = new Set<string>();
	const kept = new Set<number>();
	for (const entry of parameters) {
		const original =
			"from" in entry ? target.parameters[entry.from] : undefined;
		if ("from" in entry && !original) {
			throw new Error(`Original parameter index ${entry.from} does not exist.`);
		}
		const name = entry.name ?? original?.name;
		if (!name || names.has(name)) {
			throw new Error("Final parameter names must be unique.");
		}
		names.add(name);
		if ("from" in entry) {
			kept.add(entry.from);
		}
	}
	for (const [index, parameter] of target.parameters.entries()) {
		if (!kept.has(index) && parameter.used) {
			throw new Error(
				`Parameter "${parameter.name}" is still referenced by the function body or type.`
			);
		}
	}
}

function suppliedArguments(
	parameters: SignatureParameter[],
	calls: SignatureCallPlan[],
	root: string
): Map<number, Map<string, string>> {
	const keys = new Set(calls.map((call) => `${call.file}\0${call.position}`));
	const result = new Map<number, Map<string, string>>();
	for (const [index, parameter] of parameters.entries()) {
		if ("from" in parameter) {
			continue;
		}
		const values = new Map<string, string>();
		for (const argument of parameter.arguments) {
			const key = `${normalizePath(path.resolve(root, argument.file))}\0${argument.position}`;
			if (!keys.has(key) || values.has(key)) {
				throw new Error(
					"Appended arguments contain an extra, stale or duplicate call identity."
				);
			}
			values.set(key, argument.value);
		}
		if (values.size !== keys.size) {
			throw new Error(
				"An appended parameter requires exactly one explicit argument for every resolved direct call."
			);
		}
		result.set(index, values);
	}
	return result;
}

function validateTypedChanges(
	originals: ReadonlyMap<string, string>,
	result: SignatureChangePlan,
	project: ProjectConfig
): void {
	const reads = new Map<string, string>();
	for (const [file, content] of result.contents) {
		const original = originals.get(file);
		if (original === undefined) {
			throw new Error("A planned file has no original source.");
		}
		const scope = createTypeAwareLanguageService(
			file,
			original,
			project.compilerOptions,
			project.rootDir
		);
		try {
			const before = languageServiceErrors(scope.service, file);
			if (before.length > 0) {
				throw new Error(
					`The selected context must typecheck before a signature change: ${before[0]}`
				);
			}
			scope.update(content, result.contents);
			const delta = diffDiagnostics(
				before,
				languageServiceErrors(scope.service, file)
			);
			if (delta.newErrors.length > 0) {
				throw new Error(
					`The signature change introduces a type error: ${delta.newErrors[0]}`
				);
			}
			for (const [input, text] of scope.reads) {
				const hash = hashPlannedContent(text);
				const prior = reads.get(input);
				if (prior !== undefined && prior !== hash) {
					throw new Error(
						`A typed dependency changed during planning: ${input}`
					);
				}
				reads.set(input, hash);
			}
			const proof = scope.contextProof();
			const changed = changedCompilerContext(proof);
			if (changed) {
				throw new Error(
					`Compiler resolution changed during planning: ${changed}`
				);
			}
			result.compilerContext.probes.push(...proof.probes);
			result.compilerContext.directories.push(...proof.directories);
			result.compilerContext.realPaths.push(...proof.realPaths);
		} finally {
			scope.service.dispose();
		}
	}
	result.inputs = [...reads].map(([file, expectedHash]) => ({
		file,
		expectedHash,
	}));
}

type SignatureOperation =
	| { kind: "change"; position: number; parameters: unknown }
	| { kind: "introduce"; name: string; start: number; end: number };

/** Complete original module identities drive every call; no AST survives one file scan. */
export async function planSignatureOperation(
	file: string,
	operation: SignatureOperation,
	inventory: ModuleMutationInventory,
	project: ProjectConfig
): Promise<SignatureChangePlan> {
	const result: SignatureChangePlan = {
		calls: [],
		contents: new Map(),
		inputs: [],
		compilerContext: { probes: [], directories: [], realPaths: [] },
		errors: [],
	};
	const originals = new Map<string, string>();
	const queue: { file: string; name: string }[] = [];
	const visitedExports = new Set<string>();
	const visitedBindings = new Set<string>();
	const read = async (source: string): Promise<string> => {
		const cached = originals.get(source);
		if (cached !== undefined) {
			return cached;
		}
		const content = await getRuntime().fs.readFile(source);
		if (hashPlannedContent(content) !== inventory.sources.get(source)?.hash) {
			throw new Error(`Source changed during signature planning: ${source}`);
		}
		originals.set(source, content);
		return content;
	};
	const publicName = (source: string, name: string): void => {
		const key = `${source}\0${name}`;
		if (visitedExports.has(key)) {
			return;
		}
		visitedExports.add(key);
		const record = inventory.sources.get(source);
		if (
			name === "default" ||
			record?.exports.filter((entry) => entry.name === name).length !== 1 ||
			record.usages.some((usage) => usage.type === "export-all")
		) {
			result.errors.push({
				file: source,
				code: "IncompleteCoverage",
				message: `Public identity "${name}" is default, ambiguous or exposed through an export-star surface.`,
			});
			return;
		}
		queue.push({ file: source, name });
	};
	const binding = async (
		source: string,
		offset: number,
		root: boolean
	): Promise<void> => {
		const key = `${source}\0${offset}`;
		if (visitedBindings.has(key)) {
			return;
		}
		visitedBindings.add(key);
		const analysis = analyzeSignatureBinding(
			source,
			await read(source),
			offset,
			project.compilerOptions,
			root
		);
		if (analysis.target) {
			result.target = analysis.target;
		}
		result.calls.push(...analysis.calls);
		result.errors.push(...analysis.errors);
		for (const name of analysis.exports) {
			publicName(source, name);
		}
	};
	try {
		let parameters =
			operation.kind === "change"
				? parseSignatureParameters(operation.parameters)
				: undefined;
		let position: number;
		if (operation.kind === "introduce") {
			result.introduction = selectParameterIntroduction(
				file,
				await read(file),
				operation.name,
				operation.start,
				operation.end
			);
			position = result.introduction.position;
		} else {
			position = operation.position;
			result.parameters = parameters;
		}
		await binding(file, position, true);
		result.errors.push(...outsideModuleInputs(inventory));
		for (const identity of queue) {
			for (const usage of inventory.consumers.get(identity.file) ?? []) {
				if (
					usage.type === "import-side-effect" ||
					usage.type === "require-resolve"
				) {
					continue;
				}
				if (
					usage.nested ||
					(usage.type !== "import-named" && usage.type !== "export-from")
				) {
					result.errors.push({
						file: usage.file,
						code: "IncompleteCoverage",
						message: `Line ${usage.line}: ${usage.type} cannot prove complete direct-call coverage.`,
					});
					continue;
				}
				for (const imported of usage.bindings.filter(
					(entry) => entry.imported === identity.name
				)) {
					if (imported.typeOnly) {
						result.errors.push({
							file: usage.file,
							code: "IncompleteCoverage",
							message: "A type-only function reference is unsupported.",
						});
						continue;
					}
					if (usage.type === "export-from") {
						publicName(usage.file, imported.local);
					} else {
						await binding(usage.file, imported.localStart, false);
					}
				}
			}
		}
		result.calls = [
			...new Map(
				result.calls.map((call) => [`${call.file}\0${call.position}`, call])
			).values(),
		].sort(
			(left, right) =>
				left.file.localeCompare(right.file) || left.position - right.position
		);
		if (!result.target || result.errors.length > 0) {
			return result;
		}
		if (result.introduction) {
			const selected = result.introduction;
			parameters = parseSignatureParameters([
				...result.target.parameters.map((_, from) => ({ from })),
				{
					name: selected.name,
					type: selected.type,
					arguments: result.calls.map((call) => ({
						file: call.file,
						position: call.position,
						value: selected.value,
					})),
				},
			]);
			result.parameters = parameters;
		}
		if (!parameters) {
			throw new Error("A complete signature mapping is required.");
		}
		validateMapping(result.target, parameters);
		const values = suppliedArguments(parameters, result.calls, project.rootDir);
		const affected = new Set([file, ...result.calls.map((call) => call.file)]);
		for (const source of affected) {
			const content = await read(source);
			const changes = signatureCallChanges(
				result.calls.filter((call) => call.file === source),
				parameters,
				result.target.parameters.length,
				values
			);
			result.contents.set(
				source,
				source === file
					? transformSignature(
							file,
							content,
							result.target,
							parameters,
							changes,
							project.compilerOptions,
							result.introduction
						)
					: applyTextChanges(content, changes)
			);
		}
		validateTypedChanges(originals, result, project);
	} catch (error) {
		result.errors.push({
			file,
			code: "UnsupportedTarget",
			message: error instanceof Error ? error.message : String(error),
		});
		result.contents.clear();
	}
	return result;
}
