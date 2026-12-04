import { expect, test } from "bun:test";
import { makeProject } from "../commands/__test-helpers.ts";
import { loadProject } from "./project.ts";
import {
	createTypeAwareLanguageService,
	languageServiceErrors,
} from "./source-file.ts";

async function errors(source: string, noCheck = false) {
	const fixture = await makeProject({
		name: "typed-proof",
		files: { "source.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	const scope = createTypeAwareLanguageService(
		fixture.path("source.ts"),
		source,
		{ ...project.compilerOptions, noCheck },
		project.rootDir
	);
	try {
		return languageServiceErrors(scope.service, fixture.path("source.ts"));
	} finally {
		scope.service.dispose();
	}
}

test("[BDD:SIG-006,EFUN-008] typed mutation proof cannot inherit disabled semantic checking", async () => {
	expect(
		(await errors("export const value: boolean = 4;", true)).length
	).toBeGreaterThan(0);
});

for (const directive of ["ts-ignore", "ts-expect-error", "ts-nocheck"]) {
	test(`[BDD:SIG-006,EFUN-008] ${directive} cannot conceal errors from typed mutation proof`, async () => {
		expect(
			(await errors(`// @${directive}\nexport const value: boolean = 4;`))
				.length
		).toBeGreaterThan(0);
	});
}

test("[BDD:SIG-006,EFUN-008] directive-looking strings remain ordinary source text", async () => {
	expect(await errors('export const text = "// @ts-ignore";')).toEqual([]);
});
