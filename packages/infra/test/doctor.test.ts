import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DoctorFacts, Finding, StackPackage } from "@wwchen/stack";
import { envVarMeta } from "@wwchen/stack/vercel";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { audit } from "../src/doctor.ts";
import { hostingChecks } from "../src/hosting.ts";
import infra from "../src/stack.ts";
import { fakeContext } from "./helpers/context.ts";

// Every value in these fixtures is an obvious fake, and none may ever reach the output.
const FAKE = "FAKE-VALUE-NEVER-PRINTED";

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

const someVars = () => [
  apiVar("PRODUCTION_DATABASE_HOST", ["production", "preview", "development"], { type: "plain" }),
  apiVar("DATABASE_URL", ["preview"], { type: "sensitive" }),
];

const hosting = (extra: Partial<DoctorFacts> = {}): DoctorFacts => ({
  project: "app",
  framework: "nextjs",
  envs: someVars().map(envVarMeta),
  ...extra,
});

const messages = (h: DoctorFacts) =>
  hostingChecks(h)
    .map((f) => `${f.severity}: ${f.message}`)
    .join("\n");

describe("infra's own checks", () => {
  it("passes a Next.js project with no finding", () => {
    expect(hostingChecks(hosting())).toEqual([]);
  });

  describe("framework", () => {
    it("is an error when the preset is not Next.js and vercel.json sets none", () => {
      const h = hosting({ framework: null });
      expect(hostingChecks(h).map((f) => f.severity)).toContain("error");
      expect(messages(h)).toContain("preset is Other");
      expect(messages(h)).toContain('"framework": "nextjs"');
    });

    it("is a note when vercel.json's nextjs overrides a wrong preset", () => {
      const h = hosting({ framework: null, vercelJsonFramework: "nextjs" });
      expect(hostingChecks(h).map((f) => f.severity)).not.toContain("error");
      expect(messages(h)).toMatch(/^info: .*preset is Other.*overrides it/m);
    });

    it("is an error when vercel.json overrides the preset with something else", () => {
      const h = hosting({ vercelJsonFramework: null });
      expect(messages(h)).toMatch(/^error: vercel.json sets "framework": null/m);
    });
  });

  it("notes when the variables run past one page", () => {
    expect(messages(hosting({ truncated: true }))).toMatch(/^info: .*only the first was checked/m);
  });
});

