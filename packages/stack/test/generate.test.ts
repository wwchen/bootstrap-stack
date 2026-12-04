import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { generatedModules } from "../src/cli/generate.ts";
import { CORE_PACKAGE, GENERATED, type StackPackage } from "../src/stack/contracts.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const HEADER =
  "// Owned by @wwchen/stack: `stack sync` writes this file from the packages in package.json.\n";

const db: StackPackage = {
  name: "@wwchen/stack-db",
  runtime: {
    env: { from: "@wwchen/stack-db/env", name: "dbEnv" },
    health: { from: "@wwchen/stack-db/health", name: "databaseCheck" },
    tracing: { "/api/health": ["./drizzle/**"] },
  },
};
const notify: StackPackage = {
  name: "@wwchen/stack-notify",
  runtime: { env: { from: "@wwchen/stack-notify", name: "notifyEnv" } },
};
const auth: StackPackage = {
  name: "@wwchen/stack-auth",
  runtime: { env: { from: "@wwchen/stack-auth/env", name: "authEnv" } },
};

const byPath = (packages: readonly StackPackage[]) =>
  Object.fromEntries(generatedModules(packages).map((m) => [m.path, m.text]));

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** What the repo's Biome makes of `text`, formatted with the stack's shared config. */
function formatted(path: string, text: string): string {
  const res = spawnSync(
    join(root, "node_modules/.bin/biome"),
    [
      "format",
      `--config-path=${join(root, "packages/stack/configs/biome.json")}`,
      `--stdin-file-path=${path}`,
    ],
    { encoding: "utf8", input: text },
  );
  expect(res.status, res.stderr).toBe(0);
  return res.stdout;
}

/** The result of `biome ci` (formatting, lint and import order) on the modules in a scratch app. */
function ciOf(modules: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "generate-"));
  dirs.push(dir);
  writeFileSync(
    join(dir, "biome.json"),
    `${JSON.stringify({ extends: [join(root, "packages/stack/configs/biome.json")] }, null, 2)}\n`,
  );
  const files = Object.entries(modules).map(([path, text]) => {
    const file = path.split("/").at(-1) as string;
    writeFileSync(join(dir, file), text);
    return file;
  });
  // Only the modules are checked: Biome lays out the scratch biome.json by the length of the absolute path it names, which differs from machine to machine.
  return spawnSync(
    join(root, "node_modules/.bin/biome"),
    ["ci", "--colors=off", "--error-on-warnings", ...files],
    {
      cwd: dir,
      encoding: "utf8",
    },
  );
}

describe("the built-in package", () => {
  const builtin = builtinPackage();

  it("gives the core's env fragment", () => {
    expect(builtin.runtime).toEqual({ env: { from: "@wwchen/stack/env", name: "coreEnv" } });
  });

  it("owns next.config.ts, the health route and its UI rules, from files the package ships", () => {
    expect(builtin.files?.map((f) => f.path)).toEqual([
      "next.config.ts",
      "src/app/api/health/route.ts",
      ".claude/rules/stack-ui.md",
    ]);
    for (const { path, source } of builtin.files ?? []) {
      expect(existsSync(fileURLToPath(source)), path).toBe(true);
      const text = readFileSync(fileURLToPath(source), "utf8");
      const owner = "Owned by @wwchen/stack: `stack sync` writes this file.";
      if (path.endsWith(".md")) {
        expect(text, path).toContain(`<!-- ${owner}`);
        continue;
      }
      expect(text.split("\n")[0], path).toMatch(
        /^\/\/ Owned by @wwchen\/stack: `stack sync` writes this file\./,
      );
      expect(text, path).toBe(formatted(path, text));
    }
  });

  it("owns a health route that hands the generated checks the app's env", () => {
    const route = builtin.files?.find((f) => f.path === "src/app/api/health/route.ts");
    expect(readFileSync(fileURLToPath(route?.source as URL), "utf8")).toBe(
      `// Owned by @wwchen/stack: \`stack sync\` writes this file. Liveness: always 200, \`{ ok: true }\` without touching the database. With \`Authorization: Bearer $HEALTH_TOKEN\` it also reports what each package's health check probes.

import { healthRoute } from "@wwchen/stack/next";
import { env } from "@/lib/env";
import { healthChecks } from "@/stack/health";

export const dynamic = "force-dynamic";

export const GET = healthRoute({ token: env.HEALTH_TOKEN, checks: healthChecks(env) });
`,
    );
  });

  it("owns a next.config.ts that passes the generated tracing to withStack", () => {
    const config = builtin.files?.find((f) => f.path === "next.config.ts");
    expect(readFileSync(fileURLToPath(config?.source as URL), "utf8")).toBe(
      `// Owned by @wwchen/stack: \`stack sync\` writes this file. Put this app's own Next config in \`next.config.app.ts\`; \`withStack\` adds the security headers and the production CSP, and \`tracing\` (generated from the packages) names the files each route reads at run time.
import { withStack } from "@wwchen/stack/next";
import appConfig from "./next.config.app.ts";
import { tracing } from "./src/stack/next.ts";

export default withStack(appConfig, { tracing });
`,
    );
  });
});

