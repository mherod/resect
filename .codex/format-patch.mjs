// Format only when the patch explains every byte of the file.
// A worktree-only Git status alone cannot rule out other unstaged edits.
import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import {
	accessSync,
	closeSync,
	constants,
	copyFileSync,
	fstatSync,
	ftruncateSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cwd = process.cwd();
const bin = join(root, "node_modules/.bin/biome");
const include = /^(?:src|scripts)\/.+\.ts$/u;
const plainName = /^\w[\w. -]*$/u;
const excluded =
	/^(?:node_modules|dist|build|out|coverage|vendor|generated|__generated__|fixtures|__fixtures__|__snapshots__)$/u;
const generated = /\.(?:d|generated|gen|min)\.tsx?$/u;
const success =
	/^(?:Exit code: 0\nWall time: [\d.]+ seconds\nOutput:\n)?Success\. Updated the following files:\n/u;
const applied = /^(?<action>[AM]) (?<file>.+)$/gmu;
const boundary = /\n(?=\*\*\* (?:Add|Update|Delete) File: )/u;
const header = /^\*\*\* (?<kind>Add|Update) File: (?<path>.+)$/u;
const move = "*** Move to: ";
const hunk = /^@@(?: .*)?$/u;
const limit = 1024 * 1024;

function eligible(name) {
	if (name.split("/").includes("..")) {
		return;
	}
	const abs = resolve(cwd, name);
	const file = relative(root, abs);
	if (
		include.test(file) &&
		!generated.test(file) &&
		file
			.split("/")
			.every((part) => plainName.test(part) && !excluded.test(part))
	) {
		return file;
	}
}

function regular(path) {
	const stat = lstatSync(path, { throwIfNoEntry: false });
	return (
		stat?.isFile() &&
		stat.nlink === 1 &&
		stat.size <= limit &&
		realpathSync(path) === path
	);
}

function parseChange(block, listed) {
	const [first, ...lines] = block.split("\n");
	const fields = header.exec(first)?.groups;
	if (!fields) {
		return;
	}
	const add = fields.kind === "Add";
	const source = eligible(fields.path);
	const moved = !add && lines[0]?.startsWith(move);
	const file = moved ? eligible(lines.shift().slice(move.length)) : source;
	if (
		!(source && file) ||
		(moved && source === file) ||
		listed.get(file) !== (add ? "A" : "M") ||
		!regular(join(root, file))
	) {
		return;
	}
	return { file, source, add, lines };
}

function targets(event) {
	const patch = event?.tool_input?.command;
	const response = event?.tool_response;
	if (
		event?.hook_event_name !== "PostToolUse" ||
		event.tool_name !== "apply_patch" ||
		typeof patch !== "string" ||
		typeof response !== "string" ||
		event.tool_input.file_path ||
		typeof event.cwd !== "string" ||
		!isAbsolute(event.cwd) ||
		realpathSync(event.cwd) !== cwd ||
		(cwd !== root && !cwd.startsWith(`${root}/`))
	) {
		return [];
	}
	const body = patch.replaceAll("\r\n", "\n").trim();
	const result = response.replaceAll("\r\n", "\n");
	const start = "*** Begin Patch\n";
	const end = "\n*** End Patch";
	if (!(body.startsWith(start) && body.endsWith(end) && success.test(result))) {
		return [];
	}
	const listed = new Map();
	for (const { groups } of result.matchAll(applied)) {
		const file = eligible(groups.file);
		if (file && listed.has(file)) {
			return [];
		}
		if (file) {
			listed.set(file, groups.action);
		}
	}
	const changes = body
		.slice(start.length, -end.length)
		.split(boundary)
		.map((block) => parseChange(block, listed))
		.filter(Boolean);
	if (new Set(changes.map((change) => change.file)).size !== changes.length) {
		return [];
	}
	return changes;
}

function git(args) {
	const result = spawnSync(
		"git",
		[
			"--no-optional-locks",
			"--no-lazy-fetch",
			"--literal-pathspecs",
			"-c",
			"core.fsmonitor=false",
			...args,
		],
		{ cwd: root, timeout: 2500, maxBuffer: limit }
	);
	if (result.status === 0) {
		return result.stdout;
	}
}

function unstaged(changes) {
	const paths = changes.flatMap(({ source, file }) =>
		source === file ? [file] : [source, file]
	);
	const status = git([
		"status",
		"--porcelain=v1",
		"-z",
		"--untracked-files=all",
		"--no-renames",
		"--",
		...paths,
	]);
	if (!status) {
		throw new Error("Git status unavailable");
	}
	const entries = new Set(status.toString().split("\0"));
	return changes.filter(({ source, file, add }) => {
		if (source !== file) {
			return entries.has(` D ${source}`) && entries.has(`?? ${file}`);
		}
		return entries.has(`${add ? "??" : " M"} ${file}`);
	});
}

// Replay only unambiguous, exact, ordered line matches against the index.
// Fuzzy matches, unsupported hunks and untracked updates have no safe baseline.
function hunks(lines) {
	const chunks = [];
	for (const line of lines) {
		if (hunk.test(line)) {
			chunks.push([]);
			continue;
		}
		if (line && !" +-".includes(line[0])) {
			return [];
		}
		if (!chunks.length) {
			chunks.push([]);
		}
		chunks.at(-1).push(line);
	}
	return chunks;
}

function replay(base, lines) {
	const eof = lines.at(-1) === "*** End of File";
	const chunks = hunks(eof ? lines.slice(0, -1) : lines);
	if (!chunks.length || chunks.length > 128) {
		return;
	}
	const search = `\n${base}`;
	let cursor = 0;
	let expected = "";
	for (const chunk of chunks) {
		const before = chunk
			.filter((line) => !line.startsWith("+"))
			.map((line) => `${line.slice(1)}\n`)
			.join("");
		const after = chunk
			.filter((line) => !line.startsWith("-"))
			.map((line) => `${line.slice(1)}\n`)
			.join("");
		if (!before || before === after) {
			return;
		}
		const needle = `\n${before}`;
		const at = search.indexOf(needle);
		if (at < cursor || at !== search.lastIndexOf(needle)) {
			return;
		}
		expected += base.slice(cursor, at) + after;
		cursor = at + before.length;
	}
	if (eof && cursor !== base.length) {
		return;
	}
	return expected + base.slice(cursor);
}

function snapshot(change) {
	const { file, source, add, lines } = change;
	let expected;
	if (add) {
		if (!(lines.length && lines.every((line) => line.startsWith("+")))) {
			return;
		}
		expected = lines.map((line) => `${line.slice(1)}\n`).join("");
	} else {
		const blob = git(["cat-file", "blob", `:${source}`]);
		if (!(blob && isUtf8(blob)) || blob.includes(0) || blob.includes(13)) {
			return;
		}
		expected = replay(blob.toString(), lines);
	}
	if (expected === undefined || expected.includes("\0")) {
		return;
	}
	const original = readFileSync(join(root, file));
	if (original.equals(Buffer.from(expected))) {
		return { ...change, original };
	}
}

// The formatter sees private copies, so a late edit or failed run can be discarded.
function prepare(dir, safe) {
	for (const file of [
		"package.json",
		".gitignore",
		"biome.json",
		".editorconfig",
	]) {
		const path = join(root, file);
		if (!regular(path)) {
			throw new Error("Missing formatter settings");
		}
		mkdirSync(dirname(join(dir, file)), { recursive: true });
		copyFileSync(path, join(dir, file));
	}
	for (const file of ["node_modules"]) {
		symlinkSync(join(root, file), join(dir, file), "dir");
	}
	for (const { file, original } of safe) {
		const path = join(dir, file);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, original, { flag: "wx" });
	}
}

