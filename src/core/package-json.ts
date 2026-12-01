import { getRuntime } from "../runtime/index.ts";

/**
 * Read and parse a package.json file via the runtime fs.
 *
 * Returns the parsed object typed as `T` (defaults to a generic record),
 * or `null` when the file is missing or contains invalid JSON. Callers that
 * know the shape pass it explicitly, e.g.
 * `readPackageJson<PackageJsonEntrypoints>(path)`.
 */
export async function readPackageJson<T = Record<string, unknown>>(
	filePath: string
): Promise<T | null> {
	return (await readPackageJsonWithSize<T>(filePath))?.value ?? null;
}

/** Capture the manifest's source length for caches that retain the raw object. */
export async function readPackageJsonWithSize<T = Record<string, unknown>>(
	filePath: string
): Promise<{ value: T; charCount: number } | null> {
	try {
		const content = await getRuntime().fs.readFile(filePath);
		return { value: JSON.parse(content) as T, charCount: content.length };
	} catch {
		return null;
	}
}
