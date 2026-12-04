import {
	type ExtractConstantResult,
	executeExtractConstant,
} from "./extract-constant.ts";
import { planExtractConstant } from "./extract-constant-plan.ts";
import {
	CONSTANT_EXTRACTION_FILES,
	CONSTANT_EXTRACTION_SOURCE,
	makeConstantExtractionFixture,
} from "./extract-constant-test-helpers.ts";
import {
	type ExtractFunctionResult,
	executeExtractFunction,
} from "./extract-function.ts";
import { planExtractFunction } from "./extract-function-plan.ts";
import {
	EXTRACTION_FILES,
	EXTRACTION_SOURCE,
	makeFunctionExtractionFixture,
} from "./extract-function-test-helpers.ts";
import { type ExtractTypeResult, executeExtractType } from "./extract-type.ts";
import { planExtractType } from "./extract-type-plan.ts";
import {
	makeTypeExtractionFixture,
	TYPE_EXTRACTION_FILES,
	TYPE_EXTRACTION_SOURCE,
} from "./extract-type-test-helpers.ts";

export type RangeExtractionResult =
	| ExtractFunctionResult
	| ExtractTypeResult
	| ExtractConstantResult;

export const RANGE_EXTRACTION_CASES = [
	{
		command: "extract-constant",
		makeFixture: makeConstantExtractionFixture,
		execute: executeExtractConstant,
		tool: extractConstantTool,
		conflictingName: "price",
		plan: planExtractConstant,
		files: CONSTANT_EXTRACTION_FILES,
		source: CONSTANT_EXTRACTION_SOURCE,
		result: 14,
		appliedMarker: "const total =",
		contextSelection: "input.value + 1",
		contextSource:
			'import type { Value } from "external";\nexport function run(input: Value) { return input.value + 1; }',
	},
	{
		command: "extract-function",
		makeFixture: makeFunctionExtractionFixture,
		execute: executeExtractFunction,
		tool: extractFunctionTool,
		conflictingName: "calculate",
		plan: planExtractFunction,
		files: EXTRACTION_FILES,
		source: EXTRACTION_SOURCE,
		result: 14,
		appliedMarker: "function calculateTotal(",
		contextSelection: "const output = input.value + 1;",
		contextSource:
			'import type { Value } from "external";\nexport function run(input: Value) { const output = input.value + 1; return output; }',
	},
	{
		command: "extract-type",
		makeFixture: makeTypeExtractionFixture,
		execute: executeExtractType,
		tool: extractTypeTool,
		conflictingName: "Entity",
		plan: planExtractType,
		files: TYPE_EXTRACTION_FILES,
		source: TYPE_EXTRACTION_SOURCE,
		result: "a",
		appliedMarker: "type UserState =",
		contextSelection: "{ input: Value }",
		contextSource:
			'import type { Value } from "external";\nexport let output: { input: Value };',
	},
] as const;

import {
	extractConstantTool,
	extractFunctionTool,
	extractTypeTool,
} from "../mcp-tools/mutating.ts";
