import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CommandContext, DoctorFacts } from "@wwchen/stack";
import { afterEach, describe, expect, it } from "vitest";
import { authEnv } from "../src/env.ts";
import auth, { authSettings } from "../src/stack.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  files: string[];
  exports: Record<string, unknown>;
};

/** The repository's root, whose Biome the proxy's layout is checked with. */
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

describe("authSettings", () => {
  it("tags the settings with the package they are for", () => {
    const settings = { auth: async () => ({}) as never };
    expect(authSettings(settings)).toEqual({ package: "@wwchen/stack-auth", settings });
    expect(authSettings(settings).package).toBe(pkg.name);
  });
});

describe("the auth factory", () => {
  let loaded = false;
  const composed = auth({
    auth: async () => {
      loaded = true;
      throw new Error("the app's auth object is not loaded here");
    },
  });

  it("refuses to build without its settings, saying what to write", () => {
    expect(() => auth(undefined)).toThrow(
      'needs its settings in stack.config.ts: `defineStack({ settings: [authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) })] })`',
    );
  });

  it("is named for the package, gives its commands and blocks, and does not load the app's auth object", async () => {
    expect(composed.name).toBe(pkg.name);
    expect(Object.keys(composed.commands)).toEqual(["user:create", "user:role", "user:remove"]);
    expect(composed.blocks.map((b) => b.file)).toEqual(["AGENTS.md", "CLAUDE.md", ".env.example"]);
    // Loading a command loads its module, not the app's auth object: only running it does.
    expect(typeof (await composed.commands["user:create"]())).toBe("function");
    expect(typeof (await composed.commands["user:role"]())).toBe("function");
    expect(typeof (await composed.commands["user:remove"]())).toBe("function");
    expect(loaded).toBe(false);
  });

  it("owns the proxy, the auth routes, the resolved assume settings, the sign-in actions and components, shipped under files/", () => {
    const paths = [
      "src/proxy.ts",
      "src/app/api/auth/[...all]/route.ts",
      "src/app/api/auth/without-mail/route.ts",
      "src/lib/assume.ts",
      "src/app/(auth)/actions.ts",
      "src/app/(auth)/assume-banner.tsx",
      "src/app/(auth)/assume-picker.tsx",
      "src/app/(auth)/sign-in-without-mail.tsx",
    ];
    expect(composed.files.map((f) => f.path)).toEqual(paths);
    for (const { path, source } of composed.files) {
      expect(fileURLToPath(source)).toBe(
        fileURLToPath(new URL(`../files/${path}`, import.meta.url)),
      );
      expect(readFileSync(source, "utf8")).toContain(
        "Owned by @wwchen/stack-auth: `stack sync` writes this file.",
      );
    }
    expect(pkg.files).toContain("files");
  });

  describe("the proxy's public paths", () => {
    const loader = async () => ({}) as never;
    /** The proxy as `stack sync` writes it for these settings' factory. */
    const proxyText = (built: ReturnType<typeof auth>) => {
      const file = built.files.find((f) => f.path === "src/proxy.ts");
      if (file === undefined) throw new Error("no src/proxy.ts");
      const text = readFileSync(file.source, "utf8");
      return file.render ? file.render(text) : text;
    };
    /** What the repo's Biome makes of `text`, formatted with the stack's shared config: run from the repository's root, which is where Biome applies that config to a path on stdin. */
    const formatted = (text: string) => {
      const res = spawnSync(
        join(repoRoot, "node_modules/.bin/biome"),
        [
          "format",
          `--config-path=${join(repoRoot, "packages/stack/configs/biome.json")}`,
          "--stdin-file-path=src/proxy.ts",
        ],
        { cwd: repoRoot, encoding: "utf8", input: text },
      );
      expect(res.status, res.stderr).toBe(0);
      return res.stdout;
    };

    it("writes the proxy as shipped when the app names none", () => {
      const shipped = readFileSync(new URL("../files/src/proxy.ts", import.meta.url), "utf8");
      expect(proxyText(auth({ auth: loader }))).toBe(shipped);
      expect(proxyText(auth({ auth: loader, publicPaths: [] }))).toBe(shipped);
    });

    it("writes the app's public paths into the proxy", () => {
      const text = proxyText(
        auth({ auth: loader, publicPaths: ["/", "/privacy", "/legal/terms"] }),
      );
      expect(text).toContain(
        'const publicPaths = ["/", "/privacy", "/legal/terms"];\n\nexport const proxy = sessionProxy({ publicPaths });\n',
      );
      expect(text).not.toContain("sessionProxy();");
    });

    it("lays the list out as Biome does, on one line or one path a line", () => {
      const short = proxyText(auth({ auth: loader, publicPaths: ["/privacy"] }));
      const long = proxyText(
        auth({
          auth: loader,
          publicPaths: Array.from({ length: 8 }, (_, i) => `/page-number-${i}`),
        }),
      );
      expect(long).toContain('const publicPaths = [\n  "/page-number-0",\n');
      for (const text of [short, long]) expect(text).toBe(formatted(text));
    });

    it("refuses a path the proxy cannot match, one line per path, naming the fix", () => {
      expect(() =>
        auth({ auth: loader, publicPaths: ["privacy", "/terms/", "/a b", "/ok"] }),
      ).toThrow(
        [
          'stack.config.ts: authSettings publicPaths "privacy" is not a page path: write it as / or /segment/segment, in letters, digits and - . _ ~, with no trailing /.',
          'stack.config.ts: authSettings publicPaths "/terms/" is not a page path: write it as / or /segment/segment, in letters, digits and - . _ ~, with no trailing /.',
          'stack.config.ts: authSettings publicPaths "/a b" is not a page path: write it as / or /segment/segment, in letters, digits and - . _ ~, with no trailing /.',
        ].join("\n"),
      );
    });
  });

  describe("the assume settings", () => {
    const loader = async () => ({}) as never;
    const shipped = readFileSync(new URL("../files/src/lib/assume.ts", import.meta.url), "utf8");
    /** `src/lib/assume.ts` as `stack sync` writes it for these settings' factory. */
    const assumeText = (built: ReturnType<typeof auth>) => {
      const file = built.files.find((f) => f.path === "src/lib/assume.ts");
      if (file?.render === undefined) throw new Error("no rendered src/lib/assume.ts");
      return file.render(readFileSync(file.source, "utf8"));
    };

    it("writes the resolved settings", () => {
      expect(assumeText(auth({ auth: loader }))).toBe(shipped);
      expect(shipped).toContain(
        'export const assume: AssumeConfig = {\n  viewAsUser: { production: true, preview: true, development: true },\n  impersonate: { production: "see", preview: "act", development: "act" },\n  signInWithoutMail: { preview: "secret", development: true },\n};\n',
      );
      const text = assumeText(
        auth({
          auth: loader,
          assume: { impersonate: { production: false }, signInWithoutMail: { preview: true } },
        }),
      );
      expect(text).toContain(
        'export const assume: AssumeConfig = {\n  viewAsUser: { production: true, preview: true, development: true },\n  impersonate: { production: false, preview: "act", development: "act" },\n  signInWithoutMail: { preview: true, development: true },\n};\n',
      );
      expect(text.split("export const assume")[0]).toBe(shipped.split("export const assume")[0]);
      // As Biome lays it out, so the app's lint passes on what sync wrote.
      const res = spawnSync(
        join(repoRoot, "node_modules/.bin/biome"),
        [
          "format",
          `--config-path=${join(repoRoot, "packages/stack/configs/biome.json")}`,
          "--stdin-file-path=src/lib/assume.ts",
        ],
        { cwd: repoRoot, encoding: "utf8", input: text },
      );
      expect(res.status, res.stderr).toBe(0);
      expect(res.stdout).toBe(text);
    });

    it("refuses signInWithoutMail.production in stack.config.ts", () => {
      expect(() =>
        auth({ auth: loader, assume: { signInWithoutMail: { production: true } } as never }),
      ).toThrow(
        "stack.config.ts: authSettings assume.signInWithoutMail.production is not a setting: signing in without mail is never available in production",
      );
    });

    it("refuses an unsupported value, naming it", () => {
      expect(() =>
        auth({ auth: loader, assume: { impersonate: { preview: "edit" } } as never }),
      ).toThrow(
        'stack.config.ts: authSettings assume.impersonate.preview has an unsupported value: "edit"',
      );
    });
  });

  // Its owned route and sign-in actions import `auth` from `@/lib/auth`, and `stack.config.ts`'s loader imports it for the user commands: the app writes it.
  describe("stack check's check of the app's auth object", () => {
    const dirs: string[] = [];
    afterEach(() => {
      for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });
    const appWith = (paths: string[]): CommandContext => {
      const cwd = mkdtempSync(join(tmpdir(), "stack-auth-"));
      dirs.push(cwd);
      for (const path of paths) {
        mkdirSync(dirname(join(cwd, path)), { recursive: true });
        writeFileSync(join(cwd, path), "export {};\n");
      }
      return {
        cwd,
        env: {},
        exec: async () => ({ stdout: "", code: 0 }),
        log: () => {},
        error: () => {},
        importApp: async () => ({}),
        packages: [],
      };
    };
    const failures = async (ctx: CommandContext) => {
      const lines: string[] = [];
      for (const check of composed.checks) {
        await check.run(ctx).catch((e: Error) => lines.push(`${check.name}: ${e.message}`));
      }
      return lines;
    };

    it("names src/lib/auth.ts when the app lacks it, with where the README shows it", async () => {
      expect(await failures(appWith([]))).toEqual([
        'src/lib/auth.ts: missing: write it as @wwchen/stack-auth\'s README shows it, under "Files the app writes".',
      ]);
    });

    it("passes when the app has it", async () => {
      expect(await failures(appWith(["src/lib/auth.ts"]))).toEqual([]);
    });
  });

  it("gives its env fragment, for the app's generated env module", () => {
    expect(composed.runtime).toEqual({ env: { from: "@wwchen/stack-auth/env", name: "authEnv" } });
    expect(Object.keys(pkg.exports)).toContain("./env");
  });

  it("points each block at a file the published package ships", () => {
    expect(pkg.files).toContain("blocks");
    expect(Object.keys(pkg.exports)).toContain("./stack");
    for (const { source } of composed.blocks) {
      const path = fileURLToPath(source);
      expect(existsSync(path), path).toBe(true);
      expect(path).toContain("/packages/auth/blocks/");
    }
  });

  it("lists exactly the package's env variables in its .env.example block, with empty values", () => {
    const source = composed.blocks.find((b) => b.file === ".env.example")?.source as URL;
    const names = readFileSync(source, "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l));
    expect(names).toEqual(Object.keys(authEnv.schema).map((n) => `${n}=`));
  });

  // `stack doctor` (infra's command) runs these on the linked Vercel project's variable metadata: sign-in's secrets must each have Preview's own value.
  describe("its doctor check", () => {
    const facts = (...envs: { key: string; target: string[] }[]): DoctorFacts => ({
      project: "app",
      framework: "nextjs",
      envs: envs.map((v, i) => ({ id: `env_${i}`, type: "encrypted", ...v })),
    });
    // The defaults need `PREVIEW_SIGN_IN_SECRET` on Preview; `assume-doctor.test.ts` covers those checks.
    const check = async (h: DoctorFacts) =>
      (await Promise.all(composed.doctorChecks.map((c) => c(h)))).flat();
    const withSignInSecret = (h: DoctorFacts): DoctorFacts => ({
      ...h,
      envs: [
        ...h.envs,
        { id: "env_s", type: "encrypted", key: "PREVIEW_SIGN_IN_SECRET", target: ["preview"] },
      ],
    });

    it("is named, so `stack doctor` names it when it fails", () => {
      expect(composed.doctorChecks.map((c) => c.name)).toEqual([
        "previewOwnSecrets",
        "previewSignInSecretNotInProduction",
        "previewSignInSecretForPreview",
      ]);
    });

    it.each(["BETTER_AUTH_SECRET", "GOOGLE_CLIENT_SECRET"])(
      "warns when one %s variable targets Production and Preview",
      async (key) => {
        expect(
          await check(withSignInSecret(facts({ key, target: ["production", "preview"] }))),
        ).toEqual([
          {
            severity: "warning",
            message: `${key} is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.`,
          },
        ]);
      },
    );

    it("does not warn about separate variables, or another package's secret", async () => {
      const h = facts(
        { key: "BETTER_AUTH_SECRET", target: ["production"] },
        { key: "BETTER_AUTH_SECRET", target: ["preview"] },
        { key: "GOOGLE_CLIENT_ID", target: ["production", "preview"] },
        { key: "CRON_SECRET", target: ["production", "preview"] },
      );
      expect(await check(withSignInSecret(h))).toEqual([]);
    });
  });

  // Every `stack` command imports this module through the app's stack.config.ts, so what it loads is what the built file and its static imports and re-exports load. The user commands' module (Better Auth, Next and the package's index behind it) is a dynamic import, made only when a command runs.
  it("imports nothing at load: no Better Auth, no Next, not the package's index", () => {
    const dist = fileURLToPath(new URL("../dist/", import.meta.url));
    const entry = join(dist, "stack.js");
    expect(existsSync(entry), `${entry}: build the package first (pnpm -r build)`).toBe(true);
    const files = new Set<string>();
    const packages: string[] = [];
    const walk = (file: string): void => {
      if (files.has(file)) return;
      files.add(file);
      const code = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const pattern of [
        /\b(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/g,
        /\bimport\s*["']([^"']+)["']/g,
      ]) {
        for (const [, specifier] of code.matchAll(pattern)) {
          if (specifier?.startsWith(".")) walk(resolve(dirname(file), specifier));
          else if (specifier) packages.push(specifier);
        }
      }
    };
    walk(entry);
    const loaded = [...files].map((f) => relative(dist, f));
    expect(loaded).toContain("stack.js");
    expect(loaded.filter((f) => /^(?:index\.js|better-auth\/|commands\/)/.test(f))).toEqual([]);
    expect(packages.filter((s) => /^(?:better-auth|next)(?:\/|$)/.test(s))).toEqual([]);
    // The core's root, for its shared names: it loads its contracts alone (the core's boundary test holds it to that).
    expect(packages).toEqual(["@wwchen/stack"]);
  });
});