describe("generatedModules", () => {
  it("writes the three modules, owned by the core, at GENERATED's paths", () => {
    const modules = generatedModules([builtinPackage()]);
    expect(modules.map((m) => m.path)).toEqual([GENERATED.env, GENERATED.health, GENERATED.next]);
    expect(new Set(modules.map((m) => m.owner))).toEqual(new Set([CORE_PACKAGE]));
  });

  it("makes the core's modules alone", () => {
    expect(byPath([builtinPackage()])).toEqual({
      "src/stack/env.ts": `${HEADER}
import { coreEnv } from "@wwchen/stack/env";

export const fragments = [coreEnv] as const;
`,
      "src/stack/health.ts": `${HEADER}
import type { HealthCheck } from "@wwchen/stack";

export const healthChecks = (_env: object): HealthCheck[] => [];
`,
      "src/stack/next.ts": `${HEADER}
export const tracing: Record<string, string[]> = {};
`,
    });
  });

  it("makes the modules of the core, the database, mail and sign-in, in package order", () => {
    expect(byPath([builtinPackage(), db, notify, auth])).toEqual({
      "src/stack/env.ts": `${HEADER}
import { coreEnv } from "@wwchen/stack/env";
import { authEnv } from "@wwchen/stack-auth/env";
import { dbEnv } from "@wwchen/stack-db/env";
import { notifyEnv } from "@wwchen/stack-notify";

export const fragments = [coreEnv, dbEnv, notifyEnv, authEnv] as const;
`,
      "src/stack/health.ts": `${HEADER}
import type { HealthCheck } from "@wwchen/stack";
import { databaseCheck } from "@wwchen/stack-db/health";

type HealthEnv = Parameters<typeof databaseCheck>[0];

export const healthChecks = (env: HealthEnv): HealthCheck[] => [databaseCheck(env)];
`,
      "src/stack/next.ts": `${HEADER}
export const tracing: Record<string, string[]> = {
  "/api/health": ["./drizzle/**"],
};
`,
    });
  });

  it("intersects the checks' env types and lists each check in order", () => {
    const a: StackPackage = {
      name: "a",
      runtime: { health: { from: "a/health", name: "checkA" } },
    };
    const b: StackPackage = {
      name: "b",
      runtime: { health: { from: "b/health", name: "checkB" } },
    };
    expect(byPath([a, b])[GENERATED.health]).toBe(`${HEADER}
import type { HealthCheck } from "@wwchen/stack";
import { checkA } from "a/health";
import { checkB } from "b/health";

type HealthEnv = Parameters<typeof checkA>[0] & Parameters<typeof checkB>[0];

export const healthChecks = (env: HealthEnv): HealthCheck[] => [checkA(env), checkB(env)];
`);
  });

  it("concatenates each route's globs in package order, without repeats", () => {
    const a: StackPackage = {
      name: "a",
      runtime: { tracing: { "/api/health": ["./one/**", "./two/**"], "/api/x": ["./x/**"] } },
    };
    const b: StackPackage = {
      name: "b",
      runtime: { tracing: { "/api/health": ["./two/**", "./three/**"] } },
    };
    expect(byPath([a, b])[GENERATED.next]).toBe(`${HEADER}
export const tracing: Record<string, string[]> = {
  "/api/health": ["./one/**", "./two/**", "./three/**"],
  "/api/x": ["./x/**"],
};
`);
  });

  it("equals Biome's formatting of each module, for the core alone and for the full set", () => {
    for (const packages of [[builtinPackage()], [builtinPackage(), db, notify, auth]]) {
      for (const { path, text } of generatedModules(packages)) {
        expect(text, path).toBe(formatted(path, text));
      }
    }
  });

  it("passes `biome ci`, import order included, for the full set", () => {
    const res = ciOf(byPath([builtinPackage(), db, notify, auth]));
    expect(res.status, res.stdout + res.stderr).toBe(0);
  });

  it("breaks a line past 100 columns as Biome does", () => {
    const many = Array.from({ length: 8 }, (_, i): StackPackage => {
      const n = `package-number-${i}`;
      return {
        name: n,
        runtime: {
          env: { from: `${n}/env`, name: `fragment${i}Env` },
          health: { from: `${n}/health`, name: `check${i}Health` },
          tracing: { "/api/health": [`./folder-number-${i}/**`, `./other-number-${i}/**`] },
        },
      };
    });
    const modules = byPath([builtinPackage(), ...many]);
    for (const [path, text] of Object.entries(modules)) {
      expect(text, path).toBe(formatted(path, text));
    }
    const res = ciOf(modules);
    expect(res.status, res.stdout + res.stderr).toBe(0);
  });
});
