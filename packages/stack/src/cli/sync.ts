import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BLOCK_FILES,
  type BlockFile,
  BUILTIN_PACKAGE,
  type Command,
  MARKED_FILES,
  type MarkedFile,
  type StackPackage,
  VERCEL_IGNORE,
} from "../stack/contracts.ts";
import { CliError } from "./context.ts";
import { generatedModules } from "./generate.ts";
import {
  applyFiles,
  changedPaths,
  type Output,
  ownedOutputs,
  ownerOf,
  planFiles,
} from "./owned.ts";

export { type Output, ownedOutputs, ownerOf };

type Style = { begin(name: string): string; end(name: string): string; marker: RegExp };

const MARKDOWN: Style = {
  begin: (name) => `<!-- BEGIN:${name} -->`,
  end: (name) => `<!-- END:${name} -->`,
  marker: /^<!-- (BEGIN|END):(\S+) -->$/,
};
const HASH: Style = {
  begin: (name) => `# BEGIN:${name}`,
  end: (name) => `# END:${name}`,
  marker: /^# (BEGIN|END):(\S+)$/,
};

/** Each managed file's marker style. */
const STYLES: Record<MarkedFile, Style> = {
  [BLOCK_FILES.agents]: MARKDOWN,
  [BLOCK_FILES.claude]: MARKDOWN,
  [BLOCK_FILES.gitignore]: HASH,
  [BLOCK_FILES.envExample]: HASH,
  [VERCEL_IGNORE]: HASH,
};

/** The files `sync` manages, in the order it reports them, and each one's marker style. */
const TARGETS = MARKED_FILES.map((file) => ({ file, style: STYLES[file] }));

/**
 * Whether a marker name is a package's: the built-in one, or a scoped npm name. Every package that writes blocks has one of these names, so a block left by a package the app no longer composes is still recognised, while another tool's marked block (Next's `nextjs-agent-rules`) is never the stack's to touch.
 */
const isPackageName = (name: string) =>
  name === BUILTIN_PACKAGE || /^@[^/\s]+\/[^/\s]+$/.test(name);

type Line = { start: number; end: number; text: string };

/** The lines of `source` with their offsets; `end` includes the line break, `text` does not. */
function linesOf(source: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start < source.length) {
    const nl = source.indexOf("\n", start);
    const end = nl === -1 ? source.length : nl + 1;
    lines.push({ start, end, text: source.slice(start, nl === -1 ? end : nl).replace(/\r$/, "") });
    start = end;
  }
  return lines;
}

/** A package's marked block in a file: the line indexes of its markers. */
type Found = { name: string; begin: number; end: number };

/**
 * Every package block in the file, in file order. Anything ambiguous (a marker with stray whitespace, a marker without its partner, reversed, repeated or overlapping blocks) throws: guessing which text a package owns could delete the app's own.
 */
function findBlocks(file: string, lines: Line[], style: Style): Found[] {
  const fix = "Fix the markers by hand; nothing was changed.";
  const marks: { kind: string; name: string; index: number }[] = [];
  lines.forEach((line, index) => {
    const exact = style.marker.exec(line.text);
    const match = exact ?? style.marker.exec(line.text.trim());
    if (!match?.[1] || !match[2] || !isPackageName(match[2])) return;
    if (!exact) {
      throw new CliError(
        `${file}: marker "${line.text.trim()}" has leading or trailing whitespace. ${fix}`,
      );
    }
    marks.push({ kind: match[1], name: match[2], index });
  });

  const blocks: Found[] = [];
  for (const name of new Set(marks.map((m) => m.name))) {
    const begins = marks.filter((m) => m.name === name && m.kind === "BEGIN");
    const ends = marks.filter((m) => m.name === name && m.kind === "END");
    const [begin] = begins;
    const [end] = ends;
    if (begins.length !== 1 || ends.length !== 1 || !begin || !end) {
      throw new CliError(
        `${file}: expected exactly one "${style.begin(name)}" and one "${style.end(name)}", found ${begins.length} and ${ends.length}. ${fix}`,
      );
    }
    if (end.index < begin.index) {
      throw new CliError(
        `${file}: "${style.end(name)}" comes before "${style.begin(name)}". ${fix}`,
      );
    }
    blocks.push({ name, begin: begin.index, end: end.index });
  }
  blocks.sort((a, b) => a.begin - b.begin);
  blocks.forEach((block, i) => {
    const previous = blocks[i - 1];
    if (previous && block.begin < previous.end) {
      throw new CliError(
        `${file}: the blocks of ${previous.name} and ${block.name} overlap. ${fix}`,
      );
    }
  });
  return blocks;
}

