import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { audit, type EnvVarMeta, envVarMeta } from "../src/cli/doctor.ts";
import { runCli } from "../src/cli/index.ts";
import type { DoctorFacts } from "../src/stack/contracts.ts";
import { fakeCli } from "./helpers/fake-cli.ts";

// Every value in these fixtures is an obvious fake, and none may ever reach the output.
const FAKE = "FAKE-VALUE-NEVER-PRINTED";
const NEON_COMMENT = "The Neon Postgres integration sets this environment variable automatically";

let nextId = 0;
/** One variable as the Vercel API lists it, value included (the doctor must drop it). */
const apiVar = (key: string, target: string[], extra: Record<string, unknown> = {}) => ({
  id: `env_${nextId++}`,
  key,
  type: "encrypted",
  target,
  value: `${FAKE}-${key}`,
  configurationId: null,
  gitBranch: null,
  comment: "",
  ...extra,
});

const ALL = ["production", "preview", "development"];

/** A project set up as the runbook says: nothing for the doctor to flag but its one note. */
const healthyVars = () => [
  apiVar("PRODUCTION_DATABASE_HOST", ALL, { type: "plain" }),
  apiVar("DATABASE_URL", ["production"]),
  apiVar("DATABASE_URL_UNPOOLED", ["production"]),
  apiVar("DATABASE_URL", ["preview"], { type: "sensitive" }),
  apiVar("DATABASE_URL_UNPOOLED", ["preview"], { type: "sensitive" }),
  apiVar("BETTER_AUTH_SECRET", ["production"]),
  apiVar("BETTER_AUTH_SECRET", ["preview"]),
  apiVar("CRON_SECRET", ["production"]),
];

const hosting = (envs: unknown[], extra: Partial<DoctorFacts> = {}): DoctorFacts => ({
  project: "app",
  framework: "nextjs",
  envs: envs.map(envVarMeta),
  ...extra,
});

const severities = (h: DoctorFacts) => audit(h).map((f) => f.severity);
const messages = (h: DoctorFacts) =>
  audit(h)
    .map((f) => `${f.severity}: ${f.message}`)
    .join("\n");

