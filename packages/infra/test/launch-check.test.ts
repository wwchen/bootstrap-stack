import type { StackPackage } from "@wwchen/stack";
import { afterEach, describe, expect, it, vi } from "vitest";
import { check } from "../src/launch/check.ts";
import { deployStep } from "../src/launch/deploy.ts";
import { launch } from "../src/launch/index.ts";
import { fakeContext } from "./helpers/context.ts";
import {
  CONNECTED,
  fakeRun,
  liveEnding,
  readyApp,
  siteUp,
  unfinishedEnding,
  writeFiles,
} from "./helpers/launch.ts";
import { type ServiceOptions, services, type VercelProject } from "./helpers/services.ts";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "health-token-of-production";
const URL_ASKED = "https://my-app.vercel.app/api/health";
const [CHECKED] = liveEnding();
const NOT_THE_APP =
  "not the app: if Vercel asks for a sign-in there, turn Deployment Protection off for production.";
const PROJECT = { id: "prj_1", name: "my-app", orgId: "team_1" };

const withHealth = (name: string): StackPackage => ({
  name: `@acme/${name}`,
  runtime: { health: { from: `@acme/${name}/health`, name } },
});
const DATABASE = withHealth("databaseCheck");

const token = (more: Partial<VercelProject["envs"][number]> = {}) => ({
  id: "env_1",
  key: "HEALTH_TOKEN",
  type: "encrypted",
  target: ["production"],
  value: TOKEN,
  ...more,
});

/** Vercel's own domain and one of the app's. */
const domains = ({ verified }: { verified: boolean }) => {
  const serves = { redirect: null, gitBranch: null, customEnvironmentId: null };
  return [
    { name: "my-app.vercel.app", verified: true, ...serves },
    { name: "www.my-app.example.com", verified, ...serves },
  ];
};

const redirect = (status: number, location: string) =>
  new Response(null, { status, headers: { location } });
const signInPage = (status = 200) =>
  new Response("<!doctype html><title>Log in</title>", { status });

/** A `fetch` that records each request and gives the answers in turn, the last one from then on. */
function site(...answers: (Response | Error)[]) {
  const requests: {
    url: string;
    method: string;
    authorization: string | null;
    init: RequestInit;
  }[] = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const { url, method, headers } = new Request(input, init);
    requests.push({ url, method, authorization: headers.get("authorization"), init });
    const answer = answers[Math.min(requests.length, answers.length) - 1];
    if (!answer || answer instanceof Error) throw answer;
    return answer.clone();
  };
  return { fetch: vi.fn(fetch), requests, urls: () => requests.map(({ url }) => url) };
}

type Options = {
  packages?: StackPackage[];
  project?: Partial<VercelProject>;
  basePath?: string;
};

/** `check` of a live app that answers as `at` does. */
async function checked(at: ReturnType<typeof site>, opts: Options = {}) {
  const { packages, project = { envs: [token()] }, basePath } = opts;
  const waits: number[] = [];
  const fake = await fakeRun({
    ...readyApp({ project }),
    packages,
    modules: { "next.config.app.ts": { default: { basePath } } },
    seams: {
      fetch: at.fetch,
      wait: async (ms) => {
        waits.push(ms);
      },
    },
  });
  await fake.run.use(PROJECT);
  return { ...(await check(fake.run)), waits, run: fake.run };
}

