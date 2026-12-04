import { existsSync, readdirSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, repoRoot)), "utf8");

const rootPkg = JSON.parse(read("package.json"));
const stackPkg = JSON.parse(read("packages/stack/package.json"));
/** The template's package.json with every package chosen: its two answers filled in, and the tags around each package's lines dropped. */
const templatePkg = JSON.parse(
  read("template/package.json.jinja")
    .replaceAll("{{ app_slug }}", "app")
    .replaceAll("{{ stack_version }}", "0.0.0")
    .replace(/\{%-? (?:if [a-z_]+|endif) %\}\n?/g, ""),
);
type PackageJson = {
  name: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};
/** Every package of the suite, one directory under `packages/` each, by directory. */
const packageJsons: [dir: string, pkg: PackageJson][] = readdirSync(
  fileURLToPath(new URL("packages/", repoRoot)),
).map((dir) => [dir, JSON.parse(read(`packages/${dir}/package.json`)) as PackageJson]);
/** The suite's other packages (`@wwchen/stack-auth`, …). The stack depends on none of them. */
const suitePackages = packageJsons
  .map(([, pkg]) => pkg.name)
  .filter((name) => name.startsWith("@wwchen/stack-"))
  .sort();
/** Each version the suite's packages pin, by name: their dependencies and peers, but the suite's own packages, which are linked by `workspace:*` and published at the suite's version. */
const pinsOf = (pkg: PackageJson): [name: string, version: string][] =>
  Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies }).filter(
    ([name]) => !name.startsWith("@wwchen/"),
  );
/** The upgrade, which an app runs with `pnpm dlx` and never installs. */
const UPGRADE = "@wwchen/stack-upgrade";
/** The suite's packages an app depends on: every one but the upgrade. */
const appPackages = suitePackages.filter((name) => name !== UPGRADE);

/** The source directories of the packages the standing source rules cover, with the prefix their files are named by. */
const sourceRoots: [prefix: string, dir: string][] = [
  ["", "packages/stack/src/"],
  ["@auth/", "packages/auth/src/"],
  ["@db/", "packages/db/src/"],
  ["@fe/", "packages/fe/src/"],
  ["@infra/", "packages/infra/src/"],
  ["@upgrade/", "packages/upgrade/src/"],
];

/** Every package source file as [path under src/, code with comments removed]; the other packages' paths start with their prefix (`@auth/`, `@db/`, `@fe/`, `@infra/`, `@upgrade/`). */
function sourceFiles(): [string, string][] {
  return sourceRoots.flatMap(([prefix, dir]) => {
    const src = fileURLToPath(new URL(dir, repoRoot));
    return readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f): [string, string] => [
        `${prefix}${f.split("\\").join("/")}`,
        readFileSync(`${src}${f}`, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|[^:])\/\/.*$/gm, "$1"),
      ]);
  });
}

