import type { LaunchStep, LaunchVariable, StackPackage, VercelTarget } from "@wwchen/stack";
import { describe, expect, it, vi } from "vitest";
import { launch } from "../src/launch/index.ts";
import { ownVariables, settingsStep } from "../src/launch/settings.ts";
import { fakeContext } from "./helpers/context.ts";
import {
  CONNECTED,
  fakeRun,
  linkedApp,
  liveEnding,
  RUNBOOK_AT,
  siteUp,
  unfinishedEnding,
  writeFiles,
} from "./helpers/launch.ts";
import { git, type ServiceOptions, services, type VercelProject } from "./helpers/services.ts";

const GO_AHEAD = "Go ahead? [y/N]";
const BOTH: VercelTarget[] = ["production", "preview"];
/** The first line of the list when no setting is on it. */
const DEPLOY_ALONE = "  1. deploy to production";
/** What a run does after the settings of an app that has never run. */
const DEPLOYED = ["  ✓ 2  https://my-app.vercel.app", "", ...liveEnding()];
const LINE = "set Production's and Preview's settings on Vercel, with different secrets";
const STRIPE = "STRIPE_KEY for Production, this app's own (Enter leaves it out):";

const NOTE =
  "Production has no STRIPE_KEY: this app's own variable. Set it in Vercel if the app needs it.";

type Envs = VercelProject["envs"];
type Options = {
  /** What `.env.example` holds below the stack's blocks; without it, the app has no such line. */
  own?: string;
  envs?: Envs;
  live?: true;
  typed?: string[];
  env?: Record<string, string>;
  args?: string[];
};

/** An app linked to its Vercel project, which deploys from its repository, and the services it is at. */
function app({ own, envs, live, typed }: Options = {}) {
  const cwd = linkedApp();
  if (own !== undefined) {
    writeFiles(cwd, {
      ".env.example": `# BEGIN:stack\nAPP_URL=\n# END:stack\n\n# This app's own.\n${own}`,
    });
    git(cwd, "commit", "--quiet", "--all", "--message", "chore: own variables");
  }
  const project: NonNullable<ServiceOptions["projects"]>[number] = {
    name: "my-app",
    ...CONNECTED,
    ...(envs && { envs }),
    ...(live && { live }),
  };
  const on = services({ cwd, typed, projects: [project] });
  return { cwd, on, envs: () => on.state.projects[0]?.envs ?? [] };
}

/** A package for each list of variables. */
const packages = (lists: LaunchVariable[][]): StackPackage[] =>
  lists.map((variables, index) => ({
    name: `@acme/part-${index + 1}`,
    launch: async () => ({ variables }),
  }));

/** `launch` with `variables`, behind a step that takes a while, during which `meanwhile` happens. */
async function launchedAfterSlowStep(
  at: ReturnType<typeof app>,
  variables: LaunchVariable[],
  meanwhile: () => void,
) {
  let done = false;
  const slow: LaunchStep = {
    name: "slow",
    when: "before-settings",
    look: async () => (done ? { is: "done" } : { is: "todo", line: "take a while", byHand: "" }),
    async do() {
      meanwhile();
      done = true;
      return undefined;
    },
  };
  const { ctx, out, err } = fakeContext({
    cwd: at.cwd,
    on: at.on,
    packages: [{ name: "@acme/slow", launch: async () => ({ variables, steps: [slow] }) }],
  });
  const code = await launch(ctx, [], siteUp());
  return { code, out, err };
}

/** A production deployment of the app's project. */
const LIVE = {
  uid: "dpl_1",
  url: "my-app-abc123.vercel.app",
  state: "READY",
  inspectorUrl: "https://vercel.com/acme/my-app/dpl_1",
  projectId: "prj_1",
  target: "production",
};

/** `launch` over `at`, with a package for each list of variables. */
async function launched(
  at: ReturnType<typeof app>,
  lists: LaunchVariable[][],
  opts: Pick<Options, "env" | "args"> = {},
) {
  const { ctx, out, err } = fakeContext({
    cwd: at.cwd,
    on: at.on,
    env: opts.env,
    packages: packages(lists),
  });
  const code = await launch(ctx, opts.args ?? [], siteUp());
  return { code, out, err, asked: at.on.asked.map((a) => a.question.trim()) };
}