describe("doctor's checks", () => {
  it("passes a project set up as the runbook says, with only the build-time note", () => {
    const findings = audit(hosting(healthyVars()));
    expect(findings).toEqual([
      { severity: "info", message: expect.stringContaining("`stack vercel-build` refuses") },
    ]);
  });

  describe("framework", () => {
    it("is an error when the preset is not Next.js and vercel.json sets none", () => {
      const h = hosting(healthyVars(), { framework: null });
      expect(severities(h)).toContain("error");
      expect(messages(h)).toContain("preset is Other");
      expect(messages(h)).toContain('"framework": "nextjs"');
    });

    it("is a note when vercel.json's nextjs overrides a wrong preset", () => {
      const h = hosting(healthyVars(), { framework: null, vercelJsonFramework: "nextjs" });
      expect(severities(h)).not.toContain("error");
      expect(messages(h)).toMatch(/^info: .*preset is Other.*overrides it/m);
    });

    it("is an error when vercel.json overrides the preset with something else", () => {
      const h = hosting(healthyVars(), { vercelJsonFramework: null });
      expect(messages(h)).toMatch(/^error: vercel.json sets "framework": null/m);
    });
  });

  describe("the Neon Vercel integration", () => {
    it("is an error when it creates per-preview-branch variables", () => {
      const h = hosting([
        ...healthyVars(),
        apiVar("DATABASE_URL", ["preview"], {
          configurationId: "icfg_fake",
          gitBranch: "feat/x",
        }),
      ]);
      expect(messages(h)).toMatch(
        /^error: The Neon Vercel integration .*DATABASE_URL \(feat\/x\)/m,
      );
      expect(messages(h)).toContain("production's data");
    });

    it("is an error when its comment marks a Preview variable", () => {
      const h = hosting([
        ...healthyVars(),
        apiVar("PGHOST", ["preview"], { comment: NEON_COMMENT }),
      ]);
      expect(messages(h)).toMatch(/^error: The Neon Vercel integration .*PGHOST/m);
    });

    it("leaves a Production-only integration variable and a branchless configuration alone", () => {
      const h = hosting([
        ...healthyVars(),
        apiVar("PGHOST", ["production"], { comment: NEON_COMMENT }),
        apiVar("SOME_OTHER", ["preview"], { configurationId: "icfg_other" }),
      ]);
      expect(messages(h)).not.toContain("Neon Vercel integration");
    });
  });

  describe("secrets shared between Production and Preview", () => {
    it.each([
      "BETTER_AUTH_SECRET",
      "TOKEN_ENCRYPTION_KEY",
      "CRON_SECRET",
      "RESEND_API_KEY",
      "GOOGLE_CLIENT_SECRET",
    ])("warns when one %s variable targets both", (key) => {
      const h = hosting([...healthyVars(), apiVar(key, ["production", "preview"])]);
      expect(audit(h)).toContainEqual({
        severity: "warning",
        message: expect.stringContaining(`${key} is one variable for Production and Preview`),
      });
    });

    it("does not warn about separate variables, or a shared non-secret", () => {
      const h = hosting([...healthyVars(), apiVar("APP_NAME", ["production", "preview"])]);
      expect(severities(h)).not.toContain("warning");
    });
  });

  describe("PRODUCTION_DATABASE_HOST", () => {
    const without = (targets: string[]) =>
      hosting([
        ...healthyVars().filter((v) => v.key !== "PRODUCTION_DATABASE_HOST"),
        ...(targets.length ? [apiVar("PRODUCTION_DATABASE_HOST", targets)] : []),
      ]);

    it("is an error missing from Production or Preview, a warning from Development", () => {
      const findings = audit(without([]));
      const about = findings.filter((f) => f.message.startsWith("PRODUCTION_DATABASE_HOST"));
      expect(about.map((f) => [f.severity, f.message.split(":")[0]])).toEqual([
        ["error", "PRODUCTION_DATABASE_HOST is not set for production"],
        ["error", "PRODUCTION_DATABASE_HOST is not set for preview"],
        ["warning", "PRODUCTION_DATABASE_HOST is not set for development"],
      ]);
    });

    it("names only the environment it is missing from", () => {
      const about = audit(without(["production", "preview"])).filter((f) =>
        f.message.startsWith("PRODUCTION_DATABASE_HOST"),
      );
      expect(about).toEqual([
        { severity: "warning", message: expect.stringContaining("not set for development") },
      ]);
    });

    it("does not count a variable scoped to one git branch as Preview's", () => {
      const h = hosting([
        ...healthyVars().filter((v) => v.key !== "PRODUCTION_DATABASE_HOST"),
        apiVar("PRODUCTION_DATABASE_HOST", ["production", "development"]),
        apiVar("PRODUCTION_DATABASE_HOST", ["preview"], { gitBranch: "feat/x" }),
      ]);
      expect(messages(h)).toMatch(/^error: PRODUCTION_DATABASE_HOST is not set for preview/m);
    });
  });

  it("warns when Production has no DATABASE_URL_UNPOOLED", () => {
    const h = hosting(
      healthyVars().filter(
        (v) => !(v.key === "DATABASE_URL_UNPOOLED" && v.target.includes("production")),
      ),
    );
    expect(messages(h)).toMatch(/^warning: DATABASE_URL_UNPOOLED is not set for Production/m);
  });

  it("is an error when Preview has no DATABASE_URL, pointing at --set-vercel", () => {
    const h = hosting(
      healthyVars().filter((v) => !(v.key === "DATABASE_URL" && v.target.includes("preview"))),
    );
    expect(messages(h)).toMatch(/^error: Preview has no DATABASE_URL.*--set-vercel/m);
    expect(messages(h)).not.toContain("vercel-build` refuses");
  });

  it("ranks errors, then warnings, then notes", () => {
    const h = hosting(
      [
        apiVar("CRON_SECRET", ["production", "preview"]),
        apiVar("DATABASE_URL", ["preview"]),
        apiVar("PRODUCTION_DATABASE_HOST", ["production", "preview"]),
      ],
      { framework: null, vercelJsonFramework: "nextjs" },
    );
    const order = severities(h);
    expect(order).toEqual([...order].sort((a, b) => rank(a) - rank(b)));
    expect(order[0]).toBe("warning");
    expect(order.at(-1)).toBe("info");
  });

  it("keeps no value from the API's variables", () => {
    const meta: EnvVarMeta = envVarMeta(apiVar("BETTER_AUTH_SECRET", ["preview"]));
    expect(JSON.stringify(meta)).not.toContain(FAKE);
    expect(Object.keys(meta)).not.toContain("value");
  });
});

const rank = (s: string) => ["error", "warning", "info"].indexOf(s);