/** A package's block for a file: the package's name and the block's lines. */
type Wanted = { name: string; body: string[] };

/**
 * Brings `source`'s package blocks in line with `wanted` (in config order): a present block's text is replaced, a block for a package not in `wanted` is removed with the blank line before it, and a missing one is appended after the last block (or at the end of the file), so text outside every block is kept byte for byte. `removed` names the packages whose blocks went, in file order.
 */
function apply(
  file: string,
  source: string,
  wanted: Wanted[],
  style: Style,
): { text: string; removed: string[] } {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = linesOf(source);
  const found = findBlocks(file, lines, style);
  const bodies = new Map(wanted.map(({ name, body }) => [name, body]));
  const marked = (name: string, body: string[]) =>
    [style.begin(name), ...body, style.end(name)].map((line) => line + eol).join("");

  // Each edit replaces `source.slice(start, end)` with `text`; none overlap.
  const edits: { start: number; end: number; text: string }[] = [];
  let last: Line | undefined;
  const removed: string[] = [];
  for (const block of found) {
    const begin = lines[block.begin] as Line;
    const end = lines[block.end] as Line;
    const body = bodies.get(block.name);
    if (body) {
      edits.push({ start: begin.end, end: end.start, text: body.map((l) => l + eol).join("") });
      last = end;
    } else {
      const before = lines[block.begin - 1];
      const blank = before !== undefined && before.text === "";
      edits.push({ start: blank ? before.start : begin.start, end: end.end, text: "" });
      removed.push(block.name);
    }
  }

  const present = new Set(found.map((b) => b.name));
  const added = wanted
    .filter(({ name }) => !present.has(name))
    .map(({ name, body }) => marked(name, body))
    .join(eol);
  if (added && last) {
    const lead = source.slice(last.start, last.end).endsWith("\n") ? "" : eol;
    edits.push({ start: last.end, end: last.end, text: `${lead}${eol}${added}` });
  }

  // Forward, with an insertion before a removal that starts where it does.
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    out += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  out += source.slice(cursor);
  if (!added || last) return { text: out, removed };
  const lead = out === "" ? "" : out.endsWith("\n") ? eol : eol + eol;
  return { text: `${out}${lead}${added}`, removed };
}

/** A block's lines, without trailing blank lines. */
function readBody(pkg: string, source: URL): string[] {
  let text: string;
  try {
    text = readFileSync(fileURLToPath(source), "utf8");
  } catch (error) {
    throw new CliError(
      `${pkg}: its block ${source.href} cannot be read (${error instanceof Error ? error.message : String(error)}). Reinstall the package; nothing was changed.`,
    );
  }
  return text.replace(/\s+$/, "").split(/\r?\n/);
}

/**
 * A `.gitignore` line as `.vercelignore` has it: a directory's pattern loses its trailing slash. Vercel's CLI asks about a directory by its bare name, which a pattern with the slash does not match, so it would list the directory, though none of its files, in the upload.
 */
const vercelIgnoreLine = (line: string) =>
  line.startsWith("#") ? line : line.replace(/\/\s*$/, "");

/** Each managed file's blocks, package by package in config order; `.vercelignore`'s are `.gitignore`'s. */
function wantedBlocks(packages: readonly StackPackage[]): Map<MarkedFile, Wanted[]> {
  const files = Object.values(BLOCK_FILES);
  const wanted = new Map<BlockFile, Wanted[]>(files.map((file) => [file, []]));
  for (const pkg of packages) {
    if (!pkg.blocks?.length) continue;
    if (!isPackageName(pkg.name)) {
      throw new CliError(
        `${pkg.name}: a package that writes blocks needs a scoped name (@scope/name), so its block can be found once the app stops composing it. Nothing was changed.`,
      );
    }
    for (const { file, source } of pkg.blocks) {
      const list = wanted.get(file);
      if (!list) {
        throw new CliError(
          `${pkg.name}: sync writes no block into ${file}; a package gives blocks for ${files.join(", ")}. Nothing was changed.`,
        );
      }
      if (list.some((b) => b.name === pkg.name)) {
        throw new CliError(`${pkg.name}: gives two blocks for ${file}. Nothing was changed.`);
      }
      list.push({ name: pkg.name, body: readBody(pkg.name, source) });
    }
  }
  const ignores = wanted.get(BLOCK_FILES.gitignore) ?? [];
  return new Map<MarkedFile, Wanted[]>([
    ...wanted,
    [VERCEL_IGNORE, ignores.map(({ name, body }) => ({ name, body: body.map(vercelIgnoreLine) }))],
  ]);
}

