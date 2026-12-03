import { describe, expect, it } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { resolveDeps } from "../src/cli/context.ts";
import { databaseChecks } from "../src/db/doctor.ts";
import type { DoctorFacts, EnvVarMeta, Finding } from "../src/stack/contracts.ts";
import { fakeCli } from "./helpers/fake-cli.ts";

// The built-in package's share of `stack doctor` (infra's command): the database, the Neon integration and the core's own secrets. Infra reads the facts and prints the findings.

const NEON_COMMENT = "The Neon Postgres integration sets this environment variable automatically";

let nextId = 0;
/** One variable's metadata, as `stack doctor` hands it to a package's checks. */
const meta = (key: string, target: string[], extra: Partial<EnvVarMeta> = {}): EnvVarMeta => ({
  id: `env_${nextId++}`,
  key,
  type: "encrypted",
  target,
  ...extra,
});

const ALL = ["production", "preview", "development"];

/** A project set up as the runbook says: nothing for these checks to flag but their one note. */
const healthyVars = () => [
  meta("PRODUCTION_DATABASE_HOST", ALL, { type: "plain" }),
  meta("DATABASE_URL", ["production"]),
  meta("DATABASE_URL_UNPOOLED", ["production"]),
  meta("DATABASE_URL", ["preview"], { type: "sensitive" }),
  meta("DATABASE_URL_UNPOOLED", ["preview"], { type: "sensitive" }),
  meta("CRON_SECRET", ["production"]),
];

const hosting = (envs: EnvVarMeta[]): DoctorFacts => ({
  project: "app",
  framework: "nextjs",
  envs,
});

const audit = (h: DoctorFacts): Promise<Finding[]> => databaseChecks(h);
const severities = async (h: DoctorFacts) => (await audit(h)).map((f) => f.severity);
const messages = async (h: DoctorFacts) =>
  (await audit(h)).map((f) => `${f.severity}: ${f.message}`).join("\n");

describe("the built-in package's doctor checks", () => {
  it("passes a project set up as the runbook says, with only the build-time note", async () => {
    expect(await audit(hosting(healthyVars()))).toEqual([
      { severity: "info", message: expect.stringContaining("`stack vercel-build` refuses") },
    ]);
  });

  it("are the built-in package's, loaded when the doctor runs them", async () => {
    const checks = builtinPackage(resolveDeps(fakeCli().deps)).doctorChecks ?? [];
    expect(checks).toHaveLength(1);
    const h = hosting(healthyVars().filter((v) => v.key !== "PRODUCTION_DATABASE_HOST"));
    expect(await checks[0]?.(h)).toEqual(await audit(h));
  });

  describe("the Neon Vercel integration", () => {
    it("is an error when it creates per-preview-branch variables", async () => {
      const h = hosting([
        ...healthyVars(),
        meta("DATABASE_URL", ["preview"], { configurationId: "icfg_fake", gitBranch: "feat/x" }),
      ]);
      expect(await messages(h)).toMatch(
        /^error: The Neon Vercel integration .*DATABASE_URL \(feat\/x\)/m,
      );
      expect(await messages(h)).toContain("production's data");
    });

    it("is an error when its comment marks a Preview variable", async () => {
      const h = hosting([...healthyVars(), meta("PGHOST", ["preview"], { comment: NEON_COMMENT })]);
      expect(await messages(h)).toMatch(/^error: The Neon Vercel integration .*PGHOST/m);
    });

    it("leaves a Production-only integration variable and a branchless configuration alone", async () => {
      const h = hosting([
        ...healthyVars(),
        meta("PGHOST", ["production"], { comment: NEON_COMMENT }),
        meta("SOME_OTHER", ["preview"], { configurationId: "icfg_other" }),
      ]);
      expect(await messages(h)).not.toContain("Neon Vercel integration");
    });
  });

  describe("secrets shared between Production and Preview", () => {
    it.each(["TOKEN_ENCRYPTION_KEY", "CRON_SECRET"])(
      "warns when one %s variable targets both",
      async (key) => {
        const h = hosting([...healthyVars(), meta(key, ["production", "preview"])]);
        expect(await audit(h)).toContainEqual({
          severity: "warning",
          message: `${key} is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.`,
        });
      },
    );

    it("does not warn about separate variables, or a shared non-secret", async () => {
      const h = hosting([
        ...healthyVars(),
        meta("TOKEN_ENCRYPTION_KEY", ["production"]),
        meta("TOKEN_ENCRYPTION_KEY", ["preview"]),
        meta("APP_NAME", ["production", "preview"]),
      ]);
      expect(await severities(h)).not.toContain("warning");
    });
  });

  describe("PRODUCTION_DATABASE_HOST", () => {
    const without = (targets: string[]) =>
      hosting([
        ...healthyVars().filter((v) => v.key !== "PRODUCTION_DATABASE_HOST"),
        ...(targets.length ? [meta("PRODUCTION_DATABASE_HOST", targets)] : []),
      ]);

    it("is an error missing from Production or Preview, a warning from Development", async () => {
      const about = (await audit(without([]))).filter((f) =>
        f.message.startsWith("PRODUCTION_DATABASE_HOST"),
      );
      expect(about.map((f) => [f.severity, f.message.split(":")[0]])).toEqual([
        ["error", "PRODUCTION_DATABASE_HOST is not set for production"],
        ["error", "PRODUCTION_DATABASE_HOST is not set for preview"],
        ["warning", "PRODUCTION_DATABASE_HOST is not set for development"],
      ]);
    });

    it("names only the environment it is missing from", async () => {
      const about = (await audit(without(["production", "preview"]))).filter((f) =>
        f.message.startsWith("PRODUCTION_DATABASE_HOST"),
      );
      expect(about).toEqual([
        { severity: "warning", message: expect.stringContaining("not set for development") },
      ]);
    });

    it("does not count a variable scoped to one git branch as Preview's", async () => {
      const h = hosting([
        ...healthyVars().filter((v) => v.key !== "PRODUCTION_DATABASE_HOST"),
        meta("PRODUCTION_DATABASE_HOST", ["production", "development"]),
        meta("PRODUCTION_DATABASE_HOST", ["preview"], { gitBranch: "feat/x" }),
      ]);
      expect(await messages(h)).toMatch(/^error: PRODUCTION_DATABASE_HOST is not set for preview/m);
    });
  });

  it("warns when Production has no DATABASE_URL_UNPOOLED", async () => {
    const h = hosting(
      healthyVars().filter(
        (v) => !(v.key === "DATABASE_URL_UNPOOLED" && v.target.includes("production")),
      ),
    );
    expect(await messages(h)).toMatch(/^warning: DATABASE_URL_UNPOOLED is not set for Production/m);
  });

  it("is an error when Preview has no DATABASE_URL, pointing at --set-vercel", async () => {
    const h = hosting(
      healthyVars().filter((v) => !(v.key === "DATABASE_URL" && v.target.includes("preview"))),
    );
    expect(await messages(h)).toMatch(/^error: Preview has no DATABASE_URL.*--set-vercel/m);
    expect(await messages(h)).not.toContain("vercel-build` refuses");
  });
});
