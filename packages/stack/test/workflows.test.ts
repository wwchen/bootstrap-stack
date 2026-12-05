import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, repoRoot)), "utf8");

/** Workflows that run only shell steps (no `uses:`), so the pin check has nothing to pin. */
const usesNoAction = new Set([".github/workflows/pr-title.yml"]);

/** A workflow step's `run: |` block, de-indented by `indent`: the shell GitHub runs for it. */
function runBlock(text: string, stepName: string, indent: number): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `- name: ${stepName}`);
  expect(start, stepName).toBeGreaterThan(-1);
  // The step ends where the next step at its indent starts, so a step with no `run:` never takes a later step's.
  const dash = " ".repeat((lines[start] as string).indexOf("-"));
  const end = lines.findIndex((line, i) => i > start && line.startsWith(`${dash}- `));
  const run = lines.findIndex(
    (line, i) => i > start && (end === -1 || i < end) && /^run: /.test(line.trim()),
  );
  expect(run, stepName).toBeGreaterThan(-1);
  const oneLine = lines[run]?.trim().match(/^run: (?!\|$)(.+)$/);
  if (oneLine) return oneLine[1];
  const body: string[] = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() !== "" && !line.startsWith(" ".repeat(indent))) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

/** Runs a script as Actions does (`bash -eo pipefail`), in a bare environment. */
function runShell(script: string, env: Record<string, string>, cwd?: string) {
  return spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
    // PATH, NODE_ENV (the types require it) and what the step reads.
    env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", ...env },
    ...(cwd ? { cwd } : {}),
    encoding: "utf8",
  });
}

/** The packages release.yml publishes, dependencies first: fe, db and infra peer on the stack, auth peers on the stack, db and notify, connections peers on the stack and db, and notify and the upgrade depend on no package of the suite. */
const releasedInOrder = ["notify", "stack", "fe", "db", "auth", "connections", "infra", "upgrade"];
/** A released package's npm name. */
const npmName = (name: string) => (name === "stack" ? "@wwchen/stack" : `@wwchen/stack-${name}`);

const workflows = [
  ".github/workflows/ci.yml",
  ".github/workflows/app-ci.yml",
  ".github/workflows/release.yml",
  ".github/workflows/pr-title.yml",
  "template/.github/workflows/copier-update.yml",
];

