import type { CommandContext, Env } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
import { DATABASE_URL_VARIABLES, migrateStep } from "../src/doctor.ts";
import { dbEnv } from "../src/env.ts";
import db from "../src/stack.ts";
import { fakeCli } from "./helpers/fake-cli.ts";

// The database package's build step, which `stack vercel-build` (infra's command) runs before `next build`. A throw fails the build, so `next build` never runs.

const PROD_DIRECT = "ep-prod-1.us-east-2.aws.neon.tech";
const PROD_POOLED = "ep-prod-1-pooler.us-east-2.aws.neon.tech";
const DEV = "ep-preview-9-pooler.us-east-2.aws.neon.tech";
const DEV_DIRECT = "ep-preview-9.us-east-2.aws.neon.tech";
const url = (host: string) => `postgres://user:s3cret@${host}/db`;
const steps = (t: ReturnType<typeof fakeCli>) => t.calls.map((c) => c.args.join(" "));

/** The context a build step receives, over the fake CLI. */
function build(env: Env) {
  const t = fakeCli({ env });
  const ctx: CommandContext = {
    cwd: t.deps.cwd,
    env: t.deps.env,
    exec: t.deps.exec,
    log: (m) => t.out.push(m),
    error: (m) => t.err.push(m),
    ask: async () => undefined,
    importApp: async () => ({}),
    packages: [],
  };
  return { ...t, ctx };
}

/** The step's refusal, or "" when it ran through. */
const refusal = (t: ReturnType<typeof build>) =>
  migrateStep.run(t.ctx).then(
    () => "",
    (error: Error) => error.message,
  );

