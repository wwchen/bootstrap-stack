import type { StackPackage } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
import { infra } from "../src/stack.ts";
import { fakeContext } from "./helpers/context.ts";

/** A package whose build steps each record their run in `ran`, or throw `fail`'s message. */
function pkg(
  name: string,
  steps: string[],
  ran: string[],
  fail: Record<string, string> = {},
): StackPackage {
  return {
    name,
    buildSteps: steps.map((step) => ({
      name: step,
      run: async () => {
        if (fail[step]) throw new Error(fail[step]);
        ran.push(`${name}:${step}`);
      },
    })),
  };
}

/** `stack vercel-build`, loaded through infra's package as the host loads it. */
async function vercelBuild() {
  const load = infra().commands["vercel-build"];
  return load();
}

describe("stack vercel-build", () => {
  it("runs every package's build steps in config order, then next build", async () => {
    const ran: string[] = [];
    const t = fakeContext({
      env: { VERCEL_ENV: "production" },
      packages: [pkg("stack", ["migrate"], ran), infra(), pkg("pkg", ["step"], ran)],
      answer: (command, args) => {
        ran.push(`${command} ${args.join(" ")}`);
        return { stdout: "", code: 0 };
      },
    });
    expect(await (await vercelBuild())(t.ctx, [])).toBe(0);
    expect(ran).toEqual(["stack:migrate", "pkg:step", "pnpm exec next build"]);
    // `next build` gets the terminal and the build's environment.
    expect(t.calls[0]?.options).toEqual({ env: t.ctx.env, inherit: true });
    expect(t.err).toEqual([]);
  });

  it("fails the build naming the step that threw, and never runs next build", async () => {
    const ran: string[] = [];
    const t = fakeContext({
      packages: [
        pkg("stack", ["migrate"], ran),
        pkg("pkg", ["pkg-step"], ran, { "pkg-step": "boom" }),
        pkg("later", ["after"], ran),
      ],
    });
    expect(await (await vercelBuild())(t.ctx, [])).toBe(1);
    expect(t.err).toEqual(["[build] pkg-step: boom"]);
    expect(ran).toEqual(["stack:migrate"]);
    expect(t.calls).toEqual([]);
  });

  it("answers with next build's exit code", async () => {
    const t = fakeContext({ answer: () => ({ stdout: "", code: 7 }) });
    expect(await (await vercelBuild())(t.ctx, [])).toBe(7);
    expect(t.calls.map((c) => `${c.command} ${c.args.join(" ")}`)).toEqual([
      "pnpm exec next build",
    ]);
  });

  it("builds with no steps when no package gives one", async () => {
    const t = fakeContext({ packages: [{ name: "stack" }, infra()] });
    expect(await (await vercelBuild())(t.ctx, [])).toBe(0);
    expect(t.calls.map((c) => c.args.join(" "))).toEqual(["exec next build"]);
  });
});