function save(dir, { file, original }) {
	const path = join(root, file);
	const output = join(dir, file);
	if (!(regular(path) && regular(output))) {
		return false;
	}
	const formatted = readFileSync(output);
	if (
		!formatted.length ||
		formatted.equals(original) ||
		!isUtf8(formatted) ||
		formatted.includes(0)
	) {
		return false;
	}
	// Re-read through the same descriptor we will write, without truncating on open.
	// biome-ignore lint/suspicious/noBitwiseOperators: open requires a combined flag mask.
	const fd = openSync(path, constants.O_RDWR | constants.O_NOFOLLOW);
	try {
		const stat = fstatSync(fd);
		if (
			!stat.isFile() ||
			stat.nlink !== 1 ||
			stat.size !== original.length ||
			!readFileSync(fd).equals(original)
		) {
			return false;
		}
		let offset = 0;
		while (offset < formatted.length) {
			const written = writeSync(
				fd,
				formatted,
				offset,
				formatted.length - offset,
				offset
			);
			if (!written) {
				throw new Error("Short write");
			}
			offset += written;
		}
		if (formatted.length < original.length) {
			ftruncateSync(fd, formatted.length);
		}
		return true;
	} finally {
		closeSync(fd);
	}
}

function notice(systemMessage) {
	console.log(JSON.stringify({ systemMessage }));
}

function format(dir, safe) {
	prepare(dir, safe);
	const files = safe.map(({ file }) => file);
	const args = [
		"format",
		"--write",
		"--format-with-errors=false",
		"--no-errors-on-unmatched",
		...files.map((file) => `./${file}`),
	];

	const run = spawnSync(bin, args, {
		cwd: dir,
		env: { ...process.env, TMPDIR: dir },
		timeout: 9000,
		maxBuffer: limit,
	});
	if (run.status !== 0) {
		return notice(
			`Biome failed. No fixes copied back for ${files.join(", ")}.`
		);
	}
	const changed = unstaged(safe)
		.filter((change) => save(dir, change))
		.map((change) => change.file);
	if (changed.length) {
		console.log(
			JSON.stringify({
				hookSpecificOutput: {
					hookEventName: "PostToolUse",
					additionalContext: `Biome updated ${changed.join(", ")}. Re-read before editing further.`,
				},
			})
		);
	}
}

function main(input) {
	let event;
	try {
		event = JSON.parse(input);
	} catch {
		return;
	}
	const changes = targets(event);
	if (!changes.length) {
		return;
	}
	if (changes.length > 16) {
		return notice("Biome skipped a patch with more than 16 eligible files.");
	}
	const safe = unstaged(changes).map(snapshot).filter(Boolean);
	if (!safe.length) {
		return;
	}
	accessSync(bin, constants.X_OK);
	const dir = mkdtempSync(join(tmpdir(), "codex-biome-"));
	try {
		format(realpathSync(dir), safe);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

try {
	main(readFileSync(0, "utf8"));
} catch {
	notice("Biome skipped or interrupted. Check the local tools and file paths.");
}