const made = (name: string, environments = BOTH): LaunchVariable => ({
  name,
  environments,
  value: "made",
});
const valued = (
  name: string,
  value: (environment: VercelTarget) => string | undefined,
  more: Partial<LaunchVariable> = {},
): LaunchVariable => ({
  name,
  environments: BOTH,
  value: async (environment) => value(environment),
  ...more,
});
const there = (key: string, target: VercelTarget[], more: Partial<Envs[number]> = {}) => ({
  id: `env_${key}`,
  key,
  type: "sensitive",
  target,
  ...more,
});

const adds = (at: ReturnType<typeof app>) =>
  at.on.calls.filter((call) => call.command === "vercel" && call.args[0] === "env");
const added = (name: string, environment: string, stored = "--sensitive") => [
  "env",
  "add",
  name,
  "--environment",
  environment,
  stored,
  "--yes",
];

describe("stack launch's settings", () => {
  it("sets each variable for each environment that lacks it", async () => {
    const at = app({ typed: ["y"] });
    const { code, out, err } = await launched(at, [
      [made("A")],
      [
        valued("B", () => "shared-value", { environments: [...BOTH, "development"] }),
        valued("C", () => "c-value", { environments: ["production"], readable: true }),
      ],
    ]);
    expect(code).toBe(0);
    expect(out).toContain(`  1. ${LINE}`);
    expect(out.slice(-5)).toEqual(["  ✓ 1  6 settings", ...DEPLOYED]);
    expect(adds(at).map((call) => call.args)).toEqual([
      added("A", "production"),
      added("A", "preview"),
      added("B", "production"),
      added("B", "preview"),
      added("B", "development"),
      added("C", "production", "--no-sensitive"),
    ]);
    expect(
      adds(at)
        .slice(2)
        .map((call) => call.options),
    ).toMatchObject([
      { input: "shared-value" },
      { input: "shared-value" },
      { input: "shared-value" },
      { input: "c-value" },
    ]);
    // The tool writes several lines for each variable it adds.
    for (const call of adds(at)) expect(call.options?.quiet).toBe(true);
    expect(err).toEqual([]);
    expect(out.join("\n")).not.toContain("Environment Variable");
    // Only the readable one can be read back.
    const { run } = await fakeRun({ cwd: at.cwd, on: at.on });
    await run.use({ id: "prj_1", name: "my-app", orgId: "team_1" });
    expect(await run.read("C", "production")).toBe("c-value");
    expect(await run.read("A", "production")).toBeUndefined();
  });

  it("makes a different 32-byte value for each environment", async () => {
    const at = app({ typed: ["y"] });
    await launched(at, [[made("A")]]);
    const [one, other] = at.envs().map((v) => v.value ?? "");
    expect(Buffer.from(one ?? "", "base64")).toHaveLength(32);
    expect(Buffer.from(other ?? "", "base64")).toHaveLength(32);
    expect(Buffer.from(one ?? "", "base64").toString("base64")).toBe(one);
    expect(one).not.toBe(other);
  });

  it("writes in the order the packages list them", async () => {
    const at = app({ typed: ["y"] });
    await launched(at, [[made("Z"), made("B")], [made("A")]]);
    expect(at.on.changes).toEqual([
      "vercel env add Z production",
      "vercel env add Z preview",
      "vercel env add B production",
      "vercel env add B preview",
      "vercel env add A production",
      "vercel env add A preview",
      "vercel deploy my-app",
    ]);
  });

  it("leaves a variable that is there, whatever it holds", async () => {
    const envs = [there("A", ["production", "preview"], { value: "" })];
    const at = app({ envs, typed: ["y"] });
    const { code, out, asked } = await launched(at, [[made("A")]]);
    expect(code).toBe(0);
    expect(out).toContain(DEPLOY_ALONE);
    expect(asked).toEqual([GO_AHEAD]);
    expect(at.on.changes).toEqual(["vercel deploy my-app"]);
  });

  it("counts one set for a single branch as missing", async () => {
    const envs = [
      there("A", ["production"]),
      there("A", ["preview"], { id: "env_branch", gitBranch: "topic" }),
    ];
    const at = app({ envs, typed: ["y"] });
    const { out } = await launched(at, [[made("A")]]);
    expect(out).toContain("  1. set Preview's settings on Vercel");
    expect(at.on.changes).toEqual(["vercel env add A preview", "vercel deploy my-app"]);
    expect(out.slice(-5)).toEqual(["  ✓ 1  2 settings", ...DEPLOYED]);
  });

  it("names only Production when it is the one that is written", async () => {
    const at = app({ typed: ["n"] });
    const variable = made("A", ["production", "development"]);
    const { out, code } = await launched(at, [[variable]]);
    expect(code).toBe(1);
    expect(out).toContain("  1. set Production's settings on Vercel");
    expect(at.on.changes).toEqual([]);
  });

  it("shows no step for an app with no variables", async () => {
    const at = app({ typed: ["y"] });
    const { out, code } = await launched(at, []);
    expect(code).toBe(0);
    expect(out).toContain(DEPLOY_ALONE);
    expect(at.on.changes).toEqual(["vercel deploy my-app"]);
  });

  it("asks for a value only where it is missing", async () => {
    const value = vi.fn(async (environment: VercelTarget) => `for-${environment}`);
    const envs = [there("A", ["production"])];
    const declined = app({ envs, typed: ["n"] });
    await launched(declined, [[{ name: "A", environments: BOTH, value }]]);
    expect(value).not.toHaveBeenCalled();

    const at = app({ envs, typed: ["y"] });
    await launched(at, [[{ name: "A", environments: BOTH, value }]]);
    expect(value.mock.calls).toEqual([["preview"]]);
  });

  it("goes on without a required value nobody has", async () => {
    const at = app({ typed: ["y"] });
    const url = valued("DATABASE_URL", (e) => (e === "preview" ? undefined : "postgres://x"));
    const { code, out } = await launched(at, [[url, made("A")]]);
    expect(code).toBe(1);
    expect(at.on.changes).toEqual([
      "vercel env add DATABASE_URL production",
      "vercel env add A production",
      "vercel env add A preview",
      "vercel deploy my-app",
    ]);
    expect(out.slice(-8)).toEqual([
      "  ! 1  Only you can: Preview has no DATABASE_URL",
      "  ✓ 2  https://my-app.vercel.app",
      "",
      ...unfinishedEnding(),
      "",
      "Still to do:",
      "  Preview has no DATABASE_URL",
    ]);
    expect(out.join("\n")).not.toContain("✗");

    const { run } = await fakeRun(app());
    await run.use({ id: "prj_1", name: "my-app", orgId: "team_1" });
    expect(await settingsStep(run, [url]).do()).toEqual({
      is: "owner",
      what: "Preview has no DATABASE_URL",
    });
  });

  it("leaves out an optional variable with no value, and sets it once there is one", async () => {
    let key: string | undefined;
    const variables = [[valued("A", () => key, { environments: ["production"], optional: true })]];
    const at = app({ typed: ["y"] });
    const without = await launched(at, variables);
    expect(without.code).toBe(0);
    expect(at.on.changes).toEqual(["vercel deploy my-app"]);
    expect(without.out.slice(-5)).toEqual(["  ✓ 1  0 settings", ...DEPLOYED]);

    key = "a-key";
    const repositories = [{ name: "you/my-app" }];
    const next = { ...at, on: services({ cwd: at.cwd, typed: ["y"], repositories }) };
    next.on.state.projects.push(...at.on.state.projects);
    const withOne = await launched(next, variables);
    expect(withOne.code).toBe(0);
    expect(next.on.changes).toEqual(["vercel env add A production", "vercel deploy my-app"]);
  });

  it("does not count an optional variable as missing from a live app", async () => {
    const at = app({ live: true });
    const { code, out } = await launched(at, [[valued("A", () => "x", { optional: true })]]);
    expect(code).toBe(0);
    expect(out.slice(-3)).toEqual(["Everything is in place.", ...liveEnding()]);
  });

  it("on a live app names what is missing and sets nothing", async () => {
    const value = vi.fn(async () => "x");
    const at = app({ live: true, envs: [there("A", ["production"])] });
    const { code, out, asked } = await launched(at, [
      [made("A"), { name: "B", environments: ["production"], value }],
    ]);
    expect(code).toBe(1);
    expect(asked).toEqual([]);
    expect(at.on.changes).toEqual([]);
    expect(value).not.toHaveBeenCalled();
    expect(out.slice(-3)).toEqual([
      "Still to do:",
      "  Preview has no A\n  Production has no B\n  docs/runbook.md, §3 has how to set them.",
      RUNBOOK_AT,
    ]);
  });

  it("stops at the variable Vercel refuses, by name and never by value", async () => {
    const at = app({ typed: ["y"] });
    const { ctx, out, err } = fakeContext({
      cwd: at.cwd,
      on: at.on,
      packages: packages([[made("A"), valued("B", () => "a-secret-value"), made("C")]]),
      answer: (_, args) =>
        args[2] === "B"
          ? { stdout: '{"reason":"refused"}\n', stderr: "Error: no room left.\n", code: 1 }
          : undefined,
    });
    expect(await launch(ctx, [], siteUp())).toBe(1);
    expect(out.slice(-2)).toEqual([
      "  ✗ 1  settings: vercel env add B for Production failed (exit 1): what it said is above.",
      "Run this again to carry on from here.",
    ]);
    // A CLI that finds a coding agent puts its refusal on stdout.
    expect(err).toEqual(['Error: no room left.\n{"reason":"refused"}']);
    expect(at.on.changes).toEqual(["vercel env add A production", "vercel env add A preview"]);
    expect([...out, ...err].join("\n")).not.toContain("a-secret-value");
  });

  it("sets nothing when production goes live during an earlier step", async () => {
    const at = app({ typed: ["y"] });
    const value = vi.fn(async () => "x");
    const { code, out } = await launchedAfterSlowStep(
      at,
      [{ name: "B", environments: BOTH, value }],
      () => at.on.state.deployments.push(LIVE),
    );
    expect(code).toBe(1);
    expect(value).not.toHaveBeenCalled();
    expect(at.on.changes).toEqual([]);
    expect(out).toContain(
      "  ! 2  Only you can: Production has no B\n       Preview has no B\n       docs/runbook.md, §3 has how to set them.",
    );
    expect(out.slice(-3)).toEqual([
      "Still to do:",
      "  Production has no B\n  Preview has no B\n  docs/runbook.md, §3 has how to set them.",
      RUNBOOK_AT,
    ]);
  });

  it("notes the app's own that a run could not set on an app gone live", async () => {
    const at = app({ own: "STRIPE_KEY=\n", typed: ["sk-1", "y"] });
    const { code, out } = await launchedAfterSlowStep(at, [], () =>
      at.on.state.deployments.push(LIVE),
    );
    expect(code).toBe(0);
    expect(at.on.changes).toEqual([]);
    expect(out).toContain(
      "Production has no STRIPE_KEY: this app's own variable. Set it in Vercel if the app needs it.",
    );
  });

  it("leaves a variable the owner adds during an earlier step", async () => {
    const at = app({ typed: ["y"] });
    const value = vi.fn(async (environment: VercelTarget) => `for-${environment}`);
    const { code } = await launchedAfterSlowStep(
      at,
      [{ name: "B", environments: BOTH, value }],
      () => at.envs().push(there("B", ["preview"])),
    );
    expect(code).toBe(0);
    expect(value.mock.calls).toEqual([["production"]]);
    expect(at.on.changes).toEqual(["vercel env add B production", "vercel deploy my-app"]);
  });

  it("stores one of the app's own with a public prefix as readable", async () => {
    const own = "NEXT_PUBLIC_A=\nVITE_B=\nMY_PUBLIC_C=\n";
    const at = app({ own, typed: ["a", "b", "c", "y"] });
    const { code } = await launched(at, []);
    expect(code).toBe(0);
    expect(adds(at).map((call) => call.args)).toEqual([
      added("NEXT_PUBLIC_A", "production", "--no-sensitive"),
      added("VITE_B", "production", "--no-sensitive"),
      added("MY_PUBLIC_C", "production"),
    ]);
  });

  it("puts no secret in an argument or a line", async () => {
    const at = app({ own: "STRIPE_KEY=\n", typed: ["sk-typed-secret", "y"] });
    const { code, out, err } = await launched(at, [
      [made("A"), valued("B", (e) => `secret-of-${e}`)],
      [made("C")],
    ]);
    expect(code).toBe(0);
    const values = at.envs().map((v) => v.value ?? "");
    expect(values).toHaveLength(7);
    expect(values).toContain("sk-typed-secret");
    const shown = JSON.stringify([at.on.calls.map((call) => call.args), out, err]);
    for (const value of values) expect(shown).not.toContain(value);
  });
});

