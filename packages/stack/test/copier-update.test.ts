// The template's copier-update workflow, run for real where it can be: a step's `run:` script is
// taken from the YAML and executed with bash as GitHub runs it (`bash -eo pipefail`), against
// local git repositories and a fake `gh`.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

const TOKEN = "ghs_test-token";
const BOT = "41898282+github-actions[bot]@users.noreply.github.com";
const BRANCH = "stack/v1.2.3";

/**
 * An app repository mid-run. `origin` is GitHub as the checkout left it, without credentials: here
 * a read-only mirror (`anon.git`). The token URL reaches the real repository (`remote.git`); git's
 * `insteadOf` maps both, so nothing leaves the machine. The work tree has this run's commit on top
 * of main, made as the bot, as the earlier steps leave it.
 */
function appRepo(opts: { pushed?: "bot" | "hand"; prExists?: boolean; comments?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "copier-update-"));
  const remote = join(dir, "remote.git");
  const anon = join(dir, "anon.git");
  const work = join(dir, "work");
  const bin = join(dir, "bin");
  const gitconfig = join(dir, "gitconfig");
  writeFileSync(
    gitconfig,
    [
      "[init]\n\tdefaultBranch = main",
      `[url "${remote}"]\n\tinsteadOf = https://x-access-token:${TOKEN}@github.com/o/r.git`,
      `[url "${anon}"]\n\tinsteadOf = https://github.com/o/r.git`,
      "",
    ].join("\n"),
  );
  const env: Record<string, string> = {
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GH_LOG: join(dir, "gh.log"),
    GH_COMMENTS: opts.comments ?? "",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env: { ...process.env, ...env }, encoding: "utf8" }).trim();
  const commit = (cwd: string, file: string, email: string) => {
    writeFileSync(join(cwd, file), file);
    git(cwd, "add", file);
    git(cwd, "-c", "user.name=someone", "-c", `user.email=${email}`, "commit", "-qm", file);
  };

  git(dir, "init", "-q", "--bare", remote);
  git(dir, "clone", "-q", remote, join(dir, "seed"));
  commit(join(dir, "seed"), "README.md", "dev@example.com");
  git(join(dir, "seed"), "push", "-q", "origin", "main");
  if (opts.pushed) {
    // An earlier run's branch: its own commit, plus a person's fix when `hand`.
    git(join(dir, "seed"), "switch", "-qc", BRANCH);
    commit(join(dir, "seed"), "old-bump.txt", BOT);
    if (opts.pushed === "hand") commit(join(dir, "seed"), "hand-fix.txt", "dev@example.com");
    git(join(dir, "seed"), "push", "-q", "origin", BRANCH);
  }
  git(dir, "clone", "-q", "--bare", remote, anon);
  git(dir, "clone", "-q", "https://github.com/o/r.git", work);
  git(work, "config", "user.name", "github-actions[bot]");
  git(work, "config", "user.email", BOT);
  commit(work, "bump.txt", BOT);

  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh
echo "gh $*" >> "$GH_LOG"
case "$1 $2" in
  "pr view")
    ${opts.prExists ? "" : "exit 1"}
    case "$*" in *--json*) printf '%s\\n' "$GH_COMMENTS" ;; esac ;;
