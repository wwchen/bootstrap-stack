import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CliError } from "./context.ts";

type Style = { begin: string; end: string };
const MARKDOWN: Style = { begin: "<!-- BEGIN:stack -->", end: "<!-- END:stack -->" };
const HASH: Style = { begin: "# BEGIN:stack", end: "# END:stack" };

/** Each target file, the block file it takes its contents from, and its marker style. */
const TARGETS: { file: string; block: string; style: Style }[] = [
  { file: "AGENTS.md", block: "AGENTS.md", style: MARKDOWN },
  { file: "CLAUDE.md", block: "CLAUDE.md", style: MARKDOWN },
  { file: ".gitignore", block: "gitignore", style: HASH },
  { file: ".env.example", block: "env.example", style: HASH },
];

/** `blocks/` sits beside `src/` and `dist/`, so one relative path serves both and an installed package. */
const BLOCKS_DIR = fileURLToPath(new URL("../../blocks/", import.meta.url));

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

/**
 * Replaces the text between the markers, or appends a marked block when there are none. Anything
 * ambiguous (a marker without its partner, reversed or repeated markers) throws: guessing which
 * text the stack owns could delete the app's own.
 */
function apply(file: string, source: string, body: string[], style: Style): string {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const block = body.map((line) => line + eol).join("");
  const lines = linesOf(source);
  const near = lines.find(
    (l) =>
      (l.text.trim() === style.begin && l.text !== style.begin) ||
      (l.text.trim() === style.end && l.text !== style.end),
  );
  if (near) {
    throw new CliError(
      `${file}: marker "${near.text.trim()}" has leading or trailing whitespace. Fix the markers by hand; nothing was changed.`,
    );
  }
  const begins = lines.filter((l) => l.text === style.begin);
  const ends = lines.filter((l) => l.text === style.end);

  if (begins.length === 0 && ends.length === 0) {
    const lead = source === "" ? "" : source.endsWith("\n") ? eol : eol + eol;
    return `${source}${lead}${style.begin}${eol}${block}${style.end}${eol}`;
  }
  const [begin] = begins;
  const [end] = ends;
  if (begins.length !== 1 || ends.length !== 1 || !begin || !end) {
    throw new CliError(
      `${file}: expected exactly one "${style.begin}" and one "${style.end}", found ${begins.length} and ${ends.length}. Fix the markers by hand; nothing was changed.`,
    );
  }
  if (end.start < begin.start) {
    throw new CliError(
      `${file}: "${style.end}" comes before "${style.begin}". Fix the markers by hand; nothing was changed.`,
    );
  }
  return source.slice(0, begin.end) + block + source.slice(end.start);
}

/** The block's inner lines, without trailing blank lines. */
function readBody(name: string): string[] {
  return readFileSync(join(BLOCKS_DIR, name), "utf8").replace(/\s+$/, "").split(/\r?\n/);
}

/**
 * Brings the stack-owned blocks in AGENTS.md, CLAUDE.md, .gitignore and .env.example up to date and
 * returns the files that were (or, with `check`, would be) changed. Every file is checked before
 * any is written, so a malformed one leaves all of them untouched.
 */
export async function syncBlocks(
  cwd: string,
  opts: { check?: boolean } = {},
): Promise<{ changed: string[] }> {
  const writes: { path: string; file: string; text: string }[] = [];
  for (const { file, block, style } of TARGETS) {
    const path = join(cwd, file);
    const before = existsSync(path) ? readFileSync(path, "utf8") : "";
    const after = apply(file, before, readBody(block), style);
    if (after !== before) writes.push({ path, file, text: after });
  }
  if (!opts.check) for (const w of writes) writeFileSync(w.path, w.text);
  return { changed: writes.map((w) => w.file) };
}

/** `stack sync-blocks [--check]`: exits 1 when `--check` finds a stale file. */
export async function syncBlocksCommand(
  cli: { cwd: string; log(m: string): void; error(m: string): void },
  args: string[],
): Promise<number> {
  const unknown = args.filter((a) => a !== "--check");
  if (unknown.length > 0) throw new CliError(`sync-blocks: unknown argument ${unknown[0]}`);
  const check = args.includes("--check");
  const { changed } = await syncBlocks(cli.cwd, { check });
  if (check && changed.length > 0) {
    cli.error(`stale stack blocks: ${changed.join(", ")}. Run \`stack sync-blocks\`.`);
    return 1;
  }
  for (const file of changed) cli.log(`updated ${file}`);
  if (changed.length === 0) cli.log("stack blocks are up to date");
  return 0;
}
