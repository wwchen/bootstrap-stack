#!/usr/bin/env node
// Fails when prose is hard-wrapped: each paragraph or list item in a comment or a Markdown file is one line, and the editor wraps it. `--fix` joins the lines in place.
//
//   node scripts/check-wraps.mjs [--fix]
//
// Prose is a block of full-line comments (`//` in JS, TS and JSON; `#` in YAML, shell, env and ignore files; ` * ` lines inside `/* */`) or a Markdown paragraph. These keep their own line: blank lines, lines indented past the prose (code examples), fenced code, tables, headings, rules, HTML, quotes, JSDoc tags, `BEGIN:`/`END:` block markers and list items, whose continuation lines at the item's text indent join the item.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MARKER = /^(BEGIN|END):\S+$/;
const LIST = /^([-*+]|\d+[.)])\s+/;
const STANDALONE = /^((BEGIN|END):\S+|\||#{1,6}\s|---|===|```|~~~|<!--|@[a-zA-Z]+(\s|$)|\{|\[!)/;
// Written by release-please.
const GENERATED = new Set(["CHANGELOG.md"]);

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const leadingSpaces = (text) => text.length - text.replace(/^ +/, "").length;
const isFence = (stripped) => stripped.startsWith("```") || stripped.startsWith("~~~");

function kind(path) {
  const name = path
    .split("/")
    .at(-1)
    .replace(/\{%.*?%\}/g, "")
    .replace(/\.jinja$/, "");
  if (/\.(ts|tsx|js|mjs|cjs|jsx|json|jsonc)$/.test(name)) return "js";
  if (/\.css$/.test(name)) return "css";
  if (
    /\.(ya?ml|sh|toml)$/.test(name) ||
    [".gitignore", ".npmrc", ".vercelignore"].includes(name) ||
    name.endsWith(".example")
  )
    return "hash";
  if (/\.md$/.test(name)) return "md";
  return null;
}

// The texts of one comment block, prefix removed, with each paragraph and list item joined onto one line.
function joinProse(contents) {
  const out = [];
  let fence = false;
  let canJoin = false;
  let itemIndent = null;
  for (const text of contents) {
    const stripped = text.trim();
    if (isFence(stripped)) fence = !fence;
    if (fence || isFence(stripped) || !stripped) {
      out.push(text);
      canJoin = false;
      itemIndent = null;
      continue;
    }
    const indent = leadingSpaces(text);
    const item = LIST.exec(text.slice(indent));
    if (item) {
      out.push(text);
      canJoin = true;
      itemIndent = indent + item[0].length;
    } else if (itemIndent !== null && indent === itemIndent && canJoin) {
      out[out.length - 1] = `${out.at(-1).trimEnd()} ${stripped}`;
    } else if (indent > 0 || STANDALONE.test(stripped)) {
      out.push(text);
      canJoin = false;
      itemIndent = null;
    } else if (canJoin && itemIndent === null && !MARKER.test(out.at(-1).trim())) {
      out[out.length - 1] = `${out.at(-1).trimEnd()} ${stripped}`;
    } else {
      out.push(text);
      canJoin = true;
      itemIndent = null;
    }
  }
  return out;
}

// A block's lines as they are unless joining shortened it, so a line is only rewritten when it was wrapped.
function rewrite(original, block, format) {
  const joined = joinProse(block);
  return joined.length === block.length ? original : joined.map(format);
}

function unwrapCode(lines, k) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const lead = line.trimStart();
    if (k === "js" || k === "hash") {
      const mark = k === "js" ? "//" : "#";
      const start = new RegExp(`^(\\s*)${escapeRegExp(mark)}`).exec(line);
      if (start && !lead.startsWith("#!") && !lead.startsWith("///") && !lead.startsWith("//#")) {
        const indent = start[1];
        const continued = new RegExp(`^${escapeRegExp(indent + mark)} ?(.*)$`);
        const from = i;
        const block = [];
        while (i < lines.length && !lines[i].trimStart().startsWith("#!")) {
          const m = continued.exec(lines[i]);
          if (!m) break;
          block.push(m[1]);
          i += 1;
        }
        out.push(
          ...rewrite(lines.slice(from, i), block, (text) =>
            text ? `${indent}${mark} ${text}`.trimEnd() : `${indent}${mark}`,
          ),
        );
        continue;
      }
    }
    if ((k === "js" || k === "css") && /^\s*\/\*/.test(line) && !line.includes("*/")) {
      out.push(line);
      i += 1;
      const from = i;
      const block = [];
      let indent = null;
      while (i < lines.length && !lines[i].includes("*/")) {
        const m = /^(\s*)\* ?(.*)$/.exec(lines[i]);
        if (!m) break;
        indent ??= m[1];
        if (m[1] !== indent) break;
        block.push(m[2]);
        i += 1;
      }
      out.push(
        ...rewrite(lines.slice(from, i), block, (text) =>
          text ? `${indent}* ${text}`.trimEnd() : `${indent}*`,
        ),
      );
      continue;
    }
    out.push(line);
    i += 1;
  }
  return out;
}

function unwrapMarkdown(lines) {
  const out = [];
  let fence = false;
  let front = lines[0] === "---";
  let para = null; // index in `out` of the line the next prose line may join
  let itemIndent = null;
  lines.forEach((line, idx) => {
    if (front) {
      out.push(line);
      if (idx > 0 && line === "---") front = false;
      return;
    }
    const stripped = line.trim();
    if (isFence(stripped)) fence = !fence;
    if (
      fence ||
      isFence(stripped) ||
      !stripped ||
      STANDALONE.test(stripped) ||
      /^[<>]/.test(stripped)
    ) {
      out.push(line);
      para = null;
      itemIndent = null;
      return;
    }
    const indent = leadingSpaces(line);
    const item = LIST.exec(line.slice(indent));
    if (item) {
      out.push(line);
      para = out.length - 1;
      itemIndent = indent + item[0].length;
    } else if (para !== null && (itemIndent === null ? indent === 0 : indent === itemIndent)) {
      out[para] = `${out[para].trimEnd()} ${stripped}`;
    } else if (indent >= 4 && itemIndent === null) {
      out.push(line);
      para = null;
    } else {
      out.push(line);
      para = out.length - 1;
      itemIndent = null;
    }
  });
  return out;
}

const fix = process.argv.includes("--fix");
const repo = fileURLToPath(new URL("..", import.meta.url));
const files = execFileSync("git", ["ls-files", "-z"], { cwd: repo, encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const wrapped = [];
for (const file of files) {
  const k = kind(file);
  if (!k || GENERATED.has(file)) continue;
  const path = join(repo, file);
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n");
  const result = k === "md" ? unwrapMarkdown(lines) : unwrapCode(lines, k);
  if (result.join("\n") === text) continue;
  const line = lines.findIndex((l, i) => l !== result[i]) + 1;
  wrapped.push(`${file}:${line}`);
  if (fix) writeFileSync(path, result.join("\n"));
}
if (wrapped.length === 0) {
  console.log("check-wraps: no hard-wrapped prose.");
} else if (fix) {
  console.log(`check-wraps: unwrapped ${wrapped.length} file(s):\n  ${wrapped.join("\n  ")}`);
} else {
  console.error(
    `check-wraps: hard-wrapped prose (one line per paragraph or list item; \`node scripts/check-wraps.mjs --fix\` joins them):\n  ${wrapped.join("\n  ")}`,
  );
  process.exit(1);
}
