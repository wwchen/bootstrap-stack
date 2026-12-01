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

  it("the template's renovate.json groups the stack with its workflow ref", () => {
    const renovate = JSON.parse(read("template/renovate.json"));
    const rule = renovate.packageRules.find(
      (r: { groupName: string }) => r.groupName === "@wwchen/stack",
    );
    expect(rule.matchPackageNames).toContain("@wwchen/stack");
    const manager = renovate.customManagers[0];
    expect(manager.depNameTemplate).toBe("@wwchen/stack");
    expect(manager.matchStrings[0]).toContain("wwchen/bootstrap-stack");
    expect(manager.matchStrings[0]).toContain("app-ci");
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

  it("the package declares the repository npm provenance checks against", () => {
    const pkg = JSON.parse(read("packages/stack/package.json"));
    expect(pkg.repository).toEqual({
      type: "git",
      url: "git+https://github.com/wwchen/bootstrap-stack.git",
      directory: "packages/stack",
    });
  });

  it("the release-please job may manage labels", () => {
    const job = read(".github/workflows/release.yml").split("\n  publish:")[0];
    expect(job).toMatch(/issues:\s*write/);
  });

  it("every workflow file in the repo is covered by the pin check", () => {
    const onDisk = readdirSync(fileURLToPath(new URL(".github/workflows", repoRoot)));
    for (const name of onDisk) expect(workflows).toContain(`.github/workflows/${name}`);
  });
});