describe("the app's own variables", () => {
  it("reads the names below and between the stack's blocks", () => {
    const text = [
      "FIRST=",
      "# BEGIN:stack",
      "APP_URL=",
      "# END:stack",
      "# COMMENTED=",
      "  SPACED = x",
      "BETWEEN=",
      "# BEGIN:@wwchen/stack-db",
      "DATABASE_URL=",
      "# END:@wwchen/stack-db",
      "STRIPE_KEY=\r",
      "STRIPE_KEY=",
      "not a variable",
    ].join("\n");
    expect(ownVariables(text)).toEqual(["FIRST", "SPACED", "BETWEEN", "STRIPE_KEY"]);
  });

  it("asks for the app's own before the first deploy", async () => {
    const at = app({ own: "STRIPE_KEY=\n", typed: ["sk-1", "y"] });
    const { code, out, asked } = await launched(at, []);
    expect(code).toBe(0);
    expect(asked).toEqual([STRIPE, GO_AHEAD]);
    expect(at.on.asked[0]?.options).toEqual({ hidden: true });
    expect(out).toContain("  1. set Production's settings on Vercel");
    expect(adds(at).map((call) => call.args)).toEqual([added("STRIPE_KEY", "production")]);
    expect(at.envs()[0]?.value).toBe("sk-1");
    expect(out.join("\n")).not.toContain("Production has no STRIPE_KEY");
    expect(out.join("\n")).toContain("Preview has no STRIPE_KEY");
  });

  it("leaves out the one Enter is pressed for", async () => {
    const at = app({ own: "STRIPE_KEY=\n", typed: ["", "y"] });
    const { code, out, asked } = await launched(at, []);
    expect(code).toBe(0);
    expect(asked).toEqual([STRIPE, GO_AHEAD]);
    expect(at.on.changes).toEqual(["vercel deploy my-app"]);
    expect(out).toContain(DEPLOY_ALONE);
    expect(out).toContain(NOTE);
  });

  it("takes one in launch's environment, and the list names it", async () => {
    const at = app({ own: "STRIPE_KEY=\n", typed: ["y"] });
    const { out, asked } = await launched(at, [], { env: { STRIPE_KEY: "sk-env" } });
    expect(asked).toEqual([GO_AHEAD]);
    expect(out).toContain("Taken from your environment: STRIPE_KEY");
    expect(at.envs()[0]?.value).toBe("sk-env");
  });

  it("asks for nothing with no terminal", async () => {
    const at = app({ own: "STRIPE_KEY=\n" });
    const { code, out } = await launched(at, [], { args: ["--yes"] });
    expect(code).toBe(0);
    expect(at.on.changes).toEqual(["vercel deploy my-app"]);
    expect(out).toContain(NOTE);
  });

  it("notes each of the app's own that Production or Preview lacks", async () => {
    const at = app({ own: "STRIPE_KEY=\n", live: true, typed: [] });
    const { code, out, asked } = await launched(at, []);
    expect(code).toBe(0);
    expect(asked).toEqual([]);
    expect(at.on.changes).toEqual([]);
    expect(out.slice(-2)).toEqual([
      "Production has no STRIPE_KEY: this app's own variable. Set it in Vercel if the app needs it.",
      "Preview has no STRIPE_KEY: this app's own variable. Set it in Vercel if a preview needs it.",
    ]);
  });

  it("does not take a name a package lists for one of the app's own", async () => {
    const at = app({ own: "A=\n", typed: ["y"] });
    const { asked, out } = await launched(at, [[made("A", ["production"])]]);
    expect(asked).toEqual([GO_AHEAD]);
    expect(out.join("\n")).not.toContain("this app's own");
  });

  it("counts the app's own that are there among the settings", async () => {
    const envs = [there("STRIPE_KEY", ["production", "preview"])];
    const at = app({ own: "STRIPE_KEY=\n", envs });
    const { run } = await fakeRun({ cwd: at.cwd, on: at.on });
    await run.use({ id: "prj_1", name: "my-app", orgId: "team_1" });
    expect(await settingsStep(run, []).look()).toEqual({ is: "done", detail: "2 settings" });
  });

  it("has none with no .env.example", async () => {
    const { run } = await fakeRun();
    expect(await settingsStep(run, []).look()).toEqual({ is: "done", detail: "0 settings" });
  });
});