describe("stack doctor", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "doctor-"));
    mkdirSync(join(dir, ".vercel"));
    writeFileSync(
      join(dir, ".vercel", "project.json"),
      JSON.stringify({ projectId: "prj_fake", orgId: "team_fake" }),
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** A fake CLI whose `vercel api` answers with these fixtures; every call is recorded. */
  function withVercel(
    project: Record<string, unknown>,
    envs: unknown[],
    opts: { failApi?: boolean; next?: number | null } = {},
  ) {
    const t = fakeCli();
    t.deps.cwd = dir;
    const fallback = t.deps.exec;
    t.deps.exec = async (command, args, options) => {
      if (command !== "vercel" || args[0] !== "api") return fallback(command, args, options);
      t.calls.push({ command, args, options });
      if (opts.failApi) return { stdout: JSON.stringify({ error: { message: FAKE } }), code: 1 };
      const path = args[1] as string;
      if (path.startsWith("/v10/projects/prj_fake/env")) {
        return {
          stdout: JSON.stringify({
            envs,
            pagination: { count: envs.length, next: opts.next ?? null },
          }),
          code: 0,
        };
      }
      if (path.startsWith("/v9/projects/prj_fake"))
        return { stdout: JSON.stringify(project), code: 0 };
      return { stdout: "", code: 1 };
    };
    return t;
  }
  const printed = (t: ReturnType<typeof fakeCli>) => [...t.out, ...t.err].join("\n");

  it("reads the linked project's preset and variable metadata, in the team's scope", async () => {
    const t = withVercel({ name: "app", framework: "nextjs" }, healthyVars());
    expect(await runCli(["doctor"], t.deps)).toBe(0);
    const api = t.calls.filter((c) => c.command === "vercel").map((c) => c.args);
    expect(api).toEqual([
      ["api", "/v9/projects/prj_fake?teamId=team_fake", "--raw"],
      ["api", "/v10/projects/prj_fake/env?teamId=team_fake", "--raw"],
    ]);
    // Metadata only: the API is never asked to decrypt.
    for (const args of api) expect(args.join(" ")).not.toContain("decrypt");
    expect(printed(t)).toContain("0 errors, 0 warnings");
  });

  it("prints findings ranked by severity and exits 1 on an error, printing no value", async () => {
    const t = withVercel({ name: "app", framework: null }, [
      apiVar("BETTER_AUTH_SECRET", ["production", "preview"]),
      apiVar("DATABASE_URL", ["preview"], { configurationId: "icfg_fake", gitBranch: "feat/x" }),
      apiVar("PRODUCTION_DATABASE_HOST", ["production", "preview"]),
    ]);
    expect(await runCli(["doctor"], t.deps)).toBe(1);
    const lines = t.out.filter((l) => !l.startsWith("[doctor]"));
    expect(lines.map((l) => l.split(" ")[0])).toEqual([
      "error",
      "error",
      "error",
      "warning",
      "warning",
      "warning",
    ]);
    expect(printed(t)).toContain("Neon Vercel integration");
    expect(printed(t)).toContain("BETTER_AUTH_SECRET is one variable");
    expect(printed(t)).not.toContain(FAKE);
  });

  it("takes vercel.json's framework over the preset", async () => {
    writeFileSync(join(dir, "vercel.json"), JSON.stringify({ framework: "nextjs" }));
    const t = withVercel({ name: "app", framework: null }, healthyVars());
    expect(await runCli(["doctor"], t.deps)).toBe(0);
    expect(t.out.join("\n")).toMatch(/^info +The project's framework preset is Other/m);
  });

  it("notes when the variables run past one page", async () => {
    const t = withVercel({ name: "app", framework: "nextjs" }, healthyVars(), { next: 123 });
    expect(await runCli(["doctor"], t.deps)).toBe(0);
    expect(t.out.join("\n")).toContain("only the first was checked");
  });

  it("asks for `vercel link` when the directory is not linked", async () => {
    rmSync(join(dir, ".vercel"), { recursive: true });
    const t = withVercel({}, []);
    expect(await runCli(["doctor"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("vercel link");
    expect(t.calls).toEqual([]);
  });

  it("reports a failed API call by endpoint and exit code, never its response", async () => {
    const t = withVercel({}, [], { failApi: true });
    expect(await runCli(["doctor"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("vercel api /v9/projects/prj_fake failed (exit 1)");
    expect(printed(t)).not.toContain(FAKE);
  });
});
