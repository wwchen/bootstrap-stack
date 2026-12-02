import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, repoRoot)), "utf8");

const workflows = [
  ".github/workflows/ci.yml",
  ".github/workflows/app-ci.yml",
  ".github/workflows/release.yml",
  "template/.github/workflows/copier-update.yml",
];

/** Every `uses:` line that names an action. */
function usesRefs(text: string): string[] {
  return [...text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map((m) => m[1]);
}

describe("workflows", () => {
  it.each(workflows)("%s pins every action to a 40-hex commit SHA", (file) => {
    const refs = usesRefs(read(file));
    expect(refs.length).toBeGreaterThan(0);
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
    expect(text).toMatch(/stack sync-blocks --check/);
  });

  // R30: one PR per stack release, made by copier-update. Renovate moving any of these on its
  // own would put the package, the workflow and the template on different versions.
  // Every app's required integration job runs on Postgres (TEST_DATABASE_URL); so must this repo.
  it("this repository's CI runs the tests on Postgres too, as part of ci-passed", () => {
    const text = read(".github/workflows/ci.yml");
    const job = text.slice(text.indexOf("\n  postgres:"), text.indexOf("\n  actionlint:"));
    expect(job).toMatch(/image: postgres:18/);
    expect(job).toMatch(/TEST_DATABASE_URL: postgres:\/\//);
    expect(job).toMatch(/run: pnpm test/);
    const gate = text.slice(text.indexOf("\n  ci-passed:"));
    expect(gate).toMatch(/needs:\s*\[[^\]]*\bpostgres\b[^\]]*\]/);
  });

  it("the template's renovate.json leaves the stack, its peers and stack-owned workflows alone", () => {
    const renovate = JSON.parse(read("template/renovate.json"));
    expect(renovate.customManagers ?? []).toEqual([]);
    const peers = Object.keys(JSON.parse(read("packages/stack/package.json")).peerDependencies);
    const off = renovate.packageRules.filter((r: { enabled?: boolean }) => r.enabled === false);
    const names = off.flatMap((r: { matchPackageNames?: string[] }) => r.matchPackageNames ?? []);
    expect(names).toEqual(expect.arrayContaining(["@wwchen/stack", ...peers]));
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
      "pnpm exec stack sync-blocks",
      "gh pr create",
    ].map(at);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(text.slice(at("gh pr create"))).not.toContain("secrets.");
    expect(text.slice(at("- name: Open the PR"), at("gh pr create"))).toMatch(
      /GH_TOKEN: \$\{\{ secrets\.STACK_BOT_TOKEN \}\}/,
    );
  });

  it("copier-update flags Copier conflicts: a draft PR and a failed run", () => {
    const text = read("template/.github/workflows/copier-update.yml");
    expect(text).toContain("git ls-files '*.rej'");
    expect(text).toContain("git grep -l -e '^<<<<<<< '");
    expect(text).toContain("create+=(--draft)");
    expect(text).toMatch(/Copier left conflicts in:[\s\S]*exit 1/);
  });

  it("release-please keeps one version for the package, template and workflows", () => {
    const config = JSON.parse(read("release-please-config.json"));
    const manifest = JSON.parse(read(".release-please-manifest.json"));
    const pkg = config.packages["."];
    expect(pkg["include-component-in-tag"]).toBe(false);
    const extra = pkg["extra-files"].map((f: string | { path: string }) =>
      typeof f === "string" ? f : f.path,
    );
    expect(extra).toContain("copier.yml");
    expect(extra).toContain("packages/stack/package.json");
    expect(manifest["."]).toBe(JSON.parse(read("packages/stack/package.json")).version);
  });

  it("before 1.0, a breaking change bumps the minor version, not to 1.0.0", () => {
    const pkg = JSON.parse(read("release-please-config.json")).packages["."];
    expect(pkg["bump-minor-pre-major"]).toBe(true);
  });

  it("the package declares the repository npm provenance checks against", () => {
    const pkg = JSON.parse(read("packages/stack/package.json"));
    expect(pkg.repository).toEqual({
      type: "git",
      url: "git+https://github.com/wwchen/bootstrap-stack.git",
      directory: "packages/stack",
    });
  });

  it("publishes the release's own tag, never the commit the run started from", () => {
    const workflow = read(".github/workflows/release.yml");
    const publish = workflow.split("\n  publish:")[1] ?? "";
    // A re-run of an older run publishes that commit's version otherwise (0.2.1 was tagged but
    // npm refused a second 0.2.0).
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
