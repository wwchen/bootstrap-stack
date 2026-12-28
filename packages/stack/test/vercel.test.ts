import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecOptions } from "../src/stack/contracts.ts";
import {
  allEnvs,
  envVarMeta,
  linkedProject,
  listEnvs,
  nonEmptyString,
  previewOwnSecretsCheck,
  readEnvValue,
  readJsonFile,
  type VercelContext,
  vercelApi,
  vercelCreate,
  vercelList,
  writeProjectLink,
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

describe("vercelList", () => {
  it("reads every page of a list", async () => {
    const items = [{ id: "prj_1" }, { id: "prj_2" }];
    const { ctx, calls } = vercel(() => ({ stdout: JSON.stringify(items), code: 0 }));
    expect(await vercelList(ctx, "/v9/projects?teamId=team_1")).toEqual(items);
    expect(calls.map((c) => c.args)).toEqual([
      ["api", "/v9/projects?teamId=team_1", "--paginate", "--raw"],
    ]);
    const single = vercel(() => ({ stdout: JSON.stringify({ projects: items }), code: 0 }));
    await expect(vercelList(single.ctx, "/v9/projects?teamId=team_1")).rejects.toThrow(
      "vercel api /v9/projects did not answer with a list.",
    );
  });
});

describe("allEnvs", () => {
  it("lists every page's metadata in the team's scope, and no value", async () => {
    const { ctx, calls } = vercel(() => ({
      stdout: JSON.stringify([
        { id: "env_1", key: "A", type: "encrypted", target: ["production"], value: FAKE },
        { id: "env_2", key: "B", type: "sensitive", target: "preview", value: FAKE },
      ]),
      code: 0,
    }));
    const envs = await allEnvs(ctx, { id: "prj_1", query: "?teamId=team_1" });
    expect(calls.map((c) => c.args)).toEqual([
      ["api", "/v10/projects/prj_1/env?teamId=team_1", "--paginate", "--raw"],
    ]);
    expect(envs.map((v) => [v.id, v.key, v.target])).toEqual([
      ["env_1", "A", ["production"]],
      ["env_2", "B", ["preview"]],
    ]);
    expect(JSON.stringify(envs)).not.toContain(FAKE);
  });
});

describe("readEnvValue", () => {
  it("reads one value, and undefined for one Vercel will not show", async () => {
    const project = { id: "prj_1", query: "?teamId=team_1" };
    const read = async (answer: object) => {
      const { ctx, calls } = vercel(() => ({ stdout: JSON.stringify(answer), code: 0 }));
      const value = await readEnvValue(ctx, project, "env_1");
      expect(calls.map((c) => c.args)).toEqual([
        ["api", "/v1/projects/prj_1/env/env_1?teamId=team_1", "--raw"],
      ]);
      return value;
    };
    expect(await read({ id: "env_1", type: "encrypted", value: "a@example.com" })).toBe(
      "a@example.com",
    );
    expect(await read({ id: "env_1", type: "sensitive" })).toBeUndefined();
    expect(await read({ id: "env_1", type: "sensitive", value: "" })).toBeUndefined();
  });
});

describe("vercelCreate", () => {
  it("creates with the body on stdin", async () => {
    const { ctx, calls } = vercel(() => ({ stdout: JSON.stringify({ id: "prj_1" }), code: 0 }));
    const body = { name: "my-app", framework: "nextjs" };
    expect(await vercelCreate(ctx, "/v11/projects?teamId=team_1", body)).toEqual({ id: "prj_1" });
    expect(calls).toEqual([
      {
        args: ["api", "/v11/projects?teamId=team_1", "-X", "POST", "--input", "-", "--raw"],
        options: { input: JSON.stringify(body) },
      },
    ]);
  });

  it("names the endpoint and exit code of a failed call, never what was sent or answered", async () => {
    const { ctx } = vercel(() => ({ stdout: FAKE, code: 1 }));
    const failure = await vercelCreate(ctx, "/v11/projects?teamId=team_1", { value: FAKE }).catch(
      (error: Error) => error.message,
    );
    expect(failure).toContain("vercel api /v11/projects failed (exit 1).");
    expect(failure).not.toContain(FAKE);
  });
});

describe("writeProjectLink", () => {
  it("writes the link and no other file", () => {
    rmSync(join(dir, ".vercel"), { recursive: true });
    const written = { projectId: "prj_1", orgId: "team_1", projectName: "my-app" };
    writeProjectLink(dir, written);
    expect(readdirSync(dir, { recursive: true }).sort()).toEqual([
      ".vercel",
      join(".vercel", "project.json"),
    ]);
    expect(readJsonFile(join(dir, ".vercel", "project.json"))).toEqual(written);
    expect(linkedProject({ cwd: dir })).toEqual({ id: "prj_1", query: "?teamId=team_1" });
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
