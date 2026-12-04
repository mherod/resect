import { expect, test } from "bun:test";
import { identifierAt } from "./lexical-identifiers.ts";
import { createSourceFileFromText } from "./source-file.ts";

test("private member selection stays opt-in for lexical identifier callers", () => {
	const text =
		"// 😀 UTF-16 offsets\nclass Box { #value = 1; read() { return this.#value; } }";
	const source = createSourceFileFromText("source.ts", text);
	for (const position of [text.indexOf("#value"), text.lastIndexOf("#value")]) {
		expect(identifierAt(source, position)).toBeUndefined();
		expect(identifierAt(source, position + 1)).toBeUndefined();
		expect(identifierAt(source, position, true)?.getText(source)).toBe(
			"#value"
		);
		expect(identifierAt(source, position + 5, true)?.getText(source)).toBe(
			"#value"
		);
		expect(identifierAt(source, position + 6, true)).toBeUndefined();
	}
	const ordinary = text.indexOf("read");
	expect(identifierAt(source, ordinary)?.text).toBe("read");
	expect(identifierAt(source, ordinary, true)).toBe(
		identifierAt(source, ordinary)
	);
});
