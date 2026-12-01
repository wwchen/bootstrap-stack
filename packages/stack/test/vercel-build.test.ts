import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli/index.ts";
import { DATABASE_URL_VARIABLES } from "../src/cli/vercel-build.ts";
import { stackEnvSchema } from "../src/env/stack-env.ts";
import { fakeCli } from "./helpers/fake-cli.ts";

const PROD_DIRECT = "ep-prod-1.us-east-2.aws.neon.tech";
const PROD_POOLED = "ep-prod-1-pooler.us-east-2.aws.neon.tech";
const DEV = "ep-preview-9-pooler.us-east-2.aws.neon.tech";
const DEV_DIRECT = "ep-preview-9.us-east-2.aws.neon.tech";
const url = (host: string) => `postgres://user:s3cret@${host}/db`;
const steps = (t: ReturnType<typeof fakeCli>) => t.calls.map((c) => c.args.join(" "));

describe("stack vercel-build", () => {
  it("migrates production before it builds", async () => {
    const t = fakeCli({
      env: { VERCEL_ENV: "production", DATABASE_URL: url(PROD_POOLED) },
    });
    expect(await runCli(["vercel-build"], t.deps)).toBe(0);
    expect(steps(t)).toEqual(["exec drizzle-kit migrate", "exec next build"]);
    expect(t.calls[0]?.options?.env?.ALLOW_REMOTE_DATABASE).toBe("1");
  });

  it("migrates through the direct URL when the integration provides one", async () => {
    const t = fakeCli({
      env: {
        VERCEL_ENV: "production",
        DATABASE_URL: url(PROD_POOLED),
        DATABASE_URL_UNPOOLED: url(PROD_DIRECT),
      },
    });
    await runCli(["vercel-build"], t.deps);
    expect(t.err).toEqual([]);
  });

  it("does not build when the production migration fails", async () => {
    const t = fakeCli({ env: { VERCEL_ENV: "production", DATABASE_URL: url(PROD_POOLED) } });
    t.deps.exec = async (command, args, options) => {
      t.calls.push({ command, args, options });
      return { stdout: "", code: args.includes("migrate") ? 3 : 0 };
    };
    expect(await runCli(["vercel-build"], t.deps)).toBe(3);
    expect(steps(t)).toEqual(["exec drizzle-kit migrate"]);
  });

  it("refuses production with no DATABASE_URL", async () => {
    const t = fakeCli({ env: { VERCEL_ENV: "production" } });
    expect(await runCli(["vercel-build"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).toContain("DATABASE_URL");
    expect(t.calls).toEqual([]);
  });

  it("migrates a preview on its own database, then builds", async () => {
    const t = fakeCli({
      env: {
        VERCEL_ENV: "preview",
        DATABASE_URL: url(DEV),
        PRODUCTION_DATABASE_HOST: PROD_DIRECT,
      },
    });
    expect(await runCli(["vercel-build"], t.deps)).toBe(0);
    expect(steps(t)).toEqual(["exec drizzle-kit migrate", "exec next build"]);
  });

  it("refuses a preview on production's pooled host when the configured host is the direct one", async () => {
    const t = fakeCli({
      env: {
        VERCEL_ENV: "preview",
        DATABASE_URL: url(PROD_POOLED),
        PRODUCTION_DATABASE_HOST: PROD_DIRECT,
      },
    });
    expect(await runCli(["vercel-build"], t.deps)).not.toBe(0);
    expect(t.calls).toEqual([]);
    const message = t.err.join("\n");
    expect(message).toContain(PROD_POOLED);
    expect(message).not.toContain("s3cret");
  });

  // A mis-scoped "all environments" variable can point just one of the two at production. The
  // running preview reads DATABASE_URL, migrate reads DATABASE_URL_UNPOOLED: either is production's.
  it("refuses a preview when any one of its database URLs is production, pooled or direct", async () => {
    const preview = { DATABASE_URL: url(DEV), DATABASE_URL_UNPOOLED: url(DEV_DIRECT) };
    for (const variable of DATABASE_URL_VARIABLES) {
      for (const productionHost of [PROD_POOLED, PROD_DIRECT]) {
        const t = fakeCli({
          env: {
            VERCEL_ENV: "preview",
            ...preview,
            [variable]: url(productionHost),
            PRODUCTION_DATABASE_HOST: PROD_DIRECT,
          },
        });
        expect(await runCli(["vercel-build"], t.deps)).not.toBe(0);
        expect(t.calls).toEqual([]);
        const message = t.err.join("\n");
        expect(message).toContain(variable);
        expect(message).toContain(productionHost);
        expect(message).not.toContain("s3cret");
      }
    }
  });

  it("checks every database URL the stack's env reads", () => {
    const read = Object.keys(stackEnvSchema).filter((name) => name.startsWith("DATABASE_URL"));
    expect([...DATABASE_URL_VARIABLES].sort()).toEqual(read.sort());
  });

  it("refuses a preview with no PRODUCTION_DATABASE_HOST: the backstop is not optional", async () => {
    for (const host of [undefined, "  "]) {
      const t = fakeCli({
        env: { VERCEL_ENV: "preview", DATABASE_URL: url(DEV), PRODUCTION_DATABASE_HOST: host },
      });
      expect(await runCli(["vercel-build"], t.deps)).not.toBe(0);
      expect(t.calls).toEqual([]);
      expect(t.err.join("\n")).toContain("PRODUCTION_DATABASE_HOST");
    }
  });

  it("does not suggest the Neon integration when a deployment has no DATABASE_URL", async () => {
    const t = fakeCli({ env: { VERCEL_ENV: "preview" } });
    expect(await runCli(["vercel-build"], t.deps)).not.toBe(0);
    expect(t.err.join("\n")).not.toMatch(/integration/i);
    expect(t.err.join("\n")).toContain("reset-preview");
  });

  it("builds without migrating for any other environment", async () => {
    for (const VERCEL_ENV of [undefined, "development"]) {
      const t = fakeCli({ env: { VERCEL_ENV } });
      expect(await runCli(["vercel-build"], t.deps)).toBe(0);
      expect(steps(t)).toEqual(["exec next build"]);
    }
  });
});
