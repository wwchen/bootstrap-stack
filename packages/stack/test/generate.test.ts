import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { CliError } from "../src/cli/context.ts";
import { generatedModules } from "../src/cli/generate.ts";
import { CORE_PACKAGE, GENERATED, type StackPackage } from "../src/stack/contracts.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const HEADER =
  "// Owned by @wwchen/stack: `stack sync` writes this file from the packages in package.json.\n";
const SETTINGS_HEADER =
  "// Owned by @wwchen/stack: `stack sync` writes this file from `stack.config.ts`.\n";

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
/** Sign-in, with `publicPaths` among its resolved settings. */
const authWith = (publicPaths: readonly string[]): StackPackage => ({
  name: "@wwchen/stack-auth",
  runtime: {
    env: { from: "@wwchen/stack-auth/env", name: "authEnv" },
    settings: {
      name: "authConfig",
      type: { from: "@wwchen/stack-auth", name: "AuthConfig" },
      value: {
        signInPath: "/login",
        publicPaths,
        assume: {
          viewAsUser: { production: true, preview: true, development: true },
          signInWithoutMail: { preview: "secret", development: true },
        },
      },
    },
  },
});
const auth = authWith(["/", "/about"]);

/** The core and sign-in with a list too long for one line each: eight origins of 30 characters, and the paths of ten pages. */
const LONG_LISTS = [
  builtinPackage({
    allowedOrigins: {
      images: Array.from({ length: 8 }, (_, i) =>
        `https://images-${i}.example.com`.padEnd(30, "x"),
      ),
    },
  }),
  authWith(Array.from({ length: 10 }, (_, i) => `/public-page-${i}`)),
];

/** A path too long for any line. */
const LONG_PATH = `/${"segment/".repeat(12)}end`;

/** A package whose resolved settings are `value`. */
const settingsOf = (value: object): StackPackage => ({
  name: "@test/a",
  runtime: { settings: { name: "aConfig", type: { from: "@test/a", name: "A" }, value } },
});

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

  it("gives the core's env fragment and its resolved settings, with no other origin where the app sets none", () => {
    expect(builtin.runtime).toEqual({
      env: { from: "@wwchen/stack/env", name: "coreEnv" },
      settings: {
        name: "coreConfig",
        type: { from: "@wwchen/stack", name: "CoreConfig" },
        value: { allowedOrigins: {} },
      },
    });
  });

  it("owns next.config.ts and the health route, from files the package ships", () => {
    expect(builtin.files?.map((f) => f.path)).toEqual([
      "next.config.ts",
      "src/app/api/health/route.ts",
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

  it("owns a next.config.ts that passes the generated config and tracing to withStack", () => {
    const config = builtin.files?.find((f) => f.path === "next.config.ts");
    expect(readFileSync(fileURLToPath(config?.source as URL), "utf8")).toBe(
      `// Owned by @wwchen/stack: \`stack sync\` writes this file. Put this app's own Next config in \`next.config.app.ts\`, and the other origins its pages load from in \`coreSettings({ allowedOrigins })\` in \`stack.config.ts\`. \`withStack\` adds the security headers and the production CSP, and \`tracing\` (generated from the packages) names the files each route reads at run time.
import { withStack } from "@wwchen/stack/next";
import appConfig from "./next.config.app.ts";
import { tracing } from "./src/stack/next.ts";
import { coreConfig } from "./src/stack/settings.ts";

export default withStack(appConfig, { config: coreConfig, tracing });
`,
    );
  });
});

describe("generatedModules", () => {
  it("writes the four modules, owned by the core, at GENERATED's paths", () => {
    const modules = generatedModules([builtinPackage()]);
    expect(modules.map((m) => m.path)).toEqual([
      GENERATED.env,
      GENERATED.health,
      GENERATED.next,
      GENERATED.settings,
    ]);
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
      "src/stack/settings.ts": `${SETTINGS_HEADER}
import type { CoreConfig } from "@wwchen/stack";

export const coreConfig: CoreConfig = {
  allowedOrigins: {},
};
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
      "src/stack/settings.ts": expect.stringContaining("export const authConfig: AuthConfig = {"),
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

  it("writes each package's resolved settings, typed, in package order", () => {
    const core = builtinPackage({ allowedOrigins: { images: ["https://images.example.com"] } });
    expect(byPath([core, db, notify, auth])[GENERATED.settings]).toBe(`${SETTINGS_HEADER}
import type { CoreConfig } from "@wwchen/stack";
import type { AuthConfig } from "@wwchen/stack-auth";

export const coreConfig: CoreConfig = {
  allowedOrigins: {
    images: ["https://images.example.com"],
  },
};

export const authConfig: AuthConfig = {
  signInPath: "/login",
  publicPaths: ["/", "/about"],
  assume: {
    viewAsUser: { production: true, preview: true, development: true },
    signInWithoutMail: { preview: "secret", development: true },
  },
};
`);
  });

  it("puts one item a line in a list of settings too long for one", () => {
    const text = byPath(LONG_LISTS)[GENERATED.settings];
    expect(text).toContain(`
    images: [
      "https://images-0.example.comxx",
      "https://images-1.example.comxx",
`);
    expect(text).toContain(`
  publicPaths: [
    "/public-page-0",
    "/public-page-1",
`);
  });

  it("lays out other settings as Biome does: a key that is not an identifier, an object and a string too long for one line, and an object in a list", () => {
    const pkg = settingsOf({
      "a-key": { "/a/route": 1, plain: null, $also_plain: "" },
      long: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`setting-${i}`, `value ${i}`])),
      address: LONG_PATH,
      path: LONG_PATH,
      list: [{ paths: ["/a"] }, LONG_PATH],
      none: [],
    });
    const text = byPath([pkg])[GENERATED.settings] as string;
    expect(text).toContain('  "a-key": { "/a/route": 1, plain: null, $also_plain: "" },\n');
    expect(text).toBe(formatted(GENERATED.settings, text));
  });

  it("refuses settings JSON would not carry, naming the package", () => {
    const circular: { a?: object } = {};
    circular.a = circular;
    for (const value of [
      { a: () => 1 },
      { a: undefined },
      { a: Number.NaN },
      { a: new Date(0) },
      { a: new Map() },
      { a: 1n },
      circular,
    ]) {
      expect(() => generatedModules([builtinPackage(), settingsOf(value)])).toThrow(
        new CliError(
          "@test/a: its settings, aConfig, are not plain data, so `stack sync` cannot write them to src/stack/settings.ts. Nothing was changed.",
        ),
      );
    }
  });

  it("equals Biome's formatting of each module, for the core alone, for the full set and for long lists of settings", () => {
    for (const packages of [[builtinPackage()], [builtinPackage(), db, notify, auth], LONG_LISTS]) {
      for (const { path, text } of generatedModules(packages)) {
        expect(text, path).toBe(formatted(path, text));
      }
    }
  });

  it("passes `biome ci`, import order included, for the full set and for long lists of settings", () => {
    for (const packages of [[builtinPackage(), db, notify, auth], LONG_LISTS]) {
      const res = ciOf(byPath(packages));
      expect(res.status, res.stdout + res.stderr).toBe(0);
    }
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