describe("toolchain", () => {
  it("node, pnpm and engines agree", () => {
    expect(read(".nvmrc").trim()).toBe("24");
    expect(rootPkg.packageManager).toBe("pnpm@12.14.0");
    expect(stackPkg.engines.node).toBe("24.x");
  });

  it("the stack depends on zod alone, with these peers", () => {
    expect(Object.keys(stackPkg.dependencies).sort()).toEqual(["zod"]);
    expect(Object.keys(stackPkg.peerDependencies).sort()).toEqual([
      "drizzle-orm",
      "next",
      "typescript",
    ]);
  });

  // The connected accounts' table and queries are the core's only use of drizzle-orm, so an app without them installs none of it.
  it("drizzle-orm is an optional peer of the stack, for connected accounts", () => {
    expect(stackPkg.peerDependenciesMeta["drizzle-orm"]).toEqual({ optional: true });
  });

  it("every package names its dependencies and peers at exact versions, and no two pin one name apart", () => {
    const seen = new Map<string, string>();
    for (const [dir, pkg] of packageJsons) {
      for (const [name, version] of Object.entries({
        ...pkg.dependencies,
        ...pkg.peerDependencies,
      })) {
        // Workspace packages are linked by `workspace:*` and published at the stack's version.
        if (name.startsWith("@wwchen/")) expect(version, `${dir}: ${name}`).toBe("workspace:*");
        // TypeScript's patch releases carry no breaking change, so the repository and the template take them with `~`.
        else if (name === "typescript") expect(version, name).toMatch(/^~\d+\.\d+\.\d+$/);
        else expect(version, `${dir}: ${name}`).toMatch(/^\d+\.\d+\.\d+$/);
      }
      for (const [name, version] of pinsOf(pkg)) {
        expect(seen.get(name) ?? version, `${dir}: ${name}`).toBe(version);
        seen.set(name, version);
      }
    }
  });

  // Each package's package.json is the one place its versions are edited; `pnpm sync-pins` writes them into the template.
  it("the template pins every package it shares with the suite's packages at their version", () => {
    const pins: Record<string, string> = Object.fromEntries(
      packageJsons.flatMap(([, pkg]) => pinsOf(pkg)),
    );
    const installed: Record<string, string> = {
      ...templatePkg.dependencies,
      ...templatePkg.devDependencies,
    };
    for (const [name, version] of Object.entries(installed)) {
      if (name in pins) expect(version, `${name} (run pnpm sync-pins)`).toBe(pins[name]);
    }
  });

  // `@wwchen/stack-fe/storybook` is built on Storybook's API: fe's peers are required, and the template installs them at fe's pins.
  it("fe's Storybook peers are required and the template installs them", () => {
    const fe = JSON.parse(read("packages/fe/package.json"));
    for (const name of ["@storybook/nextjs-vite", "storybook"]) {
      expect(fe.peerDependencies[name], name).toBeDefined();
      expect(fe.peerDependenciesMeta?.[name], name).toBeUndefined();
      expect(templatePkg.devDependencies[name], name).toBe(fe.peerDependencies[name]);
    }
    expect(templatePkg.scripts["storybook:build"]).toBe("storybook build");
  });

  // `stack db:check` and `stack db:upgrade` diff the schema through `drizzle-kit/api`, and `stack vercel-build` migrates with it: the database's peer, which the template installs.
  it("drizzle-kit is a peer of @wwchen/stack-db the template installs", () => {
    const db = JSON.parse(read("packages/db/package.json"));
    expect(db.peerDependencies["drizzle-kit"]).toBeDefined();
    expect(db.peerDependenciesMeta?.["drizzle-kit"]).toBeUndefined();
    expect(templatePkg.devDependencies["drizzle-kit"]).toBe(db.peerDependencies["drizzle-kit"]);
  });

  // An app's Renovate leaves the stack's packages and their peers to the copier-update PR: the packages by one pattern, so the template names no suite, and the peers by name.
  it("the template's Renovate leaves the stack's packages, by pattern, and their peers, by name, to copier-update", () => {
    const renovate = JSON.parse(read("template/renovate.json"));
    const rule = renovate.packageRules.find((r: { description: string }) =>
      r.description.includes("copier-update"),
    );
    const peers = packageJsons
      .filter(([, pkg]) => pkg.name === "@wwchen/stack" || appPackages.includes(pkg.name))
      .flatMap(([, pkg]) => Object.keys(pkg.peerDependencies ?? {}))
      .filter((name) => !name.startsWith("@wwchen/"));
    expect([...rule.matchPackageNames].sort()).toEqual(
      [...new Set(["/^@wwchen\\/stack/", ...peers])].sort(),
    );
    const pattern = /^@wwchen\/stack/;
    for (const name of ["@wwchen/stack", ...suitePackages]) expect(name).toMatch(pattern);
  });

  // The app lists the suite's packages it uses, at the stack's version; the app's release-age hold, where it sets one, would stop the copier-update PR installing a release on the day it ships, so the packages and LDS are exempt by pattern, the upgrade (which Copier's task runs with `pnpm dlx`) among them.
  it("the template depends on the suite's packages at the stack's version, and exempts the suite and LDS from pnpm's release-age hold by pattern", () => {
    expect(appPackages).toEqual([
      "@wwchen/stack-auth",
      "@wwchen/stack-db",
      "@wwchen/stack-fe",
      "@wwchen/stack-infra",
      "@wwchen/stack-notify",
    ]);
    expect(suitePackages).toContain(UPGRADE);
    expect(templatePkg.dependencies[UPGRADE]).toBeUndefined();
    expect(templatePkg.devDependencies[UPGRADE]).toBeUndefined();
    for (const name of appPackages) {
      expect(templatePkg.dependencies[name], name).toBe(templatePkg.dependencies["@wwchen/stack"]);
    }
    const workspace = read(
      `template/${encodeURIComponent("{% if stack_version != 'workspace:*' %}pnpm-workspace.yaml{% endif %}")}`,
    ).split("minimumReleaseAgeExclude:")[1];
    expect(workspace).toContain('  - "@wwchen/*"\n');
    expect(workspace).toContain('  - "@lew-ds/*"\n');
    for (const name of ["@wwchen/stack", ...suitePackages]) {
      expect(workspace, name).not.toContain(`  - "${name}"\n`);
    }
  });

  // A file a package owns is written by `stack sync` and recorded in stack.files.json, so the template ships none: Copier renders the app, its tasks run `stack sync`, and sync refuses a file at an owned path that it has no record of.
  describe("the files the suite's packages own", () => {
    /** Every file under each package's `files/`, by package directory: the path in an app, and its text. */
    const owned = packageJsons.flatMap(([dir]) => {
      const root = fileURLToPath(new URL(`packages/${dir}/files/`, repoRoot));
      try {
        return readdirSync(root, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry): [string, string, string] => {
            const path = `${entry.parentPath}/${entry.name}`;
            return [dir, relative(root, path), readFileSync(path, "utf8")];
          });
      } catch {
        return [];
      }
    });

    it("are these, per package", () => {
      const by = (dir: string) =>
        owned
          .filter(([d]) => d === dir)
          .map(([, path]) => path)
          .sort();
      expect(by("stack")).toEqual(["next.config.ts", "src/app/api/health/route.ts"]);
      expect(by("fe")).toEqual([".claude/rules/stack-ui.md"]);
      expect(by("db")).toEqual([".claude/rules/stack-database.md"]);
      expect(by("auth")).toEqual([
        "src/app/(auth)/actions.ts",
        "src/app/api/auth/[...all]/route.ts",
        "src/proxy.ts",
      ]);
    });

    it("are not in the template, and each package ships its files/", () => {
      for (const [dir, path] of owned) {
        for (const name of [path, `${path}.jinja`]) {
          expect(existsSync(fileURLToPath(new URL(`template/${name}`, repoRoot))), name).toBe(
            false,
          );
        }
        const pkg = packageJsons.find(([d]) => d === dir)?.[1] as PackageJson & { files: string[] };
        expect(pkg.files, dir).toContain("files");
      }
    });

    it("say first which package owns them and that `stack sync` writes them", () => {
      for (const [dir, path, text] of owned) {
        const name = packageJsons.find(([d]) => d === dir)?.[1].name;
        const line = `Owned by ${name}: \`stack sync\` writes this file.`;
        const head = text.split("\n").find((l) => /^(\/\/|<!--)/.test(l));
        expect(head, path).toContain(line);
      }
    });
  });

  // The template's env gives `defineEnv` the generated fragments (every composed package's variables), so adding a package adds its variables with no edit here; the database's own opt-ins are in its fragment.
  it("the template's env takes its fragments from the generated module and declares none of the database's variables", () => {
    const env = read("template/src/lib/env.ts");
    expect(env).toContain('import { fragments } from "../stack/env.ts";');
    expect(env).toMatch(/defineEnv\(\{\s*fragments,/);
    expect(env).not.toMatch(/ALLOW_REMOTE_DATABASE|ENV_FILE|coreEnv|dbEnv|authEnv|notifyEnv/);
  });

  it("the template's vitest config takes its test values from the generated fragments", () => {
    const config = read("template/vitest.config.ts");
    expect(config).toContain('import { fragments } from "./src/stack/env.ts";');
    expect(config).toContain("{ fragments }");
  });

  // The core's Biome config comes first, then the front end's, which adds what only UI code needs.
  it("the template's biome.json extends the core's config, then fe's", () => {
    expect(JSON.parse(read("template/biome.json")).extends).toEqual([
      "@wwchen/stack/configs/biome.json",
      "@wwchen/stack-fe/configs/biome.json",
    ]);
  });

  // Storybook's Vite runs Tailwind as a Vite plugin (`.storybook/main.ts`), at the version of `tailwindcss` the template installs.
  it("the template's Storybook runs Tailwind's Vite plugin, at the template's Tailwind version", () => {
    const template = read("template/package.json.jinja");
    const tailwind = template.match(/"tailwindcss": "([^"]+)"/)?.[1];
    expect(tailwind).toBeTruthy();
    expect(template).toContain(`"@tailwindcss/vite": "${tailwind}"`);
    expect(read("template/.storybook/main.ts")).toContain("tailwindcss()");
  });

  // Storybook's config is the stack's, so its fixes reach existing apps with `copier update`; the app's own setup (stylesheet, font, icons) is its preview.
  it("the template's .storybook/main.ts is stack-owned and its preview is the app's", () => {
    const skipped = read("copier.yml").split("_skip_if_exists:")[1] ?? "";
    expect(skipped).not.toContain("- .storybook/main.ts");
    expect(skipped).toContain("- .storybook/preview.tsx");
    expect(read("template/.storybook/main.ts")).toMatch(
      /^\/\/ Owned by @wwchen\/stack: `copier update` rewrites this file\./,
    );
  });

  // A second Vercel project rooted at storybook-deploy/: it must not inherit the root vercel.json (the migrating build and the crons), and installs pnpm as the app's own project does.
  it("the template's Storybook project builds from the repo root with the pinned pnpm", () => {
    const config = JSON.parse(read("template/storybook-deploy/vercel.json"));
    expect(config.framework).toBeNull();
    expect(config.installCommand).toBe(
      `cd .. && npm install -g ${rootPkg.packageManager} && pnpm install --frozen-lockfile`,
    );
    expect(config.buildCommand).toBe(
      "cd .. && pnpm storybook:build --output-dir storybook-deploy/storybook-static",
    );
    expect(config.outputDirectory).toBe("storybook-static");
    expect(config.crons).toBeUndefined();
    // Against the commit last deployed on this branch, so a push whose last commit is backend-only still builds when an earlier one changed the UI.
    expect(config.ignoreCommand).toMatch(
      /^git diff --quiet \$\{VERCEL_GIT_PREVIOUS_SHA:-HEAD\^\} HEAD -- \. /,
    );
    for (const path of [
      "../src",
      "../.storybook",
      "../public",
      "../package.json",
      "../pnpm-lock.yaml",
      "../next.config.ts",
      "../next.config.app.ts",
      "../postcss.config.mjs",
      "../tsconfig.json",
    ]) {
      expect(config.ignoreCommand.split(" ")).toContain(path);
    }
  });

  it("every exports entry points into dist", () => {
    const fe = JSON.parse(read("packages/fe/package.json"));
    for (const pkg of [stackPkg, fe]) {
      for (const [key, target] of Object.entries(pkg.exports)) {
        expect(JSON.stringify(target), `${pkg.name} ${key}`).toMatch(
          /"\.\/(dist|configs|blocks)\//,
        );
      }
    }
  });

  // Built on Next's internals, which move with the pinned `next`: shipped in the package so an app's tests take the fix with the stack, never as a scaffold-once copy in the app.
  it("the Next request-scope test helper is a package export, not a template file", async () => {
    expect(stackPkg.exports["./testing/next"]).toEqual({
      types: "./dist/testing/next.d.ts",
      default: "./dist/testing/next.js",
    });
    const helper = await import("../src/testing/next.ts");
    expect(typeof helper.inServerAction).toBe("function");
    expect(typeof helper.thrownBy).toBe("function");
    const template = fileURLToPath(new URL("template/tests/helpers/next-request.ts", repoRoot));
    expect(() => readFileSync(template)).toThrow();
    expect(read("template/tests/integration/routes.test.ts.jinja")).toContain(
      'from "@wwchen/stack/testing/next"',
    );
  });

  // Standing rules from the spec: the package reads the environment only in src/env/ (and the CLI entry, which passes it in; the database's test helpers read theirs in one module of their own), and ships no server-action module.
  it("package source touches process.env only in src/env/ and the CLI entries", () => {
    for (const [file, code] of sourceFiles()) {
      if (
        file.startsWith("env/") ||
        file === "cli/index.ts" ||
        file === "@db/testing/env.ts" ||
        file === "@upgrade/index.ts"
      )
        continue;
      expect(code, file).not.toMatch(/\bprocess\.env\b/);
    }
  });

  it('package source has no "use server" module', () => {
    for (const [file, code] of sourceFiles()) {
      expect(code, file).not.toMatch(/^\s*["']use server["']/m);
    }
  });

  // The app's name lands in TypeScript source: a quote or backslash would break the string, a brace or angle bracket the JSX text it also appears in.
  it("copier.yml adds the example component and its story to a new app only, never on update", () => {
    const excludes = read("copier.yml").split("\n_exclude:")[1]?.split("\n_subdirectory:")[0] ?? "";
    for (const file of ["src/components/welcome.tsx", "src/components/welcome.stories.tsx"]) {
      expect(excludes).toContain(`"{% if _copier_operation == 'update' %}${file}{% endif %}"`);
    }
    // Copier's own excludes stay: setting _exclude replaces its defaults.
    for (const pattern of ["copier.yml", ".git", "~*"]) expect(excludes).toContain(pattern);
  });

  // An app's migration history is its own: a new app starts from the template's, and an update never adds to it (copier-tasks.test.ts runs Copier to prove it).
  it("copier.yml writes drizzle/ for a new app only, never on update", () => {
    const excludes = read("copier.yml").split("\n_exclude:")[1]?.split("\n_subdirectory:")[0] ?? "";
    for (const pattern of ["drizzle", "drizzle/**"]) {
      expect(excludes).toContain(`"{% if _copier_operation == 'update' %}${pattern}{% endif %}"`);
    }
    const skipped = read("copier.yml").split("_skip_if_exists:")[1]?.split("\n_tasks:")[0] ?? "";
    expect(skipped).toMatch(/^ {2}- drizzle$/m);
    expect(skipped).toMatch(/^ {2}- drizzle\/\*\*$/m);
  });

  // Copier runs the tasks in the renders it diffs on update, so their `pnpm install` lockfiles would be patched into the app's.
  it("copier.yml never patches the app's lockfile on update", () => {
    const skipped = read("copier.yml").split("_skip_if_exists:")[1]?.split("\n_tasks:")[0] ?? "";
    expect(skipped).toMatch(/^ {2}- pnpm-lock\.yaml$/m);
  });

  // The same for what `stack sync` (a task) writes from the packages: the old render's record and generated modules follow its answers, the app's follow its package.json, and their difference patched in would leave conflict markers where the workflow's own `stack sync` runs next.
  it("copier.yml never patches the app's file record or generated modules on update", () => {
    const skipped = read("copier.yml").split("_skip_if_exists:")[1]?.split("\n_tasks:")[0] ?? "";
    expect(skipped).toMatch(/^ {2}- stack\.files\.json$/m);
    expect(skipped).toMatch(/^ {2}- src\/stack\/\*\*$/m);
  });

  it("copier.yml refuses app names that would break the source they render into", () => {
    const validator = read("copier.yml").split("\napp_name:")[1]?.split("\napp_slug:")[0] ?? "";
    expect(validator).toContain("regex_search('[\"\\\\\\\\{}<>]')");
    const templates = readdirSync(fileURLToPath(new URL("template/", repoRoot)), {
      recursive: true,
      encoding: "utf8",
    }).filter((f) => /\.tsx?(\{% endif %\})?\.jinja$/.test(f));
    for (const file of templates) {
      // Copier's conditional names hold `%`, which a URL path must escape.
      const text = read(`template/${encodeURI(file)}`);
      expect(text, file).not.toMatch(/["'`]\{\{\s*app_name/);
    }
    expect(read("template/src/app/layout.tsx.jinja")).toContain("title: {{ app_name | tojson }},");
  });

  // `next` has no exports map, so plain Node (the `stack` CLI loading an app's src/lib/auth.ts) resolves `next/headers.js` but not `next/headers`. Bundlers accept both.
  it("package source imports next subpaths by file", () => {
    for (const [file, code] of sourceFiles()) {
      expect(code.match(/from "next\/[^"]*(?<!\.js)"/g), file).toBeNull();
    }
  });

  // The two rules above meet at `next/navigation`. Next's bundler gives server code its own `redirect`/`notFound` only for the bare specifier; `next/navigation.js` is the client module, whose router context does not exist in a route handler, so `next build` of any app whose route imports `@wwchen/stack/auth` fails. Plain Node cannot resolve the bare specifier, so it is imported on call, where only a request (never the CLI) reaches it.
  it("package source imports next/navigation only on call, by its bare name", () => {
    let lazy = 0;
    for (const [file, text] of sourceFiles()) {
      expect(text, file).not.toMatch(/["']next\/navigation\.js["']/);
      expect(text, file).not.toMatch(/from ["']next\/navigation["']/);
      lazy += text.match(/\bimport\("next\/navigation"\)/g)?.length ?? 0;
    }
    expect(lazy).toBeGreaterThan(0);
  });

  // Next's bundler traces every file a `readFileSync` of a computed path could reach; for the `.env` loader that is the whole project, which would ship every source file with each server function. The loader reads only at runtime, from the working directory, so it opts out.
  it("the .env loader's read opts out of Turbopack's file tracing", () => {
    const source = read("packages/stack/src/env/load-env-file.ts");
    expect(source).toMatch(/readFileSync\(\/\* turbopackIgnore: true \*\/ file,/);
  });
});
