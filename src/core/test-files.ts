import path from "node:path";

const TEST_FILE_PATTERN = /\.(?:test|spec)\.(?:[cm]?[tj]sx?|vue)$/;

export function isTestFile(filePath: string): boolean {
	return TEST_FILE_PATTERN.test(path.basename(filePath));
}

function isTestModule(filePath: string): boolean {
	const normalized = filePath.replaceAll("\\", "/");
	return isTestFile(normalized) || normalized.split("/").includes("__tests__");
}

/** Moving tests into or out of test paths must not add public barrel exports. */
export function shouldPublishMovedModule(
	sourcePath: string,
	targetPath: string
): boolean {
	return !(isTestModule(sourcePath) || isTestModule(targetPath));
}