esac
exit 0
`,
  );
  chmodSync(join(bin, "gh"), 0o755);

  const run = (extra: Record<string, string> = {}) =>
    runStep("Open the PR", work, {
      ...env,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      GH_TOKEN: TOKEN,
      VERSION: "1.2.3",
      GITHUB_REPOSITORY: "o/r",
      GITHUB_REF_NAME: "main",
      ...extra,
    });
  const ref = (repo: string, name: string) =>
    spawnSync("git", ["--git-dir", repo, "rev-parse", "--verify", "-q", name], {
      encoding: "utf8",
    }).stdout.trim();
  const ghLog = () => {
    try {
      return readFileSync(env.GH_LOG as string, "utf8");
    } catch {
      return "";
    }
  };
  const ghCalls = () => ghLog().trim().split("\n");
  const head = () => git(work, "rev-parse", "HEAD");
  return { dir, work, remote, anon, run, ref, ghLog, ghCalls, head };
}

describe("copier-update: the bot token stays out of reach", () => {
  it("is not persisted by the checkout, and is given to the push step only", () => {
    const checkout = workflow.slice(
      workflow.indexOf("actions/checkout@"),
      workflow.indexOf("actions/setup-node@"),
    );
    expect(checkout).toMatch(/persist-credentials: false/);
    expect(checkout).not.toMatch(/token:/);
    const steps = workflow.split(/\n(?= {6}- (?:name|uses): )/);
    const holders = steps.filter((step) => step.includes("secrets.STACK_BOT_TOKEN"));
    expect(holders.map((step) => step.match(/- name: (.*)/)?.[1])).toEqual([
      "Require STACK_BOT_TOKEN",
      "Open the PR",
    ]);
    // The token is in this step's env only, and the step itself runs no installed or template code.
    // (Earlier steps of the job still run first on the same machine; see the workflow's header.)
    const tools = /(^|\$\(|&&|\|\||;)\s*(pnpm|npm|npx|node|copier|stack)\s/m;
    expect(stepScript("Open the PR")).not.toMatch(tools);
    expect(stepScript("Update from the template")).toMatch(tools);
  });

  it("pushes through the token URL and leaves no credential in .git/config", () => {
    const repo = appRepo();
    const result = repo.run();
    expect(result.code, result.out).toBe(0);
    expect(repo.ref(repo.remote, `refs/heads/${BRANCH}`)).toBe(repo.head());
    expect(repo.ref(repo.anon, `refs/heads/${BRANCH}`)).toBe("");
    expect(readFileSync(join(repo.work, ".git", "config"), "utf8")).not.toContain(TOKEN);
    expect(repo.ghCalls().some((call) => call.startsWith("gh pr create"))).toBe(true);
  });
});

// An app's git hooks (husky's core.hooksPath, lefthook's .git/hooks) are its own code: run with
// GH_TOKEN in the env, and the token URL as pre-push's $2, they would see the token.
describe("copier-update: the app's git hooks never run with the token", () => {
  const HOOKS = [
    "pre-commit",
    "commit-msg",
    "post-commit",
    "post-checkout",
    "pre-push",
    "reference-transaction",
  ];

  it.each(["husky", "lefthook"])("runs none of them, %s-style", (style) => {
    const repo = appRepo();
    const log = join(repo.dir, "hooks.log");
    const hooks = style === "husky" ? join(repo.work, ".husky") : join(repo.work, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    for (const hook of HOOKS) {
      writeFileSync(
        join(hooks, hook),
        `#!/bin/sh\necho "${hook} $* GH_TOKEN=$GH_TOKEN" >> "${log}"\n`,
      );
      chmodSync(join(hooks, hook), 0o755);
    }
    if (style === "husky") {
      execFileSync("git", ["config", "core.hooksPath", ".husky"], { cwd: repo.work });
    }
    // Something for the step to commit, so the commit hooks have their chance too.
    writeFileSync(join(repo.work, "template-change.txt"), "x");

    const result = repo.run();
    expect(result.code, result.out).toBe(0);
    expect(repo.ref(repo.remote, `refs/heads/${BRANCH}`)).toBe(repo.head());
    let ran = "";
    try {
      ran = readFileSync(log, "utf8");
    } catch {}
    expect(ran).toBe("");
  });
});

// A weekly re-run must not throw away what a person pushed to the PR (conflict fixes, say).
describe("copier-update: re-running on a branch that is already out", () => {
  const pushedTip = (repo: ReturnType<typeof appRepo>) =>
    repo.ref(repo.remote, `refs/heads/${BRANCH}`);

  it("never force-pushes blind: an update is leased to the tip it checked", () => {
    expect(workflow).not.toMatch(/git push --force(?!-with-lease)/);
    expect(stepScript("Open the PR")).toMatch(/--force-with-lease=/);
  });

  it("updates a branch that holds only its own commits", () => {
    const repo = appRepo({ pushed: "bot", prExists: true });
    const result = repo.run();
    expect(result.code, result.out).toBe(0);
    expect(pushedTip(repo)).toBe(repo.head());
    expect(repo.ghCalls().some((call) => call.startsWith("gh pr create"))).toBe(false);
  });

  it("leaves a branch with someone else's commits alone, and says so on the PR once", () => {
    const repo = appRepo({ pushed: "hand", prExists: true });
    const before = pushedTip(repo);
    const first = repo.run();
    expect(first.code, first.out).toBe(0);
    expect(pushedTip(repo)).toBe(before);
    const comments = repo.ghCalls().filter((call) => call.startsWith(`gh pr comment ${BRANCH}`));
    expect(comments).toHaveLength(1);
    const marker = repo.ghLog().match(/<!-- copier-update: [^>]* -->/)?.[0];
    expect(marker).toContain(before);

    // The next week: the PR already carries the note, so there is no second one.
    const second = repo.run({ GH_COMMENTS: `some text\n${marker}` });
    expect(second.code, second.out).toBe(0);
    expect(pushedTip(repo)).toBe(before);
    expect(repo.ghCalls().filter((call) => call.startsWith("gh pr comment"))).toHaveLength(1);
  });

  it("turns an open PR back into a draft when the update has conflicts", () => {
    const repo = appRepo({ pushed: "bot", prExists: true });
    writeFileSync(join(repo.work, "package.json.rej"), "conflict");
    const result = repo.run();
    expect(result.code).not.toBe(0);
    expect(result.out).toContain("package.json.rej");
    expect(pushedTip(repo)).toBe(repo.head());
    expect(repo.ghCalls()).toContain(`gh pr ready ${BRANCH} --undo`);
  });
});
