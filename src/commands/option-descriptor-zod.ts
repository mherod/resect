import { z } from "zod";
import {
	descriptorText,
	type McpPresentation,
	type OptionDescriptor,
	type PositionalDescriptor,
} from "./command-descriptor.ts";

type InputDescriptor = OptionDescriptor | PositionalDescriptor;

type ScalarSchema<Descriptor extends InputDescriptor> = Descriptor extends {
	type: "boolean";
}
	? z.ZodBoolean
	: Descriptor extends { type: "number" }
		? z.ZodNumber
		: Descriptor extends {
					type: "enum";
					domain: readonly (infer Member extends string)[];
				}
			? z.ZodEnum<{ [Value in Member]: Value }>
			: z.ZodString;

type ValueSchema<Descriptor extends InputDescriptor> = Descriptor extends {
	mcp: { cardinality: "scalar-or-array" };
}
	? z.ZodUnion<[ScalarSchema<Descriptor>, z.ZodArray<ScalarSchema<Descriptor>>]>
	: Descriptor extends { mcp: { cardinality: "scalar" } }
		? ScalarSchema<Descriptor>
		: Descriptor extends { mcp: { cardinality: "array" } } | { multiple: true }
			? z.ZodArray<ScalarSchema<Descriptor>>
			: ScalarSchema<Descriptor>;

type InputSchema<Descriptor extends InputDescriptor> = Descriptor extends {
	mcp: { required: true };
}
	? ValueSchema<Descriptor>
	: z.ZodOptional<ValueSchema<Descriptor>>;

export type DescriptorZodShape<Descriptors extends readonly InputDescriptor[]> =
	{
		[Descriptor in Descriptors[number] as Descriptor extends {
			mcp: McpPresentation;
		}
			? Descriptor["key"]
			: never]: InputSchema<Descriptor>;
	};

function scalarSchema(descriptor: InputDescriptor): z.ZodType {
	switch (descriptor.type) {
		case "boolean":
			return z.boolean();
		case "string":
			return z.string();
		case "number": {
			let schema = z.number();
			if (descriptor.mcp?.applyNumericConstraints) {
				if (descriptor.integer) {
					schema = schema.int();
				}
				if (descriptor.min !== undefined) {
					schema = schema.min(descriptor.min);
				}
				if (descriptor.max !== undefined) {
					schema = schema.max(descriptor.max);
				}
			}
			return schema;
		}
		case "enum":
			return z.enum(descriptor.domain);
		default:
			throw new Error("Unsupported MCP input descriptor");
	}
}

/**
 * MCP-only generator: production consumers must be registration modules.
 * Numeric bounds require an explicit MCP opt-in; defaults remain handler policy.
 */
export function toZodShape<
	const Descriptors extends readonly InputDescriptor[],
>(descriptors: Descriptors): DescriptorZodShape<Descriptors> {
	const shape = new Map<string, z.ZodType>();
	for (const descriptor of descriptors) {
		if (!descriptor.mcp) {
			continue;
		}
		if (shape.has(descriptor.key)) {
			throw new Error(`Duplicate MCP input key: ${descriptor.key}`);
		}
		let schema = scalarSchema(descriptor);
		const cardinality = descriptor.mcp.cardinality;
		if (cardinality === "scalar-or-array") {
			schema = z.union([schema, z.array(schema)]);
		} else if (
			cardinality === "array" ||
			(cardinality === undefined &&
				"multiple" in descriptor &&
				descriptor.multiple)
		) {
			schema = z.array(schema);
		}
		if (!descriptor.mcp.required) {
			schema = schema.optional();
		}
		const defaultValue =
			"default" in descriptor ? descriptor.default : undefined;
		shape.set(
			descriptor.key,
			schema.describe(descriptorText(descriptor.mcp.description, defaultValue))
		);
	}
	return Object.fromEntries(shape) as DescriptorZodShape<Descriptors>;
}
