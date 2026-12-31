import { describe, expect, it } from "vitest";
import type { Project } from "../src/launch/run.ts";
import { fakeRun } from "./helpers/launch.ts";

const project: Project = { id: "prj_1", name: "my-app", orgId: "team_1" };

type Api = {
  link?: Record<string, unknown>;
  envs?: Record<string, unknown>[];
  deployments?: unknown;
  domains?: Record<string, unknown>[];
  value?: string;
};

/** A run whose `vercel api` answers from `api`, which a test may change between two looks. */
async function onVercel(api: Api) {
  const paths: string[] = [];
  const fake = await fakeRun({
    answer: (_, args) => {
      const path = String(args[1]);
      paths.push(path);
      const answer = path.startsWith("/v9/projects/prj_1/domains")
        ? (api.domains ?? [])
        : path.startsWith("/v9/projects/prj_1")
          ? { id: "prj_1", name: "renamed", link: api.link }
          : path.startsWith("/v10/projects/prj_1/env")
            ? (api.envs ?? [])
            : path.startsWith("/v6/deployments")
              ? { deployments: "deployments" in api ? api.deployments : [] }
              : { id: "env_1", value: api.value };
      return { stdout: JSON.stringify(answer), code: 0 };
    },
  });
  return { ...fake, paths };
}

const domain = (name: string, more: Record<string, unknown> = {}) => ({
  name,
  verified: true,
  redirect: null,
  gitBranch: null,
  customEnvironmentId: null,
  ...more,
});

describe("what the run knows of the project", () => {
  it("knows nothing until it takes up a project", async () => {
    const { run, calls } = await onVercel({});
    expect(run.project).toBeUndefined();
    expect(run.live).toBe(false);
    expect(run.has("DATABASE_URL", "production")).toBe(false);
    expect(await run.read("EMAIL_FROM", "production")).toBeUndefined();
    expect(await run.address()).toBeUndefined();
    expect(run.query("?")).toBe("");
    expect(calls).toEqual([]);
  });

  it("reads the project, its variables and whether production has run", async () => {
    const api: Api = { link: { type: "github", org: "you", repo: "my-app" } };
    const { run, paths } = await onVercel(api);
    await run.use(project);
    expect(run.project).toEqual({ ...project, name: "renamed", repository: "you/my-app" });
    expect(run.live).toBe(false);
    expect(paths).toEqual([
      "/v9/projects/prj_1?teamId=team_1",
      "/v10/projects/prj_1/env?teamId=team_1",
      "/v6/deployments?projectId=prj_1&target=production&state=READY&limit=1&teamId=team_1",
    ]);

    api.deployments = [{ uid: "dpl_1" }];
    api.envs = [{ id: "env_1", key: "DATABASE_URL", target: ["production"] }];
    api.link = undefined;
    await run.refresh();
    expect(run.live).toBe(true);
    expect(run.has("DATABASE_URL", "production")).toBe(true);
    expect(run.project?.repository).toBeUndefined();
  });

  it("calls for no team on a personal account", async () => {
    const { run, paths } = await onVercel({});
    await run.use({ ...project, orgId: "user_1" });
    expect(paths.join("\n")).not.toContain("teamId");
  });

  // The other commands follow the folder's link by themselves.
  it("names a personal account to every `vercel api` call, and to nothing else", async () => {
    const { run, calls } = await onVercel({});
    run.scope = "acme";
    await run.use({ ...project, orgId: "user_1" });
    expect(calls).toHaveLength(3);
    for (const { args } of calls) expect(args.slice(-2)).toEqual(["--scope", "acme"]);
    await run.exec("vercel", ["env", "add", "A"]);
    await run.exec("gh", ["api", "user"]);
    expect(calls.slice(3).map((c) => c.args)).toEqual([
      ["env", "add", "A"],
      ["api", "user"],
    ]);
  });

  it("does not take a project connected elsewhere for one connected to nothing", async () => {
    const { run } = await onVercel({ link: { type: "gitlab", projectName: "my-app" } });
    await run.use(project);
    expect(run.project?.repository).toBe("gitlab");
  });

  // Taking an answer it cannot read for "never deployed" would let the run change an app that is live.
  it("stops when it cannot tell whether production has run", async () => {
    const { run } = await onVercel({ deployments: undefined });
    await expect(run.use(project)).rejects.toThrow("vercel api /v6/deployments did not answer");
  });

  it("has a variable only for the whole of an environment", async () => {
    const { run } = await onVercel({
      envs: [
        { id: "1", key: "DATABASE_URL", target: ["production", "preview"] },
        { id: "2", key: "EMAIL_FROM", target: ["preview"], gitBranch: "topic" },
      ],
    });
    await run.use(project);
    expect(run.has("DATABASE_URL", "production")).toBe(true);
    expect(run.has("DATABASE_URL", "preview")).toBe(true);
    expect(run.has("DATABASE_URL", "development")).toBe(false);
    expect(run.has("EMAIL_FROM", "preview")).toBe(false);
  });

  it("reads one value, by the id of the environment's own variable", async () => {
    const api: Api = {
      value: "My App <login@mail.example.com>",
      envs: [
        { id: "branch", key: "EMAIL_FROM", target: ["preview"], gitBranch: "topic" },
        { id: "whole", key: "EMAIL_FROM", target: ["preview"] },
      ],
    };
    const { run, paths } = await onVercel(api);
    await run.use(project);
    expect(await run.read("EMAIL_FROM", "preview")).toBe("My App <login@mail.example.com>");
    expect(paths.at(-1)).toBe("/v1/projects/prj_1/env/whole?teamId=team_1");
    const looked = paths.length;
    expect(await run.read("EMAIL_FROM", "production")).toBeUndefined();
    expect(paths).toHaveLength(looked);
    api.value = undefined;
    expect(await run.read("EMAIL_FROM", "preview")).toBeUndefined();
  });

  it.each([
    ["the app's own domain", [domain("my-app.vercel.app"), domain("www.my-app.example.com")]],
    [
      "the shortest of them",
      [domain("www.my-app.example.com.au"), domain("www.my-app.example.com")],
    ],
    [
      "one that serves production itself",
      [
        domain("a.co", { redirect: "www.my-app.example.com" }),
        domain("b.co", { gitBranch: "topic" }),
        domain("c.co", { customEnvironmentId: "env_1" }),
        // Another account's app may be what answers there.
        domain("d.co", { verified: false }),
        domain("www.my-app.example.com"),
      ],
    ],
  ])("takes for production's address %s", async (_, domains) => {
    const { run, paths } = await onVercel({ domains });
    await run.use(project);
    expect(await run.address()).toBe("https://www.my-app.example.com");
    expect(paths.at(-1)).toBe("/v9/projects/prj_1/domains?teamId=team_1");
  });

  it("falls back to Vercel's own name for the project", async () => {
    const { run } = await onVercel({
      domains: [domain("my-app-acme.vercel.app"), domain("my-app.vercel.app")],
    });
    await run.use(project);
    expect(await run.address()).toBe("https://my-app.vercel.app");
  });

  it("keeps a note once", async () => {
    const { run } = await onVercel({});
    run.note("Preview has no STRIPE_KEY.");
    run.note("Preview has no STRIPE_KEY.");
    expect(run.notes).toEqual(["Preview has no STRIPE_KEY."]);
  });
});