describe("what the site is asked", () => {
  it("asks with HEALTH_TOKEN, at production's address, under the base path", async () => {
    const at = site(Response.json({ ok: true, db: "up", migrations: "current" }));
    const { ok, lines } = await checked(at, { packages: [DATABASE], basePath: "/app" });
    expect(at.requests).toMatchObject([
      {
        url: "https://my-app.vercel.app/app/api/health",
        method: "GET",
        authorization: `Bearer ${TOKEN}`,
      },
    ]);
    expect(lines).toEqual([CHECKED]);
    expect(ok).toBe(true);
  });

  it("asks at the app's own domain", async () => {
    const at = site(Response.json({ ok: true }));
    await checked(at, { project: { domains: domains({ verified: true }) } });
    expect(at.urls()).toEqual(["https://www.my-app.example.com/api/health"]);
    expect(at.requests[0]?.authorization).toBeNull();
  });

  // Another account's app is what may answer there, and would be sent the token.
  it("does not ask at a domain that Vercel has not verified", async () => {
    const at = site(Response.json({ ok: true }));
    const project = { envs: [token()], domains: domains({ verified: false }) };
    const { ok, run } = await checked(at, { project });
    expect(at.urls()).toEqual([URL_ASKED]);
    expect(ok).toBe(true);
    expect(await deployStep(run).look()).toEqual({
      is: "done",
      detail: "https://my-app.vercel.app",
    });
  });

  it("follows a redirect on the same origin, the token with it", async () => {
    const at = site(redirect(308, "/api/health/"), Response.json({ ok: true, db: "up" }));
    const { ok, lines } = await checked(at, { packages: [DATABASE] });
    expect(at.urls()).toEqual([URL_ASKED, `${URL_ASKED}/`]);
    expect(at.requests[1]?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(lines).toEqual([CHECKED]);
    expect(ok).toBe(true);
  });

  it("follows no more than three", async () => {
    const at = site(redirect(307, "/api/health"));
    const { ok, lines } = await checked(at);
    expect(at.requests).toHaveLength(4);
    expect(lines[0]).toBe(`${URL_ASKED} answered 307, ${NOT_THE_APP}`);
    expect(ok).toBe(false);
  });

  it.each([
    ["another host", "https://vercel.com/sso-api?url=my-app"],
    ["the same host without encryption", "http://my-app.vercel.app/api/health"],
    ["another host, by its name alone", "//other-app.vercel.app/api/health"],
    ["nothing that is an address", "https://"],
  ])("does not follow one to %s", async (_, location) => {
    const at = site(redirect(302, location));
    const { ok, lines, waits } = await checked(at);
    expect(at.urls()).toEqual([URL_ASKED]);
    expect(at.requests[0]?.init.redirect).toBe("manual");
    expect(lines[0]).toBe(`${URL_ASKED} answered 302, ${NOT_THE_APP}`);
    expect(waits).toEqual([]);
    expect(ok).toBe(false);
  });
});

describe("what the site answers", () => {
  it.each([
    ["down", { ok: true, db: "down", migrations: "current" }, ["db is down"]],
    ["pending", { ok: true, db: "up", migrations: "pending" }, ["migrations is pending"]],
    ["unknown", { ok: true, database: "unknown" }, ["database is unknown"]],
    [
      "both",
      { ok: true, db: "down", migrations: "unknown" },
      ["db is down", "migrations is unknown"],
    ],
  ])("is not live while a check says down, pending or unknown: %s", async (_, body, said) => {
    const at = site(Response.json(body));
    const { ok, lines, waits } = await checked(at, { packages: [DATABASE] });
    expect(ok).toBe(false);
    expect(lines).toEqual([CHECKED, ...said.map((what) => `database check: ${what}`)]);
    expect(waits).toEqual([]);
  });

  it("names no package's check when there are several", async () => {
    const at = site(Response.json({ ok: true, db: "down", queue: "up" }));
    const { ok, lines } = await checked(at, { packages: [DATABASE, withHealth("queueCheck")] });
    expect(ok).toBe(false);
    expect(lines).toEqual([CHECKED, "health check: db is down"]);
  });

  it.each([
    ["the token is unset", []],
    ["it is a secret", [token({ type: "sensitive" })]],
    ["it is not the deployment's", [token({ value: "another" })]],
  ])("says the database was not checked when it cannot read the token: %s", async (_, envs) => {
    const at = site(Response.json({ ok: true }));
    const { ok, lines } = await checked(at, { packages: [DATABASE], project: { envs } });
    expect(lines).toEqual([
      "Checked: the site answers; the database was not checked; setup check: no errors, no warnings",
    ]);
    expect(ok).toBe(true);
    const sent = envs[0]?.type === "encrypted" ? "Bearer another" : null;
    expect(at.requests.map(({ authorization }) => authorization)).toEqual([sent]);
  });

  it("says that several checks were not made", async () => {
    const at = site(Response.json({ ok: true }));
    const packages = [DATABASE, withHealth("queueCheck")];
    const { ok, lines } = await checked(at, { packages, project: {} });
    expect(lines).toEqual([
      "Checked: the site answers; the health checks were not made; setup check: no errors, no warnings",
    ]);
    expect(ok).toBe(true);
  });

  it.each([
    ["401", signInPage(401), 401],
    ["200 with HTML", signInPage(), 200],
    ["JSON of another app's", Response.json({ status: "fine" }), 200],
    ["JSON that is not well", Response.json({ ok: false }), 200],
    ["JSON that is no object", Response.json(null), 200],
    ["another host", redirect(302, "https://vercel.com/sso-api"), 302],
  ])(
    "says an address that answers with a sign-in page is not live: %s",
    async (_, answer, status) => {
      const at = site(answer);
      const on = readyApp({ project: { envs: [token()] } });
      const { ctx, out } = fakeContext({ ...on, packages: [DATABASE] });
      expect(await launch(ctx, [], siteUp({ fetch: at.fetch }))).toBe(1);
      expect(out).toContain(`${URL_ASKED} answered ${status}, ${NOT_THE_APP}`);
      expect(out.at(-1)).toBe("setup check: no errors, no warnings");
      expect(out.join("\n")).not.toContain("Live");
      expect(at.requests).toHaveLength(1);
    },
  );
});

describe("a site that is not up yet", () => {
  const refused = () => new TypeError("fetch failed");
  // What Vercel answers at an address it has not yet pointed at the deployment.
  const notFound = () => new Response("DEPLOYMENT_NOT_FOUND", { status: 404 });

  it("waits for the site to come up", async () => {
    const at = site(
      refused(),
      notFound(),
      signInPage(503),
      Response.json({ ok: true, db: "up", migrations: "current" }),
    );
    const { ok, lines, waits } = await checked(at, { packages: [DATABASE] });
    expect(waits).toEqual([5000, 5000, 5000]);
    expect(lines).toEqual([CHECKED]);
    expect(ok).toBe(true);
  });

  it.each([
    ["does not answer", refused(), "did not answer"],
    ["answers 404", notFound(), "answered 404"],
    ["answers 503", signInPage(503), "answered 503"],
    ["answers 500, whatever it says", Response.json({ ok: true }, { status: 500 }), "answered 500"],
  ])("gives up after 24 tries on one that %s", async (_, answer, said) => {
    const at = site(answer);
    const { ok, lines, waits } = await checked(at);
    expect(at.requests).toHaveLength(24);
    expect(waits).toHaveLength(23);
    expect(lines).toEqual([
      `After 24 tries, ${URL_ASKED} ${said}.`,
      "setup check: no errors, no warnings",
    ]);
    expect(ok).toBe(false);
  });

  it("gives each request ten seconds, and asks again after one that took longer", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort());
    const at = site(Response.json({ ok: true }));
    at.fetch.mockImplementationOnce(async (_, init) => {
      init?.signal?.throwIfAborted();
      return Response.json({ ok: true });
    });
    const { ok, waits } = await checked(at);
    expect(timeout.mock.calls).toEqual([[10_000], [10_000]]);
    expect(waits).toEqual([5000]);
    expect(ok).toBe(true);
  });

  it("asks again when the answer breaks off", async () => {
    const broken = new Response(
      new ReadableStream({ start: (controller) => controller.error(new Error("socket closed")) }),
    );
    const at = site(Response.json({ ok: true }));
    at.fetch.mockResolvedValueOnce(broken);
    const { ok, waits } = await checked(at);
    expect(waits).toEqual([5000]);
    expect(ok).toBe(true);
  });
});