/** What a sync of the marked blocks changes. */
type BlockPlan = {
  writes: { path: string; file: string; text: string }[];
  removed: { file: string; name: string }[];
};

/** Every block file's new text, planned before any is written: a malformed file throws and leaves all untouched. */
function planBlocks(cwd: string, packages: readonly StackPackage[]): BlockPlan {
  const wanted = wantedBlocks(packages);
  const writes: BlockPlan["writes"] = [];
  const removed: BlockPlan["removed"] = [];
  for (const { file, style } of TARGETS) {
    const path = join(cwd, file);
    const before = existsSync(path) ? readFileSync(path, "utf8") : "";
    const after = apply(file, before, wanted.get(file) ?? [], style);
    if (after.text !== before) writes.push({ path, file, text: after.text });
    removed.push(...after.removed.map((name) => ({ file, name })));
  }
  return { writes, removed };
}

/**
 * Brings every composed package's marked blocks in AGENTS.md, CLAUDE.md, .gitignore, .env.example and .vercelignore up to date, removes the blocks of packages the app no longer composes, and returns the files that were (or, with `check`, would be) changed, and each block that was (or would be) removed. Every file is checked before any is written, so a malformed one leaves all of them untouched.
 */
export async function syncBlocks(
  cwd: string,
  packages: readonly StackPackage[],
  opts: { check?: boolean } = {},
): Promise<{ changed: string[]; removed: { file: string; name: string }[] }> {
  const { writes, removed } = planBlocks(cwd, packages);
  if (!opts.check) for (const w of writes) writeFileSync(w.path, w.text);
  return { changed: writes.map((w) => w.file), removed };
}

/**
 * `stack sync [--check]`: writes each composed package's blocks and the whole files packages own, records the files in stack.files.json, and deletes a recorded file whose package is gone. Every write and deletion is planned before any happens, so a refusal leaves everything untouched; `--check` exits 1, naming each stale file, and writes nothing.
 */
export const syncCommand: Command = async (ctx, args) => {
  const unknown = args.filter((a) => a !== "--check");
  if (unknown.length > 0) throw new CliError(`sync: unknown argument ${unknown[0]}`);
  const check = args.includes("--check");
  const blocks = planBlocks(ctx.cwd, ctx.packages);
  const files = planFiles(ctx.cwd, [
    ...ownedOutputs(ctx.packages),
    ...generatedModules(ctx.packages),
  ]);
  const staleBlocks = blocks.writes.map((w) => w.file);
  const staleFiles = changedPaths(files);
  if (check) {
    if (staleBlocks.length > 0) {
      ctx.error(`stale stack blocks: ${staleBlocks.join(", ")}. Run \`stack sync\`.`);
    }
    if (staleFiles.length > 0) {
      ctx.error(`stale stack files: ${staleFiles.join(", ")}. Run \`stack sync\`.`);
    }
    return staleBlocks.length + staleFiles.length > 0 ? 1 : 0;
  }
  applyFiles(ctx.cwd, files);
  for (const w of blocks.writes) writeFileSync(w.path, w.text);
  // Removing a block or a file is something sync deletes, so each is said: a package the app no longer lists in package.json, or one dropped from it by mistake.
  for (const { file, name } of blocks.removed) ctx.log(`removed ${name}'s block from ${file}`);
  for (const file of staleBlocks) ctx.log(`updated ${file}`);
  for (const { path, owner } of files.writes) ctx.log(`wrote ${path} (${owner})`);
  for (const { path, owner } of files.deletes) ctx.log(`deleted ${path} (${owner})`);
  if (staleBlocks.length + staleFiles.length === 0) ctx.log("stack is up to date");
  return 0;
};
