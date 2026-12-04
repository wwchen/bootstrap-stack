#!/usr/bin/env node
// Writes the suite's pinned versions into the template: every package a `packages/*/package.json` names as a dependency or peer is pinned at that version wherever `template/package.json.jinja` also names it. Each package's package.json is the one place its versions are edited, and two packages that name one package pin it alike (this script refuses otherwise); `toolchain.test.ts` fails when the files disagree.
//
//   pnpm sync-pins    (this script, then `pnpm install` and `pnpm example`, so the lockfile matches the rendered examples)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const pins = {};
const conflicts = [];
for (const dir of readdirSync(join(repo, "packages")).sort()) {
  const pkg = JSON.parse(readFileSync(join(repo, "packages", dir, "package.json"), "utf8"));
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies })) {
    // Workspace packages are published at the suite's version, not pinned by name.
    if (name.startsWith("@wwchen/")) continue;
    if (name in pins && pins[name] !== version) {
      conflicts.push(`${name}: packages/${dir} pins ${version}, another package ${pins[name]}`);
    }
    pins[name] ??= version;
  }
}
if (conflicts.length > 0) {
  console.error(`sync-pins: the packages disagree:\n${conflicts.join("\n")}`);
  process.exit(1);
}

const escapeRegExp = (name) => name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

let changed = 0;
for (const file of ["template/package.json.jinja"]) {
  const path = join(repo, file);
  let text = readFileSync(path, "utf8");
  // Text, not JSON: the template is Jinja, and keeps its formatting. Only the dependency blocks, each to its closing brace at the top level's indent (a Jinja tag inside holds braces too): a script can share a package's name (`"storybook": "storybook dev"`).
  text = text.replace(
    /("(?:dependencies|devDependencies)": \{)([\s\S]*?)(\n {2}\})/g,
    (_, open, body, close) => {
      for (const [name, version] of Object.entries(pins)) {
        body = body.replace(
          new RegExp(`("${escapeRegExp(name)}": ")([^"]*)(")`),
          (whole, a, old, b) => {
            if (old === version) return whole;
            console.log(`sync-pins: ${file}: ${name} ${old} -> ${version}`);
            changed += 1;
            return `${a}${version}${b}`;
          },
        );
      }
      return `${open}${body}${close}`;
    },
  );
  writeFileSync(path, text);
}
console.log(changed ? `sync-pins: ${changed} pin(s) updated.` : "sync-pins: already in sync.");
