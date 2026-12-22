#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
// Renders the template into the workspace's two apps: `examples/basic`, with every package (connected accounts among them) and sign-up open, and `examples/minimal`, with the core, infra and fe alone. Each is what `copier copy` produces for a new app with those answers, built and tested by this repository's CI. They are never committed; run `pnpm example` to build the packages, render them, install them and sync each.
//
//   node scripts/render-example.mjs
//
// Copier comes from `uvx` when uv is installed, else `copier` on PATH (a local `.venv/bin`). The template's tasks are skipped (`pnpm install` cannot resolve `workspace:*` outside this workspace). Its file-changing tasks, `stack db:upgrade` (which generates `examples/basic`'s migration of the `connection` and `sign_up_limit` tables, as Copier's task does for a new app) and `stack sync`, load the packages each app's package.json lists, so `pnpm example` runs them after the install.
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));

/** Each example's answers to the template's questions, by directory under `examples/`. */
const EXAMPLES = {
  basic: {
    app_name: "Basic",
    app_slug: "basic",
    database: true,
    sign_in: true,
    mail: true,
    cron_route: true,
    sign_up: true,
    google_sign_in: false,
    connections: true,
    stack_version: "workspace:*",
  },
  minimal: {
    app_name: "Minimal",
    app_slug: "minimal",
    database: false,
    sign_in: false,
    mail: false,
    cron_route: false,
    stack_version: "workspace:*",
  },
};

/** Kept across renders: installed and built output, which a render does not produce. */
const KEPT = new Set(["node_modules", ".next"]);

function copierCommand() {
  const hasUv = spawnSync("uv", ["--version"], { stdio: "ignore" }).status === 0;
  return hasUv ? ["uvx", ["--from", "copier==9.19.1", "copier"]] : ["copier", []];
}

/** Renders the template with `answers` into `examples/<name>`. */
function render(name, answers) {
  const example = join(repo, "examples", name);
  const scratch = mkdtempSync(join(tmpdir(), "render-example-"));
  try {
    const rendered = join(scratch, name);
    const data = join(scratch, "answers.json");
    // JSON is YAML, so Copier's --data-file reads it as is.
    writeFileSync(data, JSON.stringify(answers));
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
        data,
        ".",
        rendered,
      ],
      { cwd: repo, stdio: ["ignore", "inherit", "inherit"] },
    );

    // Replace everything but installed and built output, so a file the template does not render does not linger.
    if (existsSync(example)) {
      for (const entry of readdirSync(example)) {
        if (!KEPT.has(entry)) rmSync(join(example, entry), { recursive: true, force: true });
      }
    }
    cpSync(rendered, example, { recursive: true });
    console.log(`render-example: rendered the template into ${relative(repo, example)}.`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

for (const [name, answers] of Object.entries(EXAMPLES)) render(name, answers);
