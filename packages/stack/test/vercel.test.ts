import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecOptions } from "../src/stack/contracts.ts";
import {
  envVarMeta,
  linkedProject,
  listEnvs,
  nonEmptyString,
  previewOwnSecretsCheck,
  readJsonFile,
  type VercelContext,
  vercelApi,
} from "../src/vercel/index.ts";

const FAKE = "FAKE-VALUE-NEVER-PRINTED";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stack-vercel-"));
  mkdirSync(join(dir, ".vercel"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const link = (text: string) => writeFileSync(join(dir, ".vercel", "project.json"), text);

/** A context in `dir` whose `vercel api` answers `answer`; every call is recorded. */
function vercel(answer: (path: string) => { stdout: string; code: number }) {
  const calls: { args: string[]; options?: ExecOptions }[] = [];
  const ctx: VercelContext = {
    cwd: dir,
    exec: async (_command, args, options) => {
      calls.push({ args, options });
      return answer(String(args[1]));
    },
  };
  return { ctx, calls };
}

describe("linkedProject", () => {
  it("reads the project, with its team's query", () => {
    link(JSON.stringify({ projectId: "prj_1", orgId: "team_a" }));
    expect(linkedProject({ cwd: dir })).toEqual({ id: "prj_1", query: "?teamId=team_a" });
    link(JSON.stringify({ projectId: "prj_1", orgId: "user_a" }));
    expect(linkedProject({ cwd: dir })).toEqual({ id: "prj_1", query: "" });
  });

  it.each([
    ["no project.json", undefined],
    ["a project.json that holds null", "null"],
    ["a project.json that holds a number", "5"],
  ])("asks for `vercel link` with %s", (_, text) => {
    if (text !== undefined) link(text);
    expect(() => linkedProject({ cwd: dir })).toThrow(
      "this directory is not linked to a Vercel project: run `vercel link`.",
    );
  });

  it("asks for `vercel link` when the link has no projectId", () => {
    link(JSON.stringify({ orgId: "team_a" }));
    expect(() => linkedProject({ cwd: dir })).toThrow(
      ".vercel/project.json has no projectId: run `vercel link`.",
    );
  });

  it("names a link that is not JSON", () => {
    link("{");
    expect(() => linkedProject({ cwd: dir })).toThrow(
      `${join(dir, ".vercel", "project.json")} is not valid JSON.`,
    );
  });
});

describe("readJsonFile", () => {
  it("is undefined for a missing file or one that holds no object", () => {
    expect(readJsonFile(join(dir, "none.json"))).toBeUndefined();
    writeFileSync(join(dir, "null.json"), "null");
    expect(readJsonFile(join(dir, "null.json"))).toBeUndefined();
    writeFileSync(join(dir, "x.json"), '{"framework":"nextjs"}');
    expect(readJsonFile(join(dir, "x.json"))).toEqual({ framework: "nextjs" });
  });
});

describe("vercelApi", () => {
  it("names the endpoint and exit code of a failed call, never its response", async () => {
    const { ctx } = vercel(() => ({ stdout: FAKE, code: 1 }));
    const failure = await vercelApi(ctx, "/v9/projects/prj_1?teamId=team_a").catch(
      (error: Error) => error.message,
    );
    expect(failure).toBe(
      "vercel api /v9/projects/prj_1 failed (exit 1). Is the Vercel CLI signed in (`vercel login`)?",
    );
  });

  it("names the endpoint of an answer that is not JSON", async () => {
    const { ctx } = vercel(() => ({ stdout: FAKE, code: 0 }));
    await expect(vercelApi(ctx, "/v9/projects/prj_1")).rejects.toThrow(
      "vercel api /v9/projects/prj_1 did not answer with JSON.",
    );
  });
});

describe("listEnvs", () => {
  it("lists the first page's metadata in the team's scope, never asking to decrypt", async () => {
    const { ctx, calls } = vercel(() => ({
      stdout: JSON.stringify({
        envs: [{ id: "env_1", key: "A", type: "encrypted", target: "preview", value: FAKE }],
        pagination: { next: 123 },
      }),
      code: 0,
    }));
    const listed = await listEnvs(ctx, { id: "prj_1", query: "?teamId=team_a" });
    expect(calls.map((c) => c.args)).toEqual([
      ["api", "/v10/projects/prj_1/env?teamId=team_a", "--raw"],
    ]);
    expect(listed.truncated).toBe(true);
    expect(listed.envs.map((v) => [v.key, v.target])).toEqual([["A", ["preview"]]]);
    expect(JSON.stringify(listed)).not.toContain(FAKE);
  });
});

it("envVarMeta keeps no value from an API variable", () => {
  const meta = envVarMeta({ id: "env_1", key: "S", type: "encrypted", target: [], value: FAKE });
  expect(JSON.stringify(meta)).not.toContain(FAKE);
  expect(Object.keys(meta)).not.toContain("value");
});

it("nonEmptyString keeps a non-empty string only", () => {
  expect(nonEmptyString("a")).toBe("a");
  for (const value of ["", undefined, null, 3, {}]) expect(nonEmptyString(value)).toBeUndefined();
});

describe("previewOwnSecretsCheck", () => {
  const facts = (...envs: { key: string; target: string[] }[]) => ({
    project: "app",
    framework: "nextjs",
    envs: envs.map((v, i) => ({ id: `env_${i}`, type: "encrypted", ...v })),
  });

  it("warns, in the order given, of each key that is one variable for Production and Preview", async () => {
    const check = previewOwnSecretsCheck(["B", "A", "C"]);
    // `stack doctor` names a check that throws by its name.
    expect(check.name).toBe("previewOwnSecrets");
    const h = facts(
      { key: "A", target: ["production", "preview"] },
      { key: "B", target: ["production", "preview", "development"] },
      { key: "C", target: ["production"] },
      { key: "C", target: ["preview"] },
      { key: "D", target: ["production", "preview"] },
    );
    expect(await check(h)).toEqual(
      ["B", "A"].map((key) => ({
        severity: "warning",
        message: `${key} is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.`,
      })),
    );
  });
});