/** Every `uses:` line that names an action. */
function usesRefs(text: string): string[] {
  return [...text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map((m) => m[1]);
}

describe("workflows", () => {
  it.each(workflows)("%s pins every action to a 40-hex commit SHA", (file) => {
    const refs = usesRefs(read(file));
    // A guard against the parser matching nothing, except where a workflow uses no action at all.
    if (usesNoAction.has(file)) expect(refs).toEqual([]);
    else expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(ref).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
    // The version stays beside the SHA for humans and Renovate.
    for (const line of read(file).split("\n")) {
      if (/^\s*(?:-\s+)?uses:/.test(line)) expect(line).toMatch(/@[0-9a-f]{40} # v?\d/);
    }
  });

  it("app-ci.yml is reusable and ends in an always-run ci-passed aggregate", () => {
    const text = read(".github/workflows/app-ci.yml");
    expect(text).toMatch(/^on:\s*\n\s+workflow_call:/m);
    const job = text.slice(text.indexOf("\n  ci-passed:"));
    expect(job).toMatch(/if:\s*always\(\)/);
    expect(job).toMatch(/needs:\s*\[\s*gate,\s*integration\s*\]/);
    expect(text).toMatch(/postgres:18/);
    expect(text).toMatch(/TEST_DATABASE_URL/);
    expect(text).toMatch(/stack check/);
  });

  // One step runs `stack sync --check` and every composed package's checks (the database's migrations check among them), so an app without a package has no such step.
  it("app-ci.yml's gate runs `stack check` once, after the typecheck, and no separate sync or db step", () => {
    const text = read(".github/workflows/app-ci.yml");
    const gate = text.slice(text.indexOf("\n  gate:"), text.indexOf("\n  integration:"));
    expect(gate.match(/- run: pnpm exec stack check\n/g)).toHaveLength(1);
    expect(gate).not.toMatch(/- run: .*stack (db:check|sync)/);
    expect(gate.indexOf("pnpm exec stack check")).toBeGreaterThan(
      gate.indexOf("- run: pnpm typecheck"),
    );
  });

  describe("app-ci.yml's Storybook step, run as Actions runs it", () => {
    const gate = () => {
      const text = read(".github/workflows/app-ci.yml");
      return text.slice(text.indexOf("\n  gate:"), text.indexOf("\n  integration:"));
    };

    /** Runs the step in an app holding `scripts`, with a `pnpm` that records its arguments and exits `exit`. */
    function buildStorybook(scripts: Record<string, string>, exit = 0) {
      const dir = mkdtempSync(join(tmpdir(), "app-ci-storybook-"));
      try {
        writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts }));
        mkdirSync(join(dir, "bin"));
        writeFileSync(
          join(dir, "bin/pnpm"),
          `#!/bin/sh\necho "pnpm $*" >> pnpm.log\nexit ${exit}\n`,
          {
            mode: 0o755,
          },
        );
        const script = `PATH="${join(dir, "bin")}:$PATH"\n${runBlock(gate(), "Build Storybook", 10)}`;
        const result = runShell(script, {}, dir);
        let pnpm = "";
        try {
          pnpm = readFileSync(join(dir, "pnpm.log"), "utf8");
        } catch {}
        return { status: result.status, pnpm };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    it("builds every story when the app has a storybook:build script, so a broken story fails CI", () => {
      expect(buildStorybook({ "storybook:build": "storybook build" })).toEqual({
        status: 0,
        pnpm: "pnpm storybook:build\n",
      });
    });

    it("fails the job when the Storybook build fails", () => {
      expect(buildStorybook({ "storybook:build": "storybook build" }, 1).status).not.toBe(0);
    });

    it("runs storybook:build in an app with no such script, so CI says what the app lost", () => {
      expect(buildStorybook({ test: "vitest run" }).pnpm).toBe("pnpm storybook:build\n");
      expect(buildStorybook({ test: "vitest run" }, 1).status).not.toBe(0);
    });

    it("runs in the gate job, after the tests", () => {
      const text = gate();
      expect(text.indexOf("- name: Build Storybook")).toBeGreaterThan(
        text.indexOf("run: pnpm test"),
      );
    });
  });

  // One PR per stack release, made by copier-update. Renovate moving any of these on its own would put the package, the workflow and the template on different versions. Every app's required integration job runs on Postgres (TEST_DATABASE_URL); so must this repo.
  it("this repository's CI runs the tests on Postgres too, as part of ci-passed", () => {
    const text = read(".github/workflows/ci.yml");
    const job = text.slice(text.indexOf("\n  postgres:"), text.indexOf("\n  actionlint:"));
    expect(job).toMatch(/image: postgres:18/);
    expect(job).toMatch(/TEST_DATABASE_URL: postgres:\/\//);
    expect(job).toMatch(/run: pnpm test/);
    const gate = text.slice(text.indexOf("\n  ci-passed:"));
    expect(gate).toMatch(/needs:\s*\[[^\]]*\bpostgres\b[^\]]*\]/);
  });

  it("this repository's CI builds both examples' Storybook", () => {
    const text = read(".github/workflows/ci.yml");
    const job = text.slice(text.indexOf("\n  check:"), text.indexOf("\n  postgres:"));
    const build = job.indexOf("- run: pnpm -r build");
    expect(build).toBeGreaterThan(-1);
    for (const example of ["basic", "minimal"]) {
      const step = `- run: pnpm --dir examples/${example} storybook:build`;
      expect(job.indexOf(step), example).toBeGreaterThan(build);
    }
  });

  // An example's `stack sync` loads the workspace's packages from its package.json: its blocks and files can be written only once they are built and the example is linked. Before it, basic's `stack db:upgrade` generates its `connection` migration, as Copier's task does for a new app.
  it("this repository's CI and `pnpm example` build, render, install, upgrade basic's database, then sync both examples", () => {
    const order = [
      'pnpm --filter "./packages/**" build',
      "node scripts/render-example.mjs",
      "pnpm install",
      "pnpm --dir examples/basic exec stack db:upgrade",
      "pnpm --dir examples/basic exec stack sync",
      "pnpm --dir examples/minimal exec stack sync",
    ];
    const example = JSON.parse(read("package.json")).scripts.example as string;
    expect(example.split(" && ")).toEqual(order);

    const text = read(".github/workflows/ci.yml");
    const jobs = {
      check: text.slice(text.indexOf("\n  check:"), text.indexOf("\n  postgres:")),
      postgres: text.slice(text.indexOf("\n  postgres:"), text.indexOf("\n  actionlint:")),
    };
    for (const [name, job] of Object.entries(jobs)) {
      const runs = [...job.matchAll(/^ {6}- run: (.+)$/gm)].map((m) => m[1]);
      const at = runs.indexOf(order[0]);
      expect(runs.slice(at, at + 6), name).toEqual([
        order[0],
        order[1],
        "pnpm install --frozen-lockfile",
        order[3],
        order[4],
        order[5],
      ]);
      const next = name === "check" ? "pnpm lint" : "pnpm test";
      expect(runs.indexOf(next), name).toBeGreaterThan(at + 5);
    }
    expect(text).not.toContain("--no-blocks");
  });

  it("the template's renovate.json leaves the stack, its peers and stack-owned workflows alone", () => {
    const renovate = JSON.parse(read("template/renovate.json"));
    expect(renovate.customManagers ?? []).toEqual([]);
    const peers = Object.keys(JSON.parse(read("packages/stack/package.json")).peerDependencies);
    const off = renovate.packageRules.filter((r: { enabled?: boolean }) => r.enabled === false);
    const names = off.flatMap((r: { matchPackageNames?: string[] }) => r.matchPackageNames ?? []);
    expect(names).toEqual(expect.arrayContaining(["/^@wwchen\\/stack/", ...peers]));
    const files = off.flatMap((r: { matchFileNames?: string[] }) => r.matchFileNames ?? []);
    expect(files).toEqual(
      expect.arrayContaining([".github/workflows/ci.yml", ".github/workflows/copier-update.yml"]),
    );
  });

  it("copier-update does the whole upgrade, in order, and opens the PR with the bot token", () => {
    const text = read("template/.github/workflows/copier-update.yml");
    const at = (needle: string) => {
      const i = text.indexOf(needle);
      expect(i, needle).toBeGreaterThan(-1);
      return i;
    };
    const steps = [
      'pkg.dependencies["@wwchen/stack"] = version',
      "app-ci\\.yml@)v",
      "pnpm install --no-frozen-lockfile",
      "copier update --trust --defaults --vcs-ref",
      "pnpm exec stack sync",
      "gh pr create",
    ].map(at);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(text.slice(at("gh pr create"))).not.toContain("secrets.");
    expect(text.slice(at("- name: Open the PR"), at("gh pr create"))).toMatch(
      /GH_TOKEN: \$\{\{ secrets\.STACK_BOT_TOKEN \}\}/,
    );
  });

  describe("copier-update's Pick the release step, run as Actions runs it", () => {
    const step = () =>
      runBlock(read("template/.github/workflows/copier-update.yml"), "Pick the release", 10);

    /** Runs the step in an app on `current`, with an `npm` that answers `stack.requiresDeployed` with `required`. */
    function pick(opts: {
      current: string;
      required?: string;
      requested?: string;
      latest?: string;
    }) {
      const dir = mkdtempSync(join(tmpdir(), "copier-update-pick-"));
      try {
        writeFileSync(
          join(dir, "package.json"),
          JSON.stringify({ dependencies: { "@wwchen/stack": opts.current } }),
        );
        mkdirSync(join(dir, "bin"));
        writeFileSync(
          join(dir, "bin/npm"),
          `#!/bin/sh\ncase "$*" in\n  *stack.requiresDeployed*) echo '${opts.required ?? ""}' ;;\n  *) echo '${opts.latest ?? "0.9.0"}' ;;\nesac\n`,
          { mode: 0o755 },
        );
        const out = join(dir, "output");
        writeFileSync(out, "");
        const script = `PATH="${join(dir, "bin")}:$PATH"\n${step()}`;
        const result = runShell(
          script,
          { REQUESTED: opts.requested ?? "", GITHUB_OUTPUT: out },
          dir,
        );
        return { status: result.status, output: readFileSync(out, "utf8") };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    it("reads stack.requiresDeployed of the chosen release", () => {
      expect(step()).toContain("stack.requiresDeployed");
    });

    it("stops at the required release when the app is older than it", () => {
      const { status, output } = pick({
        current: "0.4.0",
        required: "0.6.0",
        requested: "0.9.0",
      });
      expect(status).toBe(0);
      expect(output).toContain("version=0.6.0\n");
      expect(output).toContain("wanted=0.9.0\n");
    });

    it("compares each part as a number, not as text", () => {
      const { output } = pick({
        current: "0.9.0",
        required: "0.10.0",
        requested: "0.11.0",
      });
      expect(output).toContain("version=0.10.0\n");
    });

    it("goes on to the chosen release when the app is on the required one, or newer", () => {
      for (const current of ["0.6.0", "0.7.3", "1.0.0"]) {
        const { output } = pick({
          current,
          required: "0.6.0",
          requested: "0.9.0",
        });
        expect(output, current).toContain("version=0.9.0\n");
        expect(output, current).toContain("wanted=0.9.0\n");
      }
    });

    it("does not stop when the release requires nothing, or something that is not a version", () => {
      for (const required of ["", "latest", "0.6", "^0.6.0"]) {
        const { status, output } = pick({
          current: "0.4.0",
          required,
          requested: "0.9.0",
        });
        expect(status, required).toBe(0);
        expect(output, required).toContain("version=0.9.0\n");
      }
    });

    it("does not stop when the app's own version is not a plain X.Y.Z", () => {
      for (const current of ["workspace:*", "^0.4.0", "0.4.0-rc.1"]) {
        const { output } = pick({
          current,
          required: "0.6.0",
          requested: "0.9.0",
        });
        expect(output, current).toContain("version=0.9.0\n");
      }
    });

    it("does not stop at a release that is not older than the one chosen", () => {
      const { output } = pick({
        current: "0.4.0",
        required: "0.9.0",
        requested: "0.9.0",
      });
      expect(output).toContain("version=0.9.0\n");
    });

    it("takes the latest release when none is requested", () => {
      const { output } = pick({
        current: "0.4.0",
        required: "0.6.0",
        latest: "0.8.0",
      });
      expect(output).toContain("version=0.6.0\n");
      expect(output).toContain("wanted=0.8.0\n");
    });

    it("still refuses a requested version that is not X.Y.Z", () => {
      expect(pick({ current: "0.4.0", requested: "latest" }).status).not.toBe(0);
    });
  });

  describe("copier-update's Bump step, run as Actions runs it", () => {
    const REF = "wwchen/bootstrap-stack/.github/workflows/app-ci.yml";

    /** Runs the step in an app with `dependencies` and `devDependencies` and a ci.yml holding `ci`, with an `npm` that answers each package's peers from `peers` (by package name; a package it does not list has none, and npm prints nothing for it) and a `git` and `pnpm` that do nothing. */
    function runBump(
      app: {
        dependencies: Record<string, string>;
        devDependencies?: Record<string, string>;
        ci?: string;
      },
      peers: Record<string, Record<string, string>> = {},
    ) {
      const dir = mkdtempSync(join(tmpdir(), "copier-update-bump-"));
      try {
        const { ci = "", ...manifest } = app;
        writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
        mkdirSync(join(dir, ".github/workflows"), { recursive: true });
        writeFileSync(join(dir, ".github/workflows/ci.yml"), ci);
        mkdirSync(join(dir, "bin"));
        writeFileSync(join(dir, "peers.json"), JSON.stringify(peers));
        // `npm view <name>@<version> peerDependencies --json`
        writeFileSync(
          join(dir, "bin/npm"),
          `#!/bin/sh\nexec node -e 'const peers = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2].replace(/@[^@]*$/, "")]; if (peers) console.log(JSON.stringify(peers));' "${join(dir, "peers.json")}" "$2"\n`,
          { mode: 0o755 },
        );
        for (const name of ["git", "pnpm"]) {
          writeFileSync(join(dir, "bin", name), "#!/bin/sh\n", { mode: 0o755 });
        }
        const step = runBlock(
          read("template/.github/workflows/copier-update.yml"),
          "Bump the package, its peers and the workflow ref",
          10,
        );
        const result = runShell(
          `PATH="${join(dir, "bin")}:$PATH"\n${step}`,
          { VERSION: "0.9.0", RUNNER_TEMP: dir },
          dir,
        );
        const manifestAfter = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
        return {
          result,
          dependencies: manifestAfter.dependencies,
          devDependencies: manifestAfter.devDependencies,
          ci: readFileSync(join(dir, ".github/workflows/ci.yml"), "utf8"),
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    /** `runBump` for a run that must succeed. */
    function bump(
      dependencies: Record<string, string>,
      peers: Record<string, Record<string, string>> = {},
      more: { devDependencies?: Record<string, string>; ci?: string } = {},
    ) {
      const run = runBump({ dependencies, ...more }, peers);
      expect(run.result.status, run.result.stderr).toBe(0);
      return run;
    }

    it("moves the stack and the suite's other packages to the release together, and the peers to the versions it names", () => {
      expect(
        bump(
          {
            "@wwchen/stack": "0.6.3",
            "@wwchen/stack-auth": "0.6.3",
            "@wwchen/stack-notify": "0.6.3",
            "@wwchen/other": "1.0.0",
            next: "16.0.0",
            zod: "4.0.0",
          },
          { "@wwchen/stack": { next: "16.4.6" } },
        ).dependencies,
      ).toEqual({
        "@wwchen/stack": "0.9.0",
        "@wwchen/stack-auth": "0.9.0",
        "@wwchen/stack-notify": "0.9.0",
        "@wwchen/other": "1.0.0",
        next: "16.4.6",
        zod: "4.0.0",
      });
    });

    it("adds none of the suite's packages to an app without them: stack-upgrade does", () => {
      expect(bump({ "@wwchen/stack": "0.6.3" }).dependencies).toEqual({ "@wwchen/stack": "0.9.0" });
    });

    // The database's tool peers (drizzle-kit, PGlite) are @wwchen/stack-db's, not the stack's: they move with a release only when the step reads the peers of every package the app lists.
    it("moves a peer only a package of the suite names, in dependencies or devDependencies, to the version that package names", () => {
      const run = bump(
        { "@wwchen/stack": "0.6.3", "@wwchen/stack-db": "0.6.3", "drizzle-orm": "0.40.0" },
        {
          "@wwchen/stack": { next: "16.4.6", "drizzle-orm": "0.45.2" },
          "@wwchen/stack-db": { "drizzle-kit": "0.31.9", "@electric-sql/pglite": "0.4.5" },
        },
        {
          devDependencies: {
            "drizzle-kit": "0.30.0",
            "@electric-sql/pglite": "0.3.0",
            "@wwchen/stack-infra": "0.6.3",
            vitest: "4.0.0",
          },
        },
      );
      expect(run.dependencies).toEqual({
        "@wwchen/stack": "0.9.0",
        "@wwchen/stack-db": "0.9.0",
        "drizzle-orm": "0.45.2",
      });
      expect(run.devDependencies).toEqual({
        "drizzle-kit": "0.31.9",
        "@electric-sql/pglite": "0.4.5",
        "@wwchen/stack-infra": "0.9.0",
        vitest: "4.0.0",
      });
    });

    it("takes a peer two packages name at one version", () => {
      const run = bump(
        { "@wwchen/stack": "0.6.3", "@wwchen/stack-db": "0.6.3", "drizzle-orm": "0.40.0" },
        {
          "@wwchen/stack": { "drizzle-orm": "0.45.2" },
          "@wwchen/stack-db": { "drizzle-orm": "0.45.2" },
        },
      );
      expect(run.dependencies["drizzle-orm"]).toBe("0.45.2");
    });

    it("fails, naming both packages and both versions, when two packages name a peer at different versions", () => {
      const { result } = runBump(
        { dependencies: { "@wwchen/stack": "0.6.3", "@wwchen/stack-db": "0.6.3" } },
        {
          "@wwchen/stack": { "drizzle-orm": "0.45.2" },
          "@wwchen/stack-db": { "drizzle-orm": "0.46.0" },
        },
      );
      expect(result.status).not.toBe(0);
      for (const text of ["drizzle-orm", "@wwchen/stack", "@wwchen/stack-db", "0.45.2", "0.46.0"]) {
        expect(result.stderr).toContain(text);
      }
    });

    it("points every app-ci ref in the app's ci.yml at the release, with no GNU-only sed", () => {
      const ci = [
        "jobs:",
        "  one:",
        `    uses: ${REF}@v0.6.3`,
        "  two:",
        `    uses: ${REF}@v0.6.3`,
        "    with: { note: other/repo/.github/workflows/app-ci.yml@v0.6.3 }",
        "",
      ].join("\n");
      expect(bump({ "@wwchen/stack": "0.6.3" }, {}, { ci }).ci).toBe(
        ci.replaceAll(`${REF}@v0.6.3`, `${REF}@v0.9.0`),
      );
      const step = runBlock(
        read("template/.github/workflows/copier-update.yml"),
        "Bump the package, its peers and the workflow ref",
        10,
      );
      expect(step).not.toMatch(/\bsed\b/);
    });
  });

  it("copier-update says on the PR that it stopped, and why", () => {
    const text = read("template/.github/workflows/copier-update.yml");
    const open = text.slice(text.indexOf("- name: Open the PR"));
    expect(open).toMatch(/WANTED: \$\{\{ steps\.release\.outputs\.wanted \}\}/);
    expect(open).toContain("requires it deployed first");
    expect(open).toContain("follows on the next run");
  });

  it("copier-update lists in the PR what stack-upgrade leaves to change by hand", () => {
    const text = read("template/.github/workflows/copier-update.yml");
    const file = String.raw`\$\{\{ runner\.temp \}\}/stack-upgrade-todo\.txt`;
    const update = text.slice(text.indexOf("- name: Update from the template"));
    expect(update.slice(0, update.indexOf("copier update"))).toMatch(
      new RegExp(`STACK_UPGRADE_TODO_FILE: ${file}`),
    );
    const open = text.slice(text.indexOf("- name: Open the PR"));
    expect(open).toMatch(new RegExp(`TODO_FILE: ${file}`));
    const body = open.slice(open.indexOf('if [ -s "$TODO_FILE" ]'), open.indexOf("gh pr create"));
    expect(body).toContain('"$TODO_FILE"');
  });

  it("copier-update flags Copier conflicts: a draft PR and a failed run", () => {
    const text = read("template/.github/workflows/copier-update.yml");
    expect(text).toContain("git ls-files '*.rej'");
    expect(text).toContain("git grep -l -e '^<<<<<<< '");
    expect(text).toContain("create+=(--draft)");
    expect(text).toMatch(/Copier left conflicts in:[\s\S]*exit 1/);
  });

  it("release-please keeps one version for the packages, template and workflows", () => {
    const config = JSON.parse(read("release-please-config.json"));
    const manifest = JSON.parse(read(".release-please-manifest.json"));
    const pkg = config.packages["."];
    expect(pkg["include-component-in-tag"]).toBe(false);
    const extra = pkg["extra-files"].map((f: string | { path: string }) =>
      typeof f === "string" ? f : f.path,
    );
    expect(extra).toContain("copier.yml");
    for (const name of releasedInOrder) {
      expect(pkg["extra-files"]).toContainEqual({
        type: "json",
        path: `packages/${name}/package.json`,
        jsonpath: "$.version",
      });
      expect(manifest["."]).toBe(JSON.parse(read(`packages/${name}/package.json`)).version);
    }
  });

  it("releases every package under packages/, each after the suite's packages it depends on or peers on", () => {
    const dirs = readdirSync(fileURLToPath(new URL("packages/", repoRoot))).sort();
    expect([...releasedInOrder].sort()).toEqual(dirs);
    for (const [i, name] of releasedInOrder.entries()) {
      const pkg = JSON.parse(read(`packages/${name}/package.json`));
      expect(pkg.name).toBe(npmName(name));
      const needs = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies }).filter(
        (dep) => dep === "@wwchen/stack" || dep.startsWith("@wwchen/stack-"),
      );
      const before = releasedInOrder.slice(0, i).map(npmName);
      for (const dep of needs) expect(before, `${name} needs ${dep}`).toContain(dep);
    }
  });

  it("the publish job checks and publishes the packages in release order", () => {
    const publish = read(".github/workflows/release.yml").split("\n  publish:")[1] ?? "";
    const loops = [...publish.matchAll(/for name in ([^;]+); do/g)].map((m) => m[1]);
    expect(loops).toEqual([releasedInOrder.join(" "), releasedInOrder.join(" ")]);
  });

  it("before 1.0, a breaking change bumps the minor version, not to 1.0.0", () => {
    const pkg = JSON.parse(read("release-please-config.json")).packages["."];
    expect(pkg["bump-minor-pre-major"]).toBe(true);
  });

  it.each(releasedInOrder)(
    "packages/%s declares the repository npm provenance checks against",
    (name) => {
      const pkg = JSON.parse(read(`packages/${name}/package.json`));
      expect(pkg.repository).toEqual({
        type: "git",
        url: "git+https://github.com/wwchen/bootstrap-stack.git",
        directory: `packages/${name}`,
      });
    },
  );

  it("publishes the release's own tag, never the commit the run started from", () => {
    const workflow = read(".github/workflows/release.yml");
    const publish = workflow.split("\n  publish:")[1] ?? "";
    // A re-run of an older run publishes that commit's version otherwise (0.2.1 was tagged but npm refused a second 0.2.0).
    expect(publish).toMatch(/ref: refs\/tags\/\$\{\{ env\.TAG \}\}/);
    expect(publish).toMatch(/needs\.release-please\.outputs\.tag_name/);
    expect(publish).toMatch(/refusing to publish/);
    expect(workflow).toMatch(/tag_name: \$\{\{ steps\.release\.outputs\.tag_name \}\}/);
  });

  it("can publish an existing release tag by hand, and only a vX.Y.Z tag", () => {
    const workflow = read(".github/workflows/release.yml");
    expect(workflow).toMatch(/workflow_dispatch:\n\s+inputs:\n\s+tag:/);
    const publish = workflow.split("\n  publish:")[1] ?? "";
    expect(publish).toContain("github.event_name == 'workflow_dispatch'");
    expect(publish).toContain("^v[0-9]+\\.[0-9]+\\.[0-9]+$");
    // The input reaches the shell only through the TAG variable, never interpolated into a script.
    expect(publish.split("steps:")[1] ?? "").not.toContain("inputs.tag");
  });

  it("runs one release at a time, in push order", () => {
    const workflow = read(".github/workflows/release.yml");
    expect(workflow).toMatch(/concurrency:\n\s+group: release\n\s+cancel-in-progress: false/);
  });

  describe("the publish job's guards, run as Actions runs them", () => {
    const publish = () => read(".github/workflows/release.yml").split("\n  publish:")[1] ?? "";

    it("accepts only a vX.Y.Z tag", () => {
      const script = runBlock(publish(), "Check the tag", 10);
      for (const tag of ["v0.2.1", "v10.20.300"]) {
        expect(runShell(script, { TAG: tag }).status, tag).toBe(0);
      }
      for (const tag of ["", "0.2.1", "v0.2", "v0.2.1-rc.1", "v0.2.1; echo pwned", "main"]) {
        const result = runShell(script, { TAG: tag });
        expect(result.status, tag).not.toBe(0);
        expect(result.stdout).not.toMatch(/^pwned$/m);
      }
    });

    it("refuses to publish when any package's version is not the tag's", () => {
      const script = runBlock(publish(), "The tag carries its own version", 10);
      const dir = mkdtempSync(join(tmpdir(), "release-version-"));
      const write = (name: string, version: string) => {
        mkdirSync(join(dir, "packages", name), { recursive: true });
        writeFileSync(join(dir, "packages", name, "package.json"), JSON.stringify({ version }));
      };
      try {
        for (const name of releasedInOrder) write(name, "0.2.1");
        expect(runShell(script, { TAG: "v0.2.1" }, dir).status).toBe(0);
        expect(runShell(script, { TAG: "v0.2.2" }, dir).status).not.toBe(0);
        for (const name of releasedInOrder) {
          write(name, "0.2.2");
          const result = runShell(script, { TAG: "v0.2.1" }, dir);
          expect(result.status, name).not.toBe(0);
          expect(result.stdout, name).toContain(`packages/${name}/package.json says v0.2.2`);
          write(name, "0.2.1");
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  it("the publish job builds and tests every package, with provenance through trusted publishing", () => {
    const publish = read(".github/workflows/release.yml").split("\n  publish:")[1] ?? "";
    expect(publish).toMatch(/id-token: write/);
    expect(publish).toMatch(/- run: pnpm -r build\n/);
    expect(publish).toMatch(/- run: pnpm -r test\n/);
    expect(publish.indexOf("pnpm -r test")).toBeLessThan(publish.indexOf("- name: Publish"));
  });

  // The examples are rendered, never committed: the stack's example test and the upgrade's suite tests read and typecheck them, so the publish job renders, links and syncs them before it tests, with ci.yml's own steps.
  it("the publish job renders the examples before it tests, with ci.yml's steps", () => {
    const publish = read(".github/workflows/release.yml").split("\n  publish:")[1] ?? "";
    const ci = read(".github/workflows/ci.yml");
    const steps = [
      /- uses: astral-sh\/setup-uv@[0-9a-f]{40} # v[\d.]+\n/,
      /- run: node scripts\/render-example\.mjs\n/,
      /- run: pnpm install --frozen-lockfile\n/,
      /- run: pnpm --dir examples\/basic exec stack db:upgrade\n/,
      /- run: pnpm --dir examples\/basic exec stack sync\n/,
      /- run: pnpm --dir examples\/minimal exec stack sync\n/,
    ];
    const test = publish.indexOf("- run: pnpm -r test");
    let at = publish.indexOf("- run: pnpm -r build");
    expect(at).toBeGreaterThan(-1);
    for (const step of steps) {
      const line = publish.slice(at).match(step)?.[0];
      expect(line, String(step)).toBeDefined();
      // The same line, pin included, as ci.yml runs.
      expect(ci).toContain(line);
      at = publish.indexOf(line as string, at);
      expect(at).toBeLessThan(test);
    }
  });

  describe("the publish step, run as Actions runs it", () => {
    const script = () =>
      runBlock(read(".github/workflows/release.yml").split("\n  publish:")[1] ?? "", "Publish", 10);

    /** A checkout with the released packages at `version`, and `pnpm` and `npm` stand-ins that log each call. */
    function checkout(version: string) {
      const dir = mkdtempSync(join(tmpdir(), "release-publish-"));
      for (const name of releasedInOrder) {
        mkdirSync(join(dir, "packages", name), { recursive: true });
        writeFileSync(
          join(dir, "packages", name, "package.json"),
          JSON.stringify({ name: npmName(name), version }),
        );
      }
      const bin = join(dir, "bin");
      mkdirSync(bin);
      // pnpm pack: writes the tarball into --pack-destination and reports it as `pnpm pack --json` does.
      writeFileSync(
        join(bin, "pnpm"),
        `#!/bin/sh
echo "pnpm $* in $(basename "$(dirname "$PWD")")/$(basename "$PWD")" >> "$LOG"
[ "$1" = pack ] || exit 0
while [ $# -gt 0 ]; do [ "$1" = --pack-destination ] && dest="$2"; shift; done
file="$dest/$(node -p "require('./package.json').name.slice(1).replace('/', '-') + '-' + require('./package.json').version").tgz"
: > "$file"
printf '{"name": "x", "filename": "%s"}\\n' "$file"
`,
        { mode: 0o755 },
      );
      // npm view answers the version only when it is in PUBLISHED; an unknown package is a 404, as npm does.
      writeFileSync(
        join(bin, "npm"),
        `#!/bin/sh
echo "npm $*" >> "$LOG"
if [ "$1" = view ]; then
  case " $PUBLISHED " in *" $2 "*) echo "\${2##*@}" ;; *) echo "npm error code E404" >&2; exit 1 ;; esac
fi
[ "$1" = publish ] && [ "$FAIL_PUBLISH" != "" ] && case "$2" in *"$FAIL_PUBLISH"*) exit 1 ;; esac
exit 0
`,
        { mode: 0o755 },
      );
      const run = (env: Record<string, string> = {}) => {
        const log = join(dir, "calls.log");
        writeFileSync(log, "");
        const result = runShell(
          script(),
          {
            PATH: `${bin}:${process.env.PATH ?? ""}`,
            TMPDIR: dir,
            LOG: log,
            PUBLISHED: "",
            ...env,
          },
          dir,
        );
        return { ...result, calls: readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
      };
      return { dir, run };
    }

    it("packs each package with pnpm pack and publishes the tarball, in release order", () => {
      const { dir, run } = checkout("0.7.0");
      try {
        const result = run();
        expect(result.status, result.stderr).toBe(0);
        const packs = result.calls.filter((call) => call.startsWith("pnpm pack"));
        expect(packs.map((call) => call.split(" in ")[1])).toEqual([
          "packages/notify",
          "packages/stack",
          "packages/fe",
          "packages/db",
          "packages/auth",
          "packages/connections",
          "packages/infra",
          "packages/upgrade",
        ]);
        const publishes = result.calls.filter((call) => call.startsWith("npm publish"));
        expect(publishes).toHaveLength(8);
        const tarballs = [
          "stack-notify",
          "stack",
          "stack-fe",
          "stack-db",
          "stack-auth",
          "stack-connections",
          "stack-infra",
          "stack-upgrade",
        ].map((n) => `wwchen-${n}-0.7.0.tgz`);
        for (const [i, tarball] of tarballs.entries()) {
          const [, , path, ...flags] = publishes[i].split(" ");
          expect(path.endsWith(`/${tarball}`), path).toBe(true);
          expect(flags).toEqual(["--provenance", "--access", "public"]);
        }
        // Each is checked on npm before it is packed.
        const order = result.calls.map((call) => call.split(" ").slice(0, 3).join(" "));
        expect(order.filter((call) => !call.startsWith("npm publish"))).toEqual([
          "npm view @wwchen/stack-notify@0.7.0",
          "pnpm pack --pack-destination",
          "npm view @wwchen/stack@0.7.0",
          "pnpm pack --pack-destination",
          "npm view @wwchen/stack-fe@0.7.0",
          "pnpm pack --pack-destination",
          "npm view @wwchen/stack-db@0.7.0",
          "pnpm pack --pack-destination",
          "npm view @wwchen/stack-auth@0.7.0",
          "pnpm pack --pack-destination",
          "npm view @wwchen/stack-connections@0.7.0",
          "pnpm pack --pack-destination",
          "npm view @wwchen/stack-infra@0.7.0",
          "pnpm pack --pack-destination",
          "npm view @wwchen/stack-upgrade@0.7.0",
          "pnpm pack --pack-destination",
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("skips a package whose version npm already has, and publishes the rest", () => {
      const { dir, run } = checkout("0.7.0");
      try {
        const result = run({
          PUBLISHED:
            "@wwchen/stack-notify@0.7.0 @wwchen/stack@0.7.0 @wwchen/stack-fe@0.7.0 @wwchen/stack-db@0.7.0 @wwchen/stack-auth@0.7.0",
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain("@wwchen/stack-notify@0.7.0 is already on npm");
        expect(result.stdout).toContain("@wwchen/stack@0.7.0 is already on npm");
        expect(result.stdout).toContain("@wwchen/stack-fe@0.7.0 is already on npm");
        expect(result.stdout).toContain("@wwchen/stack-db@0.7.0 is already on npm");
        expect(result.stdout).toContain("@wwchen/stack-auth@0.7.0 is already on npm");
        const packs = result.calls.filter((call) => call.startsWith("pnpm pack"));
        expect(packs.map((call) => call.split(" in ")[1])).toEqual([
          "packages/connections",
          "packages/infra",
          "packages/upgrade",
        ]);
        const publishes = result.calls.filter((call) => call.startsWith("npm publish"));
        expect(publishes).toHaveLength(3);
        expect(publishes[0]).toContain("wwchen-stack-connections-0.7.0.tgz");
        expect(publishes[1]).toContain("wwchen-stack-infra-0.7.0.tgz");
        expect(publishes[2]).toContain("wwchen-stack-upgrade-0.7.0.tgz");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("stops at the first publish that fails, so a dependent is never published without it", () => {
      const { dir, run } = checkout("0.7.0");
      try {
        const result = run({ FAIL_PUBLISH: "wwchen-stack-0.7.0" });
        expect(result.status).not.toBe(0);
        const publishes = result.calls.filter((call) => call.startsWith("npm publish"));
        expect(publishes).toHaveLength(2);
        expect(publishes[1]).toContain("wwchen-stack-0.7.0.tgz");
        expect(publishes.join("\n")).not.toContain("wwchen-stack-db-");
        expect(publishes.join("\n")).not.toContain("wwchen-stack-auth-");
        expect(publishes.join("\n")).not.toContain("wwchen-stack-infra-");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe("PR titles", () => {
    const checkTitle = (title: string) =>
      runShell(runBlock(read(".github/workflows/pr-title.yml"), "Check the title", 10), {
        TITLE: title,
      });

    // A squash merge commits the title as main's one commit, which is all release-please reads.
    it("accepts conventional-commit titles, release-please's own included", () => {
      for (const title of [
        "fix(release): publish the release's tag",
        "feat!: drop Node 22",
        "chore(main): release 0.2.2",
        "feat(template): HEAD on the cron route",
      ]) {
        expect(checkTitle(title).status, title).toBe(0);
      }
    });

    it("refuses anything else, without running the title", () => {
      for (const title of [
        "Lessons from moving two apps",
        // A type must open the title, not merely appear in it.
        "WIP fix: something",
        "fix:missing space",
        "Feat: x",
        "",
        "$(echo pwned)",
      ]) {
        const result = checkTitle(title);
        expect(result.status, title).not.toBe(0);
        expect(result.stdout + result.stderr).not.toMatch(/^pwned$/m);
      }
    });
  });

  it("Dependabot moves action SHAs in the repo and template together, and npm only for security", () => {
    const config = read(".github/dependabot.yml");
    const actions =
      config.split("package-ecosystem: github-actions")[1]?.split("package-ecosystem:")[0] ?? "";
    for (const dir of ['"/"', '"/template"']) expect(actions).toContain(dir);
    expect(actions).not.toContain("examples");
    expect(actions).toMatch(/groups:\n\s+actions:\n\s+patterns: \["\*"\]/);
    expect(actions).toMatch(/prefix: ci/);
    const npm = config.split("package-ecosystem: npm")[1] ?? "";
    expect(npm).toMatch(/open-pull-requests-limit: 0/);
    expect(npm).toMatch(/prefix: fix\n\s+include: scope/);
  });

  it("the release-please job may manage labels", () => {
    const job = read(".github/workflows/release.yml").split("\n  publish:")[0];
    expect(job).toMatch(/issues:\s*write/);
  });

  // copier.yml has `_tasks`, which Copier runs only with --trust; Copier is pinned as CI pins it.
  it.each(["README.md", "docs/runbook.md"])(
    "%s's copier copy trusts the tasks and pins Copier",
    (file) => {
      const lines = read(file)
        .split("\n")
        .filter((line) => /copier copy/.test(line) && !line.startsWith("#"));
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line).toContain(
          "uvx --from copier==9.19.1 copier copy --trust gh:wwchen/bootstrap-stack",
        );
      }
    },
  );

  it("every workflow file in the repo is covered by the pin check", () => {
    const onDisk = readdirSync(fileURLToPath(new URL(".github/workflows", repoRoot)));
    for (const name of onDisk) expect(workflows).toContain(`.github/workflows/${name}`);
  });
});
