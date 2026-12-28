import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { notifyEnv } from "../src/env.ts";
import notify from "../src/stack.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  files: string[];
  exports: Record<string, unknown>;
};

describe("notify", () => {
  it("is the default export, a factory that takes no settings", () => {
    expect(notify).toBeTypeOf("function");
    expect(notify.length).toBe(0);
  });

  const composed = notify();

  it("is named for the package and gives a block for each file it has rules for", () => {
    expect(composed.name).toBe(pkg.name);
    expect(composed.blocks.map((b) => b.file)).toEqual([
      "AGENTS.md",
      "CLAUDE.md",
      ".gitignore",
      ".env.example",
    ]);
  });

  it("gives its env fragment, for the app's generated env module", () => {
    expect(composed.runtime).toEqual({ env: { from: "@wwchen/stack-notify", name: "notifyEnv" } });
  });

  it("points each block at a file the published package ships", () => {
    expect(pkg.files).toContain("blocks");
    expect(Object.keys(pkg.exports)).toContain("./stack");
    for (const { source } of composed.blocks) {
      const path = fileURLToPath(source);
      expect(existsSync(path), path).toBe(true);
      expect(path).toContain("/packages/notify/blocks/");
    }
  });

  it("lists exactly the package's env variables in its .env.example block, with empty values", () => {
    const source = composed.blocks.find((b) => b.file === ".env.example")?.source as URL;
    const names = readFileSync(source, "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l));
    expect(names).toEqual(Object.keys(notifyEnv.schema).map((n) => `${n}=`));
  });

  it("ignores the sink file at its default path", () => {
    const source = composed.blocks.find((b) => b.file === ".gitignore")?.source as URL;
    expect(readFileSync(source, "utf8").split("\n")).toContain(
      notifyEnv.schema.MAGIC_LINK_SINK_PATH.parse(undefined),
    );
  });

  // `stack doctor` (infra's command) runs this on the linked Vercel project's variable metadata. The facts are written out here: this package imports no stack package, not even its types.
  describe("its doctor check", () => {
    const facts = (...envs: { key: string; target: string[] }[]) => ({
      project: "app",
      framework: "nextjs",
      envs: envs.map((v, i) => ({ id: `env_${i}`, type: "encrypted", ...v })),
    });
    const check = async (h: ReturnType<typeof facts>) =>
      (await Promise.all(composed.doctorChecks.map((c) => c(h)))).flat();

    it("warns when one RESEND_API_KEY variable targets Production and Preview", async () => {
      expect(
        await check(facts({ key: "RESEND_API_KEY", target: ["production", "preview"] })),
      ).toEqual([
        {
          severity: "warning",
          message:
            "RESEND_API_KEY is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.",
        },
      ]);
    });

    it("does not warn about separate variables, or a shared non-secret", async () => {
      const h = facts(
        { key: "RESEND_API_KEY", target: ["production"] },
        { key: "RESEND_API_KEY", target: ["preview"] },
        { key: "EMAIL_FROM", target: ["production", "preview"] },
      );
      expect(await check(h)).toEqual([]);
    });
  });

  // Every `stack` command imports this module through the app's stack.config.ts; a type import is erased, so nothing of it loads.
  it("imports nothing at load", () => {
    const text = readFileSync(new URL("../src/stack.ts", import.meta.url), "utf8");
    expect(text).not.toMatch(/^\s*import\s+(?!type\b)/m);
    // The part in `stack launch`, when it runs.
    expect(text.match(/\bimport\([^)]*\)/g)).toEqual(['import("./launch.ts")']);
    expect(text).toContain('launch: async (run) => (await import("./launch.ts")).mailLaunch(run)');
  });
});