describe("the migrate build step", () => {
  it("is the package's one build step, loaded when it runs", async () => {
    const t = build({ VERCEL_ENV: "production", DATABASE_URL: url(PROD_POOLED) });
    const buildSteps = db().buildSteps ?? [];
    expect(buildSteps.map((s) => s.name)).toEqual([migrateStep.name]);
    expect(migrateStep.name).toBe("migrate");
    await buildSteps[0]?.run(t.ctx);
    expect(steps(t)).toEqual(["exec drizzle-kit migrate"]);
  });

  it("migrates production", async () => {
    const t = build({ VERCEL_ENV: "production", DATABASE_URL: url(PROD_POOLED) });
    expect(await refusal(t)).toBe("");
    expect(steps(t)).toEqual(["exec drizzle-kit migrate"]);
    expect(t.calls[0]?.options?.env?.ALLOW_REMOTE_DATABASE).toBe("1");
    expect(t.out).toEqual(["[build] production: migrating before the build."]);
  });

  it("migrates through the direct URL when the integration provides one", async () => {
    const t = build({
      VERCEL_ENV: "production",
      DATABASE_URL: url(PROD_POOLED),
      DATABASE_URL_UNPOOLED: url(PROD_DIRECT),
    });
    await migrateStep.run(t.ctx);
    expect(t.err).toEqual([]);
  });

  it("says when it migrates through the pooler", async () => {
    const t = build({ VERCEL_ENV: "production", DATABASE_URL: url(PROD_POOLED) });
    await migrateStep.run(t.ctx);
    expect(t.err).toEqual([
      "[build] Production: no DATABASE_URL_UNPOOLED; migrating through the pooler.",
    ]);
  });

  it("fails the build when the production migration fails", async () => {
    const t = build({ VERCEL_ENV: "production", DATABASE_URL: url(PROD_POOLED) });
    t.ctx.exec = async (command, args, options) => {
      t.calls.push({ command, args, options });
      return { stdout: "", code: args.includes("migrate") ? 3 : 0 };
    };
    expect(await refusal(t)).toBe("drizzle-kit migrate failed (exit 3).");
    expect(steps(t)).toEqual(["exec drizzle-kit migrate"]);
  });

  it("refuses production with no DATABASE_URL", async () => {
    const t = build({ VERCEL_ENV: "production" });
    expect(await refusal(t)).toBe(
      "Production deployment with no DATABASE_URL: set it in Vercel (production's URL, scoped to Production).",
    );
    expect(t.calls).toEqual([]);
  });

  it("migrates a preview on its own database", async () => {
    const t = build({
      VERCEL_ENV: "preview",
      DATABASE_URL: url(DEV),
      PRODUCTION_DATABASE_HOST: PROD_DIRECT,
    });
    expect(await refusal(t)).toBe("");
    expect(steps(t)).toEqual(["exec drizzle-kit migrate"]);
  });

  it("refuses a preview on production's pooled host when the configured host is the direct one", async () => {
    const t = build({
      VERCEL_ENV: "preview",
      DATABASE_URL: url(PROD_POOLED),
      PRODUCTION_DATABASE_HOST: PROD_DIRECT,
    });
    const message = await refusal(t);
    expect(message).toContain(PROD_POOLED);
    expect(message).not.toContain("s3cret");
    expect(t.calls).toEqual([]);
  });

  // A mis-scoped "all environments" variable can point just one of the two at production. The running preview reads DATABASE_URL, migrate reads DATABASE_URL_UNPOOLED: either is production's.
  it("refuses a preview when any one of its database URLs is production, pooled or direct", async () => {
    const preview = { DATABASE_URL: url(DEV), DATABASE_URL_UNPOOLED: url(DEV_DIRECT) };
    for (const variable of DATABASE_URL_VARIABLES) {
      for (const productionHost of [PROD_POOLED, PROD_DIRECT]) {
        const t = build({
          VERCEL_ENV: "preview",
          ...preview,
          [variable]: url(productionHost),
          PRODUCTION_DATABASE_HOST: PROD_DIRECT,
        });
        const message = await refusal(t);
        expect(message).toBe(
          `This preview's ${variable} (${productionHost}) is production (${PROD_DIRECT}). Refusing to migrate or build; scope it to the \`preview\` branch (see the runbook).`,
        );
        expect(t.calls).toEqual([]);
      }
    }
  });

  it("checks every database URL the stack's env reads", () => {
    const read = Object.keys(dbEnv.schema).filter((name) => name.startsWith("DATABASE_URL"));
    expect([...DATABASE_URL_VARIABLES].sort()).toEqual(read.sort());
  });

  it("refuses a preview with no PRODUCTION_DATABASE_HOST: the backstop is not optional", async () => {
    for (const host of [undefined, "  "]) {
      const t = build({
        VERCEL_ENV: "preview",
        DATABASE_URL: url(DEV),
        PRODUCTION_DATABASE_HOST: host,
      });
      expect(await refusal(t)).toMatch(/^PRODUCTION_DATABASE_HOST is not set on Preview/);
      expect(t.calls).toEqual([]);
    }
  });

  it.each([`${PROD_DIRECT}:5432`, `${PROD_DIRECT}.`, url(PROD_POOLED)])(
    "refuses a preview on production when PRODUCTION_DATABASE_HOST is %s",
    async (productionHost) => {
      const t = build({
        VERCEL_ENV: "preview",
        DATABASE_URL: url(PROD_POOLED),
        PRODUCTION_DATABASE_HOST: productionHost,
      });
      expect(await refusal(t)).toMatch(/^This preview's DATABASE_URL .* is production/);
      expect(t.calls).toEqual([]);
    },
  );

  // pg decodes the URL's host before it connects; URL keeps it encoded.
  it.each(["ep%2Dprod-1-pooler.us-east-2.aws.neon.tech", "EP%2Dprod-1.us-east-2.aws.neon.tech"])(
    "refuses a preview on production through the percent-encoded host %s",
    async (host) => {
      for (const variable of DATABASE_URL_VARIABLES) {
        const t = build({
          VERCEL_ENV: "preview",
          DATABASE_URL: url(DEV),
          [variable]: url(host),
          PRODUCTION_DATABASE_HOST: PROD_DIRECT,
        });
        expect(await refusal(t)).toMatch(
          new RegExp(`^This preview's ${variable} .* is production`),
        );
        expect(t.calls).toEqual([]);
      }
    },
  );

  it.each(["ep%E0preview-9.us-east-2.aws.neon.tech", "ep%252Dpreview-9.us-east-2.aws.neon.tech"])(
    "refuses a preview database URL whose host %s cannot be read as pg reads it",
    async (host) => {
      const t = build({
        VERCEL_ENV: "preview",
        DATABASE_URL: url(host),
        PRODUCTION_DATABASE_HOST: PROD_DIRECT,
      });
      expect(await refusal(t)).toMatch(/^This preview's DATABASE_URL has a host/);
      expect(t.calls).toEqual([]);
    },
  );

  it("migrates a preview whose own host is percent-encoded", async () => {
    const t = build({
      VERCEL_ENV: "preview",
      DATABASE_URL: url("ep%2Dpreview-9-pooler.us-east-2.aws.neon.tech"),
      PRODUCTION_DATABASE_HOST: PROD_DIRECT,
    });
    expect(await refusal(t)).toBe("");
  });

  it("refuses a preview whose PRODUCTION_DATABASE_HOST is not a host", async () => {
    const t = build({
      VERCEL_ENV: "preview",
      DATABASE_URL: url(DEV),
      PRODUCTION_DATABASE_HOST: "postgres://",
    });
    expect(await refusal(t)).toMatch(/^PRODUCTION_DATABASE_HOST on Preview is not a host/);
    expect(t.calls).toEqual([]);
  });

  it("refuses a preview database URL whose query names the host", async () => {
    const t = build({
      VERCEL_ENV: "preview",
      DATABASE_URL: `${url(DEV)}?host=${PROD_DIRECT}`,
      PRODUCTION_DATABASE_HOST: PROD_DIRECT,
    });
    expect(await refusal(t)).toMatch(/^This preview's DATABASE_URL names its host in the query/);
    expect(t.calls).toEqual([]);
  });

  it("refuses a preview database URL with no host", async () => {
    const t = build({
      VERCEL_ENV: "preview",
      DATABASE_URL: url(DEV),
      DATABASE_URL_UNPOOLED: "postgres://u:p@/app",
      PRODUCTION_DATABASE_HOST: PROD_DIRECT,
    });
    expect(await refusal(t)).toMatch(/^This preview's DATABASE_URL_UNPOOLED has no host/);
    expect(t.calls).toEqual([]);
  });

  it("does not suggest the Neon integration when a deployment has no DATABASE_URL", async () => {
    const t = build({ VERCEL_ENV: "preview" });
    const message = await refusal(t);
    expect(message).not.toMatch(/integration/i);
    expect(message).toContain("reset-preview");
  });

  it("does nothing for any other environment", async () => {
    for (const VERCEL_ENV of [undefined, "development"]) {
      const t = build({ VERCEL_ENV });
      expect(await refusal(t)).toBe("");
      expect(t.calls).toEqual([]);
      expect([...t.out, ...t.err]).toEqual([]);
    }
  });
});