describe("the token", () => {
  it("is in no line when a request fails with it", async () => {
    const at = site(new TypeError(`Headers.append: "Bearer ${TOKEN}" is an invalid header value.`));
    const { lines } = await checked(at);
    expect(lines[0]).toBe(`After 24 tries, ${URL_ASKED} did not answer.`);
    expect(lines.join("\n")).not.toContain(TOKEN);
  });

  // `fetch` refuses such a header before it asks anything, and its message holds the value.
  it("is left out when no header can hold it", async () => {
    const at = site(Response.json({ ok: true }));
    const project = { envs: [token({ value: "health\ntoken" })] };
    const { ok, lines } = await checked(at, { packages: [DATABASE], project });
    expect(at.requests.map(({ authorization }) => authorization)).toEqual([null]);
    expect(lines[0]).toContain("the database was not checked");
    expect(ok).toBe(true);
  });
});

describe("the setup check", () => {
  const says = (severity: "error" | "warning" | "info", ...messages: string[]): StackPackage => ({
    name: "@acme/setup",
    doctorChecks: [async () => messages.map((message) => ({ severity, message }))],
  });
  const up = () => site(Response.json({ ok: true }));

  it("is not live with an error from the doctor, and lists it", async () => {
    const { ok, lines } = await checked(up(), {
      project: { framework: null },
      packages: [says("error", "Preview has no DATABASE_URL."), says("warning", "one")],
    });
    expect(ok).toBe(false);
    expect(lines).toEqual([
      "Checked: the site answers; setup check: 2 errors, 1 warning",
      expect.stringMatching(/^setup check: The project's framework preset is Other, not Next\.js/),
      "setup check: Preview has no DATABASE_URL.",
    ]);
  });

  it("says how many warnings, and is live", async () => {
    const packages = [says("warning", "one", "two"), says("info", "three")];
    const { ok, lines } = await checked(up(), { packages });
    expect(ok).toBe(true);
    expect(lines).toEqual(["Checked: the site answers; setup check: no errors, 2 warnings"]);
  });

  it("is not live when a check fails, and names it", async () => {
    async function brokenCheck(): Promise<never> {
      throw new Error("no answer");
    }
    const packages = [{ name: "@acme/setup", doctorChecks: [brokenCheck] }];
    const { ok, lines } = await checked(up(), { packages });
    expect(ok).toBe(false);
    expect(lines).toEqual([
      "Checked: the site answers; setup check: no errors, no warnings, 1 check failed",
      "setup check: @acme/setup: brokenCheck: no answer",
    ]);
  });

  it("is made though the site is not the app", async () => {
    const { lines } = await checked(site(signInPage(401)), { project: { framework: null } });
    expect(lines).toEqual([
      `${URL_ASKED} answered 401, ${NOT_THE_APP}`,
      "setup check: 1 error, no warnings",
      expect.stringMatching(/^setup check: The project's framework preset is Other/),
    ]);
  });
});

describe("the ending of stack launch", () => {
  const mail = (what?: string): StackPackage => ({
    name: "@acme/mail",
    launch: async (run) => {
      run.note("Preview has no STRIPE_KEY.");
      const state = what ? ({ is: "owner", what } as const) : ({ is: "done" } as const);
      const look = async () => state;
      return {
        steps: [{ name: "mail", when: "before-settings", look, do: async () => undefined }],
      };
    },
  });

  it("exits 1 when something is left, and says the app is live but not finished", async () => {
    const { ctx, out } = fakeContext({ ...readyApp(), packages: [mail("add these records.")] });
    expect(await launch(ctx, [], siteUp())).toBe(1);
    expect(out.slice(-6)).toEqual([
      ...unfinishedEnding(),
      "",
      "Still to do:",
      "  add these records.",
      "Preview has no STRIPE_KEY.",
    ]);
  });

  it("exits 1 when the check fails, and names the rest", async () => {
    const { ctx, out } = fakeContext({ ...readyApp(), packages: [mail()] });
    const { fetch } = site(signInPage(401));
    expect(await launch(ctx, [], siteUp({ fetch }))).toBe(1);
    expect(out.at(-1)).toBe("Preview has no STRIPE_KEY.");
    expect(out.join("\n")).not.toContain("Live");
  });

  it("names the page an app under a base path is at", async () => {
    const { ctx, out } = fakeContext({
      ...readyApp(),
      modules: { "next.config.app.ts": { default: { basePath: "/app" } } },
    });
    expect(await launch(ctx, [], siteUp())).toBe(0);
    expect(out.at(-1)).toBe("Live: https://my-app.vercel.app/app");
  });

  it("checks nothing after a run that stopped", async () => {
    const at = site(Response.json({ ok: true }));
    const { ctx, out } = fakeContext(readyApp({ live: false, typed: ["n"] }));
    expect(await launch(ctx, [], siteUp({ fetch: at.fetch }))).toBe(1);
    expect(out.at(-1)).toBe("Nothing was made.");
    expect(at.requests).toEqual([]);
  });

  it("says when it could not check, and still names what is left", async () => {
    let looked = false;
    const packages = [mail("add these records.")];
    const { ctx, out } = fakeContext({
      ...readyApp(),
      packages,
      // The deploy step's look asks for the address too.
      answer: (_, args) => {
        if (!args[1]?.includes("/domains")) return undefined;
        const refused = looked;
        looked = true;
        return refused ? { stdout: "", code: 1 } : undefined;
      },
    });
    expect(await launch(ctx, [], siteUp())).toBe(1);
    expect(out.join("\n")).toContain("Not checked: vercel api /v9/projects/prj_1/domains failed");
    expect(out.join("\n")).not.toContain("Live");
    expect(out).toContain("  add these records.");
  });

  // A `vercel api` call that names no account goes to the team the tool last worked in.
  it("checks an app in a personal account", async () => {
    const { cwd } = readyApp();
    const link = { projectId: "prj_1", orgId: "user_1", projectName: "my-app" };
    writeFiles(cwd, { ".vercel/project.json": JSON.stringify(link) });
    const projects: ServiceOptions["projects"] = [
      { name: "my-app", accountId: "user_1", ...CONNECTED, live: true },
    ];
    const { ctx, out } = fakeContext({ cwd, on: services({ cwd, personal: true, projects }) });
    expect(await launch(ctx, [], siteUp())).toBe(0);
    expect(out.slice(-2)).toEqual(liveEnding());
  });
});
