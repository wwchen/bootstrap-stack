import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const text = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const rootPackageManager = (JSON.parse(text("../../../package.json")) as { packageManager: string })
  .packageManager;

const IGNORE_COMMAND =
  '[ -n "$VERCEL_GIT_PREVIOUS_SHA" ] && git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . ../src ../.storybook ../public ../package.json ../pnpm-lock.yaml ../next.config.ts ../next.config.app.ts ../postcss.config.mjs ../tsconfig.json';

describe("the Storybook files fe owns", () => {
  it(".storybook/main.ts runs Tailwind's Vite plugin and says fe owns it", () => {
    const main = text("../files/.storybook/main.ts");
    expect(main.split("\n")[0]).toBe(
      "// Owned by @wwchen/stack-fe: `stack sync` writes this file. Put this app's own Storybook setup in `.storybook/preview.tsx`.",
    );
    expect(main).toContain("tailwindcss()");
  });

  // A second Vercel project rooted at storybook-deploy/: it must not inherit the root vercel.json (the migrating build and the crons), and installs pnpm as the app's own project does.
  it("the preview's deploy config builds from the repo root with the stack's pnpm", () => {
    const config = JSON.parse(text("../files/storybook-deploy/vercel.json"));
    expect(config.framework).toBeNull();
    expect(config.installCommand).toBe(
      `cd .. && npm install -g ${rootPackageManager} && pnpm install --frozen-lockfile`,
    );
    expect(config.buildCommand).toBe(
      "cd .. && pnpm storybook:build --output-dir storybook-deploy/storybook-static",
    );
    expect(config.outputDirectory).toBe("storybook-static");
    expect(config.crons).toBeUndefined();
    expect(config.ignoreCommand).toBe(IGNORE_COMMAND);
  });

  describe("the skip rule, run in a git repository", () => {
    const ignoreCommand = JSON.parse(text("../files/storybook-deploy/vercel.json"))
      .ignoreCommand as string;
    let repo: string;
    const git = (...args: string[]) => {
      const run = spawnSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } },
      );
      expect(run.status, run.stderr).toBe(0);
      return run.stdout.trim();
    };
    const write = (path: string, content: string) => {
      mkdirSync(join(repo, path, ".."), { recursive: true });
      writeFileSync(join(repo, path), content);
    };
    const commit = (message: string) => {
      git("add", ".");
      git("commit", "-q", "-m", message);
      return git("rev-parse", "HEAD");
    };
    /** The rule's exit status, run as Vercel runs it: from the preview's own folder. */
    const rule = (previousSha?: string) =>
      spawnSync("sh", ["-c", ignoreCommand], {
        cwd: join(repo, "storybook-deploy"),
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_GLOBAL: "/dev/null",
          ...(previousSha ? { VERCEL_GIT_PREVIOUS_SHA: previousSha } : {}),
        },
      }).status;
    let first: string;

    beforeAll(() => {
      repo = mkdtempSync(join(tmpdir(), "fe-skip-rule-"));
      git("init", "-q");
      write("storybook-deploy/vercel.json", "{}\n");
      write("src/a.tsx", "export const a = 1;\n");
      write("drizzle/0001.sql", "select 1;\n");
      first = commit("first");
    });
    afterAll(() => rmSync(repo, { recursive: true, force: true }));

    it("builds with no VERCEL_GIT_PREVIOUS_SHA", () => {
      expect(rule()).not.toBe(0);
    });

    it("builds when the clone does not hold the SHA", () => {
      expect(rule("0123456789abcdef0123456789abcdef01234567")).not.toBe(0);
    });

    it("skips when nothing Storybook reads changed since that SHA", () => {
      write("drizzle/0001.sql", "select 2;\n");
      commit("migration");
      expect(rule(first)).toBe(0);
    });

    it("builds when a listed path changed since that SHA", () => {
      write("src/a.tsx", "export const a = 2;\n");
      commit("component");
      expect(rule(first)).not.toBe(0);
    });
  });
});