/** A package whose one doctor check answers `findings`, and records the facts it was given. */
function checking(name: string, findings: Finding[], seen: DoctorFacts[] = []): StackPackage {
  return {
    name,
    doctorChecks: [
      async (facts) => {
        seen.push(facts);
        return findings;
      },
    ],
  };
}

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

  /** A context in `dir` whose `vercel api` answers with these fixtures; every call is recorded. */
  function withVercel(
    project: Record<string, unknown>,
    envs: unknown[],
    opts: { failApi?: boolean; next?: number | null; packages?: StackPackage[] } = {},
  ) {
    return fakeContext({
      cwd: dir,
      packages: opts.packages ?? [],
      answer: (command, args) => {
        if (command !== "vercel" || args[0] !== "api") return { stdout: "", code: 1 };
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
        if (path.startsWith("/v9/projects/prj_fake")) {
          return { stdout: JSON.stringify(project), code: 0 };
        }
        return { stdout: "", code: 1 };
      },
    });
  }
  const printed = (t: ReturnType<typeof fakeContext>) => [...t.out, ...t.err].join("\n");
  /** `stack doctor`, loaded through infra's package as the host loads it. */
  const doctor = async (t: ReturnType<typeof fakeContext>) =>
    (await infra().commands.doctor())(t.ctx, []);

  it("reads the linked project's preset and variable metadata, in the team's scope", async () => {
    const t = withVercel({ name: "app", framework: "nextjs" }, someVars());
    expect(await doctor(t)).toBe(0);
    const api = t.calls.filter((c) => c.command === "vercel").map((c) => c.args);
    expect(api).toEqual([
      ["api", "/v9/projects/prj_fake?teamId=team_fake", "--raw"],
      ["api", "/v10/projects/prj_fake/env?teamId=team_fake", "--raw"],
    ]);
    // Metadata only: the API is never asked to decrypt.
    for (const args of api) expect(args.join(" ")).not.toContain("decrypt");
    expect(t.out).toEqual([
      "[doctor] app: 2 environment variables checked",
      "[doctor] 0 errors, 0 warnings.",
    ]);
  });

  it("prints infra's and every package's findings, errors first", async () => {
    const t = withVercel({ name: "app", framework: null }, someVars(), {
      packages: [
        checking("stack", [
          { severity: "info", message: "a note" },
          { severity: "error", message: "the built-in package's error" },
        ]),
        infra(),
        checking("pkg", [
          { severity: "warning", message: "a warning" },
          { severity: "error", message: "a package's error" },
        ]),
      ],
    });
    await doctor(t);
    expect(t.out.slice(1, -1)).toEqual([
      expect.stringMatching(/^error {3}The project's framework preset is Other, not Next\.js/),
      "error   the built-in package's error",
      "error   a package's error",
      "warning a warning",
      "info    a note",
    ]);
    expect(t.out.at(-1)).toBe(
      "[doctor] 3 errors, 1 warning: fix the errors before the next deploy.",
    );
  });

  it("exits 1 when any finding is an error", async () => {
    const warn = withVercel({ name: "app", framework: "nextjs" }, someVars(), {
      packages: [checking("pkg", [{ severity: "warning", message: "a warning" }])],
    });
    expect(await doctor(warn)).toBe(0);
    expect(warn.out.at(-1)).toBe("[doctor] 0 errors, 1 warning.");
    const error = withVercel({ name: "app", framework: "nextjs" }, someVars(), {
      packages: [checking("pkg", [{ severity: "error", message: "an error" }])],
    });
    expect(await doctor(error)).toBe(1);
  });

  it("names a check that throws with its package, counts it failed, and runs the rest", async () => {
    async function brokenCheck(): Promise<never> {
      throw new Error("the API answered nonsense");
    }
    const t = withVercel({ name: "app", framework: "nextjs" }, someVars(), {
      packages: [
        { name: "@scope/one", doctorChecks: [brokenCheck] },
        {
          name: "@scope/two",
          doctorChecks: [
            async () => [{ severity: "warning", message: "a warning" }],
            async () => {
              throw "not an Error";
            },
          ],
        },
      ],
    });
    expect(await doctor(t)).toBe(1);
    expect(t.err).toEqual([
      "[doctor] @scope/one: brokenCheck: the API answered nonsense",
      "[doctor] @scope/two: check 2: not an Error",
    ]);
    expect(t.out.slice(1)).toEqual([
      "warning a warning",
      "[doctor] 0 errors, 1 warning, 2 checks failed: fix what failed and the errors before the next deploy.",
    ]);
  });

  it("gives the audit without printing it: the facts, the findings errors first, and what failed", async () => {
    async function brokenCheck(): Promise<never> {
      throw new Error("the API answered nonsense");
    }
    const warning: Finding = { severity: "warning", message: "a warning" };
    const error: Finding = { severity: "error", message: "an error" };
    const t = withVercel({ name: "app", framework: "nextjs" }, someVars(), {
      packages: [checking("pkg", [warning, error]), { name: "one", doctorChecks: [brokenCheck] }],
    });
    const { facts, findings, failed } = await audit(t.ctx);
    expect(facts).toMatchObject({ project: "app", framework: "nextjs" });
    expect(facts.envs).toHaveLength(2);
    expect(findings).toEqual([error, warning]);
    expect(failed).toEqual(["one: brokenCheck: the API answered nonsense"]);
    expect(printed(t)).toBe("");
  });

  it("hands every package's checks the variables' metadata, never a value", async () => {
    const seen: DoctorFacts[] = [];
    const t = withVercel({ name: "app", framework: "nextjs" }, someVars(), {
      packages: [checking("a", [], seen), checking("b", [], seen)],
    });
    expect(await doctor(t)).toBe(0);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.envs.map((v) => v.key)).toEqual(["PRODUCTION_DATABASE_HOST", "DATABASE_URL"]);
    expect(JSON.stringify(seen)).not.toContain(FAKE);
    expect(printed(t)).not.toContain(FAKE);
  });

  it("takes vercel.json's framework over the preset", async () => {
    writeFileSync(join(dir, "vercel.json"), JSON.stringify({ framework: "nextjs" }));
    const t = withVercel({ name: "app", framework: null }, someVars());
    expect(await doctor(t)).toBe(0);
    expect(t.out.join("\n")).toMatch(/^info +The project's framework preset is Other/m);
  });

  it("notes when the variables run past one page", async () => {
    const t = withVercel({ name: "app", framework: "nextjs" }, someVars(), { next: 123 });
    expect(await doctor(t)).toBe(0);
    expect(t.out.join("\n")).toContain("only the first was checked");
  });

  it("asks for `vercel link` when the directory is not linked", async () => {
    rmSync(join(dir, ".vercel"), { recursive: true });
    const t = withVercel({}, []);
    await expect(doctor(t)).rejects.toThrow(
      "this directory is not linked to a Vercel project: run `vercel link`.",
    );
    expect(t.calls).toEqual([]);
  });

  it("asks for `vercel link` when .vercel/project.json holds null", async () => {
    writeFileSync(join(dir, ".vercel", "project.json"), "null");
    const t = withVercel({}, []);
    await expect(doctor(t)).rejects.toThrow(
      "this directory is not linked to a Vercel project: run `vercel link`.",
    );
    expect(t.calls).toEqual([]);
  });

  it("reports a failed API call by endpoint and exit code, never its response", async () => {
    const t = withVercel({}, [], { failApi: true });
    const failure = await doctor(t).then(
      () => "",
      (error: Error) => error.message,
    );
    expect(failure).toContain("vercel api /v9/projects/prj_fake failed (exit 1)");
    expect(failure).not.toContain(FAKE);
    expect(printed(t)).not.toContain(FAKE);
  });
});
