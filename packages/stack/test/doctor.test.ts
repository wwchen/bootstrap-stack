import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import type { DoctorFacts, EnvVarMeta } from "../src/stack/contracts.ts";

// The core's share of `stack doctor` (a hosting package's command): its own secrets, which a preview must hold its own values of. Each composed package checks its own variables.

const shared = (key: string) =>
  `${key} is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.`;

let nextId = 0;
/** One variable's metadata, as `stack doctor` hands it to a package's checks. */
const meta = (key: string, target: string[]): EnvVarMeta => ({
  id: `env_${nextId++}`,
  key,
  type: "encrypted",
  target,
});

const hosting = (envs: EnvVarMeta[]): DoctorFacts => ({
  project: "app",
  framework: "nextjs",
  envs,
});

/** The built-in package's doctor checks, run over `h`. */
async function audit(h: DoctorFacts) {
  const findings = [];
  for (const check of builtinPackage().doctorChecks ?? []) findings.push(...(await check(h)));
  return findings;
}

describe("the built-in package's doctor check", () => {
  it.each(["CRON_SECRET", "TOKEN_ENCRYPTION_KEY"])(
    "warns when one %s variable targets Production and Preview",
    async (key) => {
      expect(await audit(hosting([meta(key, ["production", "preview"])]))).toEqual([
        { severity: "warning", message: shared(key) },
      ]);
    },
  );

  it("passes separate variables, a shared non-secret and a project with none", async () => {
    const h = hosting([
      meta("CRON_SECRET", ["production"]),
      meta("CRON_SECRET", ["preview"]),
      meta("TOKEN_ENCRYPTION_KEY", ["production"]),
      meta("APP_NAME", ["production", "preview"]),
    ]);
    expect(await audit(h)).toEqual([]);
    expect(await audit(hosting([]))).toEqual([]);
  });
});

// The plan's smallest app: the core and infra, no database. Its `stack doctor` is the built bin, with infra linked from the workspace and the Vercel CLI played by a script on PATH.
describe("stack doctor in an app of the core and infra alone", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const packageDir = (name: string) => fileURLToPath(new URL(`../../${name}`, import.meta.url));
  const bin = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));

  function app(envs: Record<string, unknown>[]) {
    const root = mkdtempSync(join(tmpdir(), "stack-doctor-"));
    dirs.push(root);
    const version = "workspace:*";
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        dependencies: { "@wwchen/stack": version, "@wwchen/stack-infra": version },
      }),
    );
    mkdirSync(join(root, "node_modules/@wwchen"), { recursive: true });
    symlinkSync(packageDir("stack"), join(root, "node_modules/@wwchen/stack"));
    symlinkSync(packageDir("infra"), join(root, "node_modules/@wwchen/stack-infra"));
    mkdirSync(join(root, ".vercel"));
    writeFileSync(join(root, ".vercel/project.json"), JSON.stringify({ projectId: "prj_app" }));
    const fakeBin = join(root, "bin");
    mkdirSync(fakeBin);
    const project = JSON.stringify({ name: "app", framework: "nextjs" });
    const listed = JSON.stringify({ envs, pagination: { next: null } });
    writeFileSync(
      join(fakeBin, "vercel"),
      `#!/bin/sh\ncase "$2" in\n  /v9/projects/*) printf '%s' '${project}' ;;\n  /v10/projects/*) printf '%s' '${listed}' ;;\n  *) exit 1 ;;\nesac\n`,
    );
    chmodSync(join(fakeBin, "vercel"), 0o755);
    return spawnSync(process.execPath, [bin, "doctor"], {
      cwd: root,
      // PATH, with the fake Vercel CLI first, and NODE_ENV (the types require it).
      env: { PATH: `${fakeBin}:${process.env.PATH ?? ""}`, NODE_ENV: "test" },
      encoding: "utf8",
    });
  }

  it("reports a CRON_SECRET shared by Production and Preview", () => {
    const run = app([
      { id: "env_1", key: "CRON_SECRET", type: "encrypted", target: ["production", "preview"] },
    ]);
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout.split("\n")).toContain(`warning ${shared("CRON_SECRET")}`);
    expect(run.stdout).toContain("[doctor] 0 errors, 1 warning.");
    expect(run.stdout).not.toMatch(/DATABASE|NEON/);
  });
});
