// The template's copier-update workflow, run for real where it can be: a step's `run:` script is
// taken from the YAML and executed with bash as GitHub runs it (`bash -eo pipefail`), against
// local git repositories and a fake `gh`.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  fileURLToPath(new URL("../../../template/.github/workflows/copier-update.yml", import.meta.url)),
  "utf8",
);

/** The text of the step called `name`: from its `- name:` line to the next step. */
function stepText(name: string): string {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  expect(start, `step "${name}"`).toBeGreaterThan(-1);
  const indent = lines[start]?.indexOf("-") ?? 0;
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end] as string;
    if (line.trim() !== "" && line.search(/\S/) <= indent) break;
    end++;
  }
  return lines.slice(start, end).join("\n");
}

/** The step's `run: |` script, dedented. */
function stepScript(name: string): string {
  const lines = stepText(name).split("\n");
  const at = lines.findIndex((line) => /^\s*run: \|\s*$/.test(line));
  expect(at, `run block of "${name}"`).toBeGreaterThan(-1);
  const body = lines.slice(at + 1);
  const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.search(/\S/)));
  return body.map((line) => line.slice(indent)).join("\n");
}

function runStep(name: string, cwd: string, env: Record<string, string>) {
  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", stepScript(name)],
    {
      cwd,
      env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", HOME: cwd, ...env },
      encoding: "utf8",
    },
  );
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

describe("copier-update: STACK_BOT_TOKEN", () => {
  it("stops first, naming the secret, when STACK_BOT_TOKEN is not set", () => {
    const steps = [...workflow.matchAll(/^ {6}- (?:name|uses): (.*)$/gm)].map((m) => m[1]);
    expect(steps[0]).toBe("Require STACK_BOT_TOKEN");
    const dir = mkdtempSync(join(tmpdir(), "copier-update-"));
    const missing = runStep("Require STACK_BOT_TOKEN", dir, { STACK_BOT_TOKEN: "" });
    expect(missing.code).not.toBe(0);
    expect(missing.out).toContain("STACK_BOT_TOKEN");
    expect(runStep("Require STACK_BOT_TOKEN", dir, { STACK_BOT_TOKEN: "t" }).code).toBe(0);
  });

  it("never falls back to GITHUB_TOKEN, and no text promises it does", () => {
    expect(workflow).not.toContain("github.token");
    for (const file of [
      "template/.github/workflows/copier-update.yml",
      "docs/runbook.md",
      "docs/superpowers/specs/2026-12-01-bootstrap-stack-design.md",
    ]) {
      const text = readFileSync(
        fileURLToPath(new URL(`../../../${file}`, import.meta.url)),
        "utf8",
      );
      expect(text, file).not.toMatch(
        /without it, re-run CI|Each workflow falls back|Until it exists, those PRs need/,
      );
    }
  });
});
