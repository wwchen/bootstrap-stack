#!/usr/bin/env node
// Writes the stack's pinned versions into the template and the example: every package that `packages/stack/package.json` names as a dependency or peer is pinned at the stack's version wherever `template/package.json.jinja` or `examples/basic/package.json` also names it. The stack's package.json is the one place a version is edited; `toolchain.test.ts` fails when the files disagree.
//
//   pnpm sync-pins    (this script, then `pnpm install` for the lockfile)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const stack = JSON.parse(readFileSync(join(repo, "packages", "stack", "package.json"), "utf8"));
const pins = Object.fromEntries(
  Object.entries({ ...stack.dependencies, ...stack.peerDependencies }).filter(
    // Workspace packages are published at the stack's version, not pinned by name.
    ([name]) => !name.startsWith("@wwchen/"),
  ),
);

const escapeRegExp = (name) => name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

let changed = 0;
for (const file of ["template/package.json.jinja", "examples/basic/package.json"]) {
  const path = join(repo, file);
  let text = readFileSync(path, "utf8");
  // Text, not JSON: the template is Jinja, and both files keep their formatting. Only the dependency blocks: a script can share a package's name (`"storybook": "storybook dev"`).
  text = text.replace(
    /("(?:dependencies|devDependencies)": \{)([^}]*)(\})/g,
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
