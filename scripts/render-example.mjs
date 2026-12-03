#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
// Renders the template into `examples/basic`, the workspace's app: what `copier copy` produces for a new app, built and tested by this repository's CI. It is never committed; run `pnpm example` to render it, build it and install it.
//
//   node scripts/render-example.mjs [--no-blocks]
//
// Copier comes from `uvx` when uv is installed, else `copier` on PATH (a local `.venv/bin`). The template's tasks are skipped (`pnpm install` cannot resolve `workspace:*` outside this workspace); its one file-changing task, `stack sync-blocks`, is run with this checkout's built CLI, so build the package first. `--no-blocks` skips it, for a job that only reads the rendered workflows.
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const example = join(repo, "examples", "basic");
const stackCli = join(repo, "packages", "stack", "dist", "cli", "index.js");

/** The example's answers to the template's questions. */
const ANSWERS = {
  app_name: "Basic",
  app_slug: "basic",
  cron_route: true,
  google_sign_in: false,
  stack_version: "workspace:*",
};

/** Kept across renders: installed and built output, which a render does not produce. */
const KEPT = new Set(["node_modules", ".next"]);

const blocks = !process.argv.includes("--no-blocks");

function copierCommand() {
  const hasUv = spawnSync("uv", ["--version"], { stdio: "ignore" }).status === 0;
  return hasUv ? ["uvx", ["--from", "copier==9.19.1", "copier"]] : ["copier", []];
}

if (blocks && !existsSync(stackCli)) {
  console.error(`render-example: ${relative(repo, stackCli)} is missing; build the package first.`);
  process.exit(2);
}

const scratch = mkdtempSync(join(tmpdir(), "render-example-"));
try {
  const rendered = join(scratch, "basic");
  const answers = join(scratch, "answers.json");
  // JSON is YAML, so Copier's --data-file reads it as is.
  writeFileSync(answers, JSON.stringify(ANSWERS));
  const [bin, prefix] = copierCommand();
  execFileSync(
    bin,
    [
      ...prefix,
      "copy",
      "--defaults",
      "--trust",
      "--skip-tasks",
      "--quiet",
      // The working tree, not a release: without it Copier renders the latest `v*` tag, and a template change made after a release would never reach the example.
      "--vcs-ref",
      "HEAD",
      "--data-file",
      answers,
      ".",
      rendered,
    ],
    { cwd: repo, stdio: ["ignore", "inherit", "inherit"] },
  );

  // Replace everything but installed and built output, so a file the template no longer renders does not linger.
  if (existsSync(example)) {
    for (const entry of readdirSync(example)) {
      if (!KEPT.has(entry)) rmSync(join(example, entry), { recursive: true, force: true });
    }
  }
  cpSync(rendered, example, { recursive: true });

  if (blocks) {
    execFileSync(process.execPath, [stackCli, "sync-blocks"], { cwd: example, stdio: "ignore" });
  }
  console.log(`render-example: rendered the template into ${relative(repo, example)}.`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
