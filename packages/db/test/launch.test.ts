import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Env,
  LaunchPart,
  LaunchRun,
  LaunchState,
  LaunchVariable,
  VercelTarget,
} from "@wwchen/stack";
import { describe, expect, it, onTestFinished } from "vitest";
import db from "../src/stack.ts";
import { fakeCli, hostOf, neonCalls, urlOf } from "./helpers/fake-cli.ts";

/** A variable Vercel has and will not show. */
const SECRET = null;

type Options = Parameters<typeof fakeCli>[0] & {
  live?: boolean;
  /** Production's variables on Vercel, by name. */
  vercel?: Record<string, string | null>;
  /** The options `launch` was given, by name. */
  options?: Record<string, string>;
  /** What a person types, one line a question; without it there is no terminal. */
  typed?: string[];
  /** What the folder's `.neon` holds; no file without it. */
  link?: Record<string, unknown>;
};

/** The database's part over a `LaunchRun` in a temp folder and the fake Neon CLI. Questions, options and the environment are answered as infra's run answers them. */
async function launchRun({
  live = false,
  env = {},
  vercel = {},
  options = {},
  typed,
  link,
  ...neon
}: Options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "stack-db-launch-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  if (link) writeFileSync(join(cwd, ".neon"), JSON.stringify(link));
  const t = fakeCli(neon);
  const lines = typed && [...typed];
  const asked: string[] = [];
  const taken: string[] = [];
  const notes: string[] = [];
  const answers = new Map<string, string>();
  const runEnv: Env = { PATH: "/bin" };

  const run: LaunchRun = {
    cwd,
    env: runEnv,
    exec: t.deps.exec,
    log: t.deps.log,
    error: t.deps.error,
    importApp: () => Promise.reject(new Error("the part imports nothing of the app's")),
    packages: [],
    app: { name: "my-app", title: "My App", basePath: "" },
    live,
    address: async () => undefined,
    has: (name, environment) => environment === "production" && name in vercel,
    read: async (name, environment) => {
      return (environment === "production" && vercel[name]) || undefined;
    },
    async ask(question) {
      if (!lines) return undefined;
      asked.push(question);
      const line = lines.shift();
      if (line === undefined) throw new Error(`a question no test expects: ${question}`);
      return line;
    },
    given(name) {
      if (env[name] !== undefined && !taken.includes(name)) taken.push(name);
      return env[name];
    },
    unused(name) {
      if (taken.includes(name)) taken.splice(taken.indexOf(name), 1);
    },
    option: (name) => options[name],
    async answer({ question, option = "", choices, suggested, problem }) {
      const held = answers.get(option);
      if (held !== undefined) return held;
      const given = options[option];
      for (;;) {
        let answer: string | undefined;
        if (given === undefined) {
          const line = await run.ask(question);
          if (line === undefined) throw new Error(`this run needs --${option}: ${question}`);
          const picked = choices ? choices[Number(line) - 1]?.value : line;
          answer = line === "" ? suggested : picked;
        } else {
          const named = choices?.find(({ value, label }) => value === given || label === given);
          answer = choices ? named?.value : given;
        }
        const wrong = answer === undefined ? "choose one" : problem?.(answer);
        if (answer !== undefined && !wrong) {
          answers.set(option, answer);
          return answer;
        }
        if (given !== undefined) throw new Error(`--${option}: ${wrong}`);
        t.out.push(String(wrong));
      }
    },
    note: (text) => {
      if (!notes.includes(text)) notes.push(text);
    },
  };

  const part = (await db().launch(run)) as Required<LaunchPart>;
  const [project, shared] = part.steps;
  if (!project || !shared) throw new Error("the part lacks a step");
  /** Every step's look, in order, as `launch` begins: what each found, or what it threw. */
  const look = async () => {
    const found: (LaunchState | Error)[] = [];
    for (const step of part.steps) {
      const state = await step.look().catch((error: Error) => error);
      found.push(state);
      if (state instanceof Error) break;
    }
    return found;
  };
  return {
    ...t,
    run,
    part,
    project,
    /** The step of the `seed` and `preview` branches. */
    shared,
    look,
    asked,
    taken,
    notes,
    cwd,
    vercel,
    /** What the folder's `.neon` holds. */
    link: () => {
      const path = join(cwd, ".neon");
      return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
    },
    /** What a variable's function gives for an environment. */
    value: (name: string, environment: VercelTarget) => {
      const variable = part.variables.find((v) => v.name === name) as LaunchVariable;
      if (typeof variable.value !== "function") throw new Error(`${name} has no function`);
      return variable.value(environment);
    },
    /** What was created at Neon: the calls that make a project or a branch, and the seed's child. */
    made: () =>
      t.calls
        .filter(({ args }) => args[1] === "create" || args.includes("seed"))
        .map(({ command, args }) => [command, ...args].join(" "))
        .filter((line) => !line.startsWith("neon connection-string")),
  };
}

const HOST = "PRODUCTION_DATABASE_HOST";
const POOLED = "DATABASE_URL";
const UNPOOLED = "DATABASE_URL_UNPOOLED";
const LINKED = { projectId: "p-1", orgId: "org-1" };
const MY_APP = { id: "p-1", name: "my-app" };
const OTHER_APP = { id: "p-2", name: "other-app" };
const TWO_ORGS = [
  { id: "org-1", name: "Mine" },
  { id: "org-2", name: "Work" },
];
/** The branches as `stack neon seed` and `reset-preview` leave them. */
const BRANCHES = {
  branches: ["production", "seed", "preview"],
  parents: { seed: "production", preview: "seed" },
};
/** A linked folder whose project has every branch. */
const READY = { link: LINKED, projects: [MY_APP, OTHER_APP], ...BRANCHES };
const taken = (where = "") =>
  `Neon already has my-app${where}. Type it again to use that one, or, at a terminal, another name:`;
const EXPORTED = "  NEON_PROJECT_ID names the Neon project other-app. Is it this app's? [y/N] ";

const messageOf = (state: unknown) => (state instanceof Error ? state.message : undefined);

describe("Neon's tool", () => {
  it("is signed in as the login `neon me` gives, else the email", async () => {
    const accountOf = async (me?: Record<string, unknown>) => {
      const t = await launchRun({ me });
      const [tool] = t.part.tools;
      const account = await tool?.account(t.run.exec);
      // Any other command may open a browser for one who is signed out.
      expect(neonCalls(t.calls)).toEqual([["me", "--output", "json"]]);
      expect(t.screen).toEqual([]);
      return account;
    };
    expect(await accountOf({ login: "you", email: "you@example.com" })).toBe("you");
    expect(await accountOf({ login: "", email: "you@example.com" })).toBe("you@example.com");
    // What an organization's key answers names no person.
    expect(await accountOf({ account_id: "org-1", auth_method: "api_key_org" })).toBe("");
    expect(await accountOf()).toBeUndefined();
  });

  it("is named with the line that installs it, and nothing runs before the looks", async () => {
    const t = await launchRun({ env: { NEON_PROJECT_ID: "p-2" } });
    expect(t.part.tools).toEqual([
      {
        service: "Neon",
        command: "neon",
        install: "npm install --global neonctl@latest",
        minimum: "9.23.0",
        signIn: ["login"],
        account: expect.any(Function),
      },
    ]);
    expect(t.part.steps.map(({ name, when }) => ({ name, when }))).toEqual([
      { name: "Neon project", when: "before-settings" },
      { name: "seed and preview", when: "before-settings" },
    ]);
    expect(t.calls).toEqual([]);
    expect(t.taken).toEqual([]);
  });
});

describe("the Neon project", () => {
  it("creates the project and links the folder to it", async () => {
    const t = await launchRun({ projects: [OTHER_APP], defaultBranch: "main" });
    expect(await t.look()).toEqual([
      {
        is: "todo",
        line: "create the Neon project my-app (aws-us-east-1)",
        byHand: "Production has no database: docs/runbook.md §2.",
      },
      {
        is: "todo",
        line: "build its seed and preview databases",
        byHand: expect.any(String),
      },
    ]);
    expect(t.made()).toEqual([]);
    expect(t.link()).toBeUndefined();

    expect(await t.project.do()).toBeUndefined();
    expect(neonCalls(t.calls).filter((args) => args[1] === "create")).toEqual([
      [
        "projects",
        "create",
        "--name",
        "my-app",
        "--region-id",
        "aws-us-east-1",
        "--org-id",
        "org-1",
        "--no-secrets",
        "--output",
        "json",
      ],
    ]);
    expect(t.link()).toEqual({ projectId: "proj-new-2", orgId: "org-1" });
    expect(await t.project.look()).toEqual({ is: "done", detail: "my-app" });
    expect(t.asked).toEqual([]);
  });

  it("creates it in the region --region gives", async () => {
    const t = await launchRun({ options: { region: "aws-eu-central-1" } });
    expect(await t.project.look()).toMatchObject({
      line: "create the Neon project my-app (aws-eu-central-1)",
    });
    await t.project.do();
    expect(t.projects).toMatchObject([{ name: "my-app", region_id: "aws-eu-central-1" }]);
  });

  it("asks which organization when there is more than one", async () => {
    const line = "create the Neon project my-app (aws-us-east-1) in Work";
    const asks = await launchRun({ orgs: TWO_ORGS, typed: ["2"] });
    expect(await asks.project.look()).toMatchObject({ line });
    // A second look has the answer.
    expect(await asks.project.look()).toMatchObject({ line });
    expect(asks.asked).toEqual(["Which Neon organization is this app's?"]);
    await asks.project.do();
    expect(asks.link()).toEqual({ projectId: "proj-new-1", orgId: "org-2" });

    for (const given of ["org-2", "Work"]) {
      const t = await launchRun({ orgs: TWO_ORGS, options: { "neon-org": given } });
      expect(await t.project.look()).toMatchObject({ line });
    }
    const wrong = await launchRun({ options: { "neon-org": "Work" } });
    await expect(wrong.project.look()).rejects.toThrow("--neon-org: choose one");
  });

  it("asks before using a project that has the name", async () => {
    const projects = [MY_APP, OTHER_APP];
    const use = {
      is: "todo",
      line: "link this folder to the Neon project my-app",
      byHand: expect.any(String),
      live: true,
    };
    const same = await launchRun({ projects, typed: ["my-app"] });
    expect(await same.project.look()).toEqual(use);
    expect(await same.project.look()).toEqual(use);
    expect(same.asked).toEqual([taken()]);
    await same.project.do();
    expect(same.link()).toEqual(LINKED);
    expect(same.made()).toEqual([]);
    expect(await same.project.look()).toEqual({ is: "done", detail: "my-app" });

    const another = await launchRun({ projects, typed: ["shop"] });
    expect(await another.project.look()).toMatchObject({
      line: "create the Neon project shop (aws-us-east-1)",
    });

    for (const given of ["p-1", "my-app"]) {
      const t = await launchRun({ projects, options: { "neon-project": given } });
      expect(await t.project.look()).toEqual(use);
    }
    const nobody = await launchRun({ projects });
    await expect(nobody.project.look()).rejects.toThrow(`needs --neon-project: ${taken()}`);
  });

  it("says how a project gets another name when the option cannot give one", async () => {
    const options = { "neon-project": "shop" };
    const t = await launchRun({ projects: [MY_APP], options });
    await expect(t.project.look()).rejects.toThrow(
      "if this app has none, leave the option out at a terminal, where another name than my-app can be typed. Then run this again.",
    );
    // With the name free, leaving the option out is enough.
    const free = await launchRun({ projects: [OTHER_APP], options });
    await expect(free.project.look()).rejects.toThrow(
      "if this app has none, leave the option out. Then run this again.",
    );
  });

  it("looks for the name in every organization, and says where it is", async () => {
    const projects = [MY_APP, OTHER_APP];
    const which = "Which Neon organization is this app's?";
    const use = { line: "link this folder to the Neon project my-app in Mine", live: true };
    const t = await launchRun({ orgs: TWO_ORGS, projects, typed: ["2", "my-app"] });
    expect(await t.project.look()).toMatchObject(use);
    expect(t.asked).toEqual([which, taken(" in Mine")]);
    await t.project.do();
    expect(t.link()).toEqual(LINKED);
    expect(t.made()).toEqual([]);

    const another = await launchRun({ orgs: TWO_ORGS, projects, typed: ["2", "shop"] });
    expect(await another.project.look()).toMatchObject({
      line: "create the Neon project shop (aws-us-east-1) in Work",
    });

    // Both have one: the id says which.
    const both = [...projects, { id: "p-4", name: "my-app", org_id: "org-2" }];
    const two = await launchRun({ orgs: TWO_ORGS, projects: both, typed: ["2", "my-app", "p-1"] });
    expect(await two.project.look()).toMatchObject(use);
    expect(two.asked).toEqual([which, ...Array(2).fill(taken(" in Mine and in Work"))]);
    expect(two.out).toEqual([
      "2 Neon projects are named my-app. Give the id of one: p-1 in Mine, p-4 in Work.",
    ]);
    // So does the organization, given with the name.
    const options = { "neon-org": "Work", "neon-project": "my-app" };
    const given = await launchRun({ orgs: TWO_ORGS, projects: both, options });
    expect(await given.project.look()).toMatchObject({
      line: "link this folder to the Neon project my-app in Work",
    });
  });

  it("goes by the project the folder was linked to while the yes was waited for", async () => {
    const file = { projectId: "p-2", orgId: "org-1", git: { follow: true } };
    // One to create, and one to link to.
    for (const typed of [["shop"], ["my-app"]]) {
      const t = await launchRun({ projects: [MY_APP, OTHER_APP], ...BRANCHES, typed });
      expect(await t.project.look()).toMatchObject({ is: "todo" });
      writeFileSync(join(t.cwd, ".neon"), JSON.stringify(file));
      await t.project.do();
      expect(t.made()).toEqual([]);
      expect(t.link()).toEqual(file);

      const before = t.calls.length;
      expect(await t.look()).toEqual([
        { is: "done", detail: "other-app" },
        { is: "done", detail: "seed, preview" },
      ]);
      expect(await t.value(POOLED, "production")).toBe(urlOf("production", true));
      const later = t.calls.slice(before).map(({ args }) => args.join(" "));
      expect(later.filter((line) => !line.includes("p-2"))).toEqual([]);

      // It is checked as one the look had found.
      t.vercel[HOST] = hostOf("other", false);
      await expect(t.project.look()).rejects.toThrow("the Neon project other-app is at");
    }
  });

  it("asks for the id of one of two projects that have the name", async () => {
    const projects = [MY_APP, { id: "p-3", name: "my-app" }];
    const t = await launchRun({ projects, typed: ["my-app", "p-3"] });
    expect(await t.project.look()).toMatchObject({ live: true });
    expect(t.asked).toEqual([taken(), taken()]);
    expect(t.out).toEqual(["2 Neon projects are named my-app. Give the id of one: p-1, p-3."]);
    await t.project.do();
    expect(t.link()).toEqual({ projectId: "p-3", orgId: "org-1" });

    const given = await launchRun({ projects, options: { "neon-project": "my-app" } });
    await expect(given.project.look()).rejects.toThrow(
      "--neon-project: 2 Neon projects are named my-app. Give the id of one: p-1, p-3.",
    );
  });

  it("finds the project --neon-project names in any organization, though nothing has the app's name", async () => {
    const projects = [OTHER_APP, { id: "p-4", name: "shop", org_id: "org-2" }];
    for (const given of ["shop", "p-4"]) {
      const options = { "neon-project": given };
      const t = await launchRun({ orgs: TWO_ORGS, projects, options });
      expect(await t.project.look()).toMatchObject({
        line: "link this folder to the Neon project shop in Work",
      });
      await t.project.do();
      expect(t.link()).toEqual({ projectId: "p-4", orgId: "org-2" });
      expect(t.asked).toEqual([]);
    }
  });

  it("asks whether the project NEON_PROJECT_ID names is this app's", async () => {
    const projects = [OTHER_APP, { id: "p-3", name: "shop" }];
    const env = { NEON_PROJECT_ID: "p-2" };
    const yes = await launchRun({ env, projects, typed: ["y"] });
    expect(await yes.project.look()).toMatchObject({
      line: "link this folder to the Neon project other-app",
      live: true,
    });
    await yes.project.look();
    expect(yes.asked).toEqual([EXPORTED]);
    expect(yes.taken).toEqual(["NEON_PROJECT_ID"]);
    await yes.project.do();
    expect(yes.link()).toEqual({ projectId: "p-2", orgId: "org-1" });
    expect(yes.made()).toEqual([]);

    const which =
      "Which Neon project is this app's? Type its name or its id, or a name for one to create:";
    const no = await launchRun({ env, projects, typed: ["n", "shop"] });
    expect(await no.project.look()).toMatchObject({
      line: "link this folder to the Neon project shop",
    });
    expect(no.taken).toEqual([]);
    await no.project.look();
    expect(no.asked).toEqual([EXPORTED, which]);
    expect(no.taken).toEqual([]);
    const none = await launchRun({ env, projects, typed: ["", ""] });
    expect(await none.project.look()).toMatchObject({
      line: "create the Neon project my-app (aws-us-east-1)",
    });

    const nobody = await launchRun({ env, projects });
    await expect(nobody.project.look()).rejects.toThrow(
      /needs --neon-project: NEON_PROJECT_ID names the Neon project other-app\./,
    );
  });

  it("reads NEON_PROJECT_ID only where the folder and the options name no project", async () => {
    const env = { NEON_PROJECT_ID: "p-2" };
    const linked = await launchRun({ ...READY, env });
    expect(await linked.look()).toEqual([
      { is: "done", detail: "my-app" },
      { is: "done", detail: "seed, preview" },
    ]);
    const options = { "neon-project": "my-app" };
    const named = await launchRun({ projects: [MY_APP, OTHER_APP], env, options });
    expect(await named.project.look()).toMatchObject({
      line: "link this folder to the Neon project my-app",
    });
    expect([...linked.taken, ...named.taken]).toEqual([]);
    expect([...linked.asked, ...named.asked]).toEqual([]);
  });

  it("stops at a project this account cannot see, with the tool's own words on the screen", async () => {
    const given = {
      ".neon": { link: { projectId: "p-gone" } },
      NEON_PROJECT_ID: { env: { NEON_PROJECT_ID: "p-gone" } },
      "--neon-project": { options: { "neon-project": "p-gone" } },
    };
    for (const [name, options] of Object.entries(given)) {
      const t = await launchRun({ projects: [OTHER_APP], typed: [], ...options });
      const [state, ...others] = await t.look();
      expect(messageOf(state)).toContain(
        `${name} names the Neon project p-gone, and neon projects get failed (exit 1): what it said is above.`,
      );
      expect(others).toEqual([]);
      expect(t.screen).toEqual(["ERROR: project not found"]);
      expect(t.made()).toEqual([]);
    }
  });

  it("stops at an option that names something else than the app's project", async () => {
    const at = async (options: Record<string, string>, more: Options = {}) => {
      const t = await launchRun({ ...READY, orgs: TWO_ORGS, options, ...more });
      return t.project.look().catch(messageOf);
    };
    const done = { is: "done", detail: "my-app" };
    expect(await at({ "neon-project": "my-app", "neon-org": "Mine" })).toEqual(done);
    expect(await at({ "neon-project": "p-1", region: "aws-us-east-1" })).toEqual(done);
    const again = "Run this again without the option to go on with that one.";
    expect(await at({ "neon-project": "other-app" })).toBe(
      `--neon-project other-app: this app's Neon project is my-app. ${again}`,
    );
    const elsewhere = `--neon-org Work: this app's Neon project is my-app, in another organization. ${again}`;
    expect(await at({ "neon-org": "Work" })).toBe(elsewhere);
    const both = { "neon-org": "Work", "neon-project": "my-app" };
    expect(await at(both, { link: undefined })).toBe(elsewhere);
    const typed = { link: undefined, typed: ["my-app"] };
    expect(await at({ "neon-org": "Work" }, typed)).toBe(elsewhere);
    const exported = { link: undefined, env: { NEON_PROJECT_ID: "p-1" }, typed: ["y"] };
    expect(await at({ "neon-org": "Work" }, exported)).toBe(elsewhere);
    expect(await at({ region: "aws-eu-central-1" })).toBe(
      `--region aws-eu-central-1: this app's Neon project is my-app, in aws-us-east-1. ${again}`,
    );
  });

  it("keeps what else a .neon that names no project holds, but for a branch", async () => {
    const t = await launchRun({ link: { git: { follow: true }, branch: "main" } });
    expect(await t.project.look()).toMatchObject({ is: "todo" });
    await t.project.do();
    expect(t.link()).toEqual({
      projectId: "proj-new-1",
      orgId: "org-1",
      git: { follow: true },
    });
  });

  it("never makes a second database", async () => {
    const projects = [OTHER_APP, MY_APP, { id: "p-4", name: "my-app", org_id: "org-2" }];
    const vercel = { [POOLED]: SECRET, [HOST]: hostOf("production", false) };
    const link = {
      is: "todo",
      line: "link this folder to the Neon project my-app",
      byHand: expect.any(String),
      live: true,
    };
    const which = "Production has a database. Which Neon project is it?";
    for (const live of [false, true]) {
      const t = await launchRun({ live, projects, vercel, typed: ["2"] });
      expect(await t.project.look()).toEqual(link);
      expect(t.asked).toEqual([which]);
      await t.project.do();
      expect(t.link()).toEqual(LINKED);
      expect(t.made()).toEqual([]);
    }
    // A run cut short after the first of the settings leaves the host alone, or one URL.
    for (const [name, value] of Object.entries({ ...vercel, [UNPOOLED]: SECRET })) {
      const settings = { [HOST]: hostOf("production", false), [name]: value };
      const t = await launchRun({ projects: [], vercel: settings, typed: [] });
      await expect(t.project.look()).rejects.toThrow("Production has a database");
      expect(t.made()).toEqual([]);
    }

    // Every organization's are offered, with where each is.
    const work = await launchRun({ orgs: TWO_ORGS, projects, vercel, typed: ["3"] });
    expect(await work.project.look()).toMatchObject({
      line: "link this folder to the Neon project my-app in Work",
    });
    const options = { "neon-org": "Work" };
    const org = await launchRun({ orgs: TWO_ORGS, projects, vercel, options, typed: ["1"] });
    expect(await org.project.look()).toMatchObject({
      line: "link this folder to the Neon project my-app in Work",
    });
    // None of these.
    const none = await launchRun({ projects, vercel, typed: ["3"] });
    await expect(none.project.look()).rejects.toThrow(
      "Production has a database, and `launch` makes no second one.",
    );
    // The one NEON_PROJECT_ID names, refused, is not offered again.
    const env = { NEON_PROJECT_ID: "p-2" };
    const refused = await launchRun({ env, projects, vercel, typed: ["n", "1"] });
    expect(await refused.project.look()).toEqual(link);
    expect(refused.taken).toEqual([]);
    for (const t of [work, org, none, refused]) expect(t.made()).toEqual([]);
  });

  it("makes no database when Production is given one after the first look", async () => {
    const t = await launchRun({ projects: [OTHER_APP], typed: ["1"] });
    expect(await t.project.look()).toMatchObject({
      line: "create the Neon project my-app (aws-us-east-1)",
    });
    Object.assign(t.vercel, { [POOLED]: SECRET, [HOST]: hostOf("production", false) });
    expect(await t.project.look()).toMatchObject({
      line: "link this folder to the Neon project other-app",
    });
    await t.project.do();
    expect(t.made()).toEqual([]);
  });

  it("stops when Production's host is not this project's", async () => {
    const ours = hostOf("production", false);
    const wrong = {
      [`is ${hostOf("other", false)}`]: hostOf("other", false),
      // A whole connection string holds the host, and a password.
      [`is ${hostOf("another", true)}`]: urlOf("another", true),
      "is not a host": "not a host",
      "is not set": undefined,
      "cannot be read": SECRET,
    };
    for (const [found, host] of Object.entries(wrong)) {
      const vercel = { [POOLED]: SECRET, ...(host !== undefined && { [HOST]: host }) };
      const t = await launchRun({ ...READY, vercel });
      const [state, ...others] = await t.look();
      const doubt = `Production's ${HOST} ${found}, and the Neon project my-app is at ${ours}.`;
      expect(messageOf(state)).toContain(doubt);
      expect(messageOf(state)).not.toContain("s3cret");
      expect(others).toEqual([]);

      if (host === SECRET) continue;
      const live = await launchRun({ ...READY, vercel, live: true });
      const [owner, branches] = await live.look();
      expect(owner).toEqual({ is: "owner", what: expect.stringContaining(doubt) });
      // Another app's branches are nothing to say of this one.
      expect(branches).toEqual({ is: "done" });
    }

    // The host alone, stored as a secret, says that there is a database and not which.
    const secret = await launchRun({ ...READY, vercel: { [HOST]: SECRET } });
    const unread = `Production's ${HOST} cannot be read, and the Neon project my-app is at ${ours}.`;
    await expect(secret.project.look()).rejects.toThrow(unread);
    await expect(secret.value(POOLED, "production")).rejects.toThrow(unread);

    // An unlinked folder is not linked to a project that is not Production's.
    const vercel = { [POOLED]: SECRET, [HOST]: hostOf("other", false) };
    const projects = [MY_APP];
    const unlinked = await launchRun({ projects, vercel, live: true, typed: ["1"] });
    expect(await unlinked.project.look()).toMatchObject({ is: "owner" });

    for (const host of [hostOf("production", false), hostOf("production", true)]) {
      const same = await launchRun({ ...READY, vercel: { [POOLED]: SECRET, [HOST]: host } });
      expect(await same.project.look()).toEqual({ is: "done", detail: "my-app" });
    }
  });

  it("on a live app says that a host it cannot read was not checked", async () => {
    const vercel = { [POOLED]: SECRET, [HOST]: SECRET };
    const t = await launchRun({ ...READY, vercel, live: true });
    expect(await t.look()).toEqual([
      { is: "done", detail: "my-app" },
      { is: "done", detail: "seed, preview" },
    ]);
    expect(t.notes).toEqual([
      `Not checked: whether Production's database is the Neon project my-app. Vercel does not show Production's ${HOST}.`,
    ]);
  });

  it("goes on after a run that wrote the host and no URL", async () => {
    const vercel = { [HOST]: hostOf("production", false) };
    const t = await launchRun({ ...READY, vercel });
    expect(await t.look()).toEqual([
      { is: "done", detail: "my-app" },
      { is: "done", detail: "seed, preview" },
    ]);
    expect(await t.value(POOLED, "production")).toBe(urlOf("production", true));

    // The same app in another folder: the host still says that it has a database.
    const clone = await launchRun({ ...READY, link: undefined, vercel, typed: ["1"] });
    expect(await clone.project.look()).toMatchObject({
      line: "link this folder to the Neon project my-app",
    });
  });

  it("on a live app with no database set names the runbook, and creates nothing", async () => {
    const env = { NEON_PROJECT_ID: "p-2" };
    const t = await launchRun({ live: true, env, projects: [OTHER_APP], typed: [] });
    const [project, branches] = await t.look();
    expect(project).toEqual({
      is: "todo",
      line: expect.any(String),
      byHand: "Production has no database: docs/runbook.md §2.",
    });
    expect(branches).toEqual({ is: "done" });
    expect(t.calls).toEqual([]);
    expect(t.taken).toEqual([]);
  });

  it("says nothing of a project found before the app went live without a database", async () => {
    // The app's name at Neon, with a `preview` that may hold production's data.
    const strange = { branches: BRANCHES.branches, parents: { preview: "production" } };
    const t = await launchRun({ projects: [MY_APP], ...strange, typed: ["my-app"] });
    const [, before] = await t.look();
    expect(before).toMatchObject({ is: "owner" });
    Object.assign(t.run, { live: true });
    expect(await t.look()).toEqual([
      expect.objectContaining({ byHand: "Production has no database: docs/runbook.md §2." }),
      { is: "done" },
    ]);
    expect(t.made()).toEqual([]);
  });

  it("does not take a list it cannot read for an empty one", async () => {
    const t = await launchRun();
    const { exec } = t.run;
    t.run.exec = async (command, args, options) =>
      args[0] === "projects" && args[1] === "list"
        ? { stdout: '{"projects":[]}', code: 0 }
        : exec(command, args, options);
    await expect(t.project.look()).rejects.toThrow(
      "neon projects list gave an answer that cannot be read.",
    );
  });
});

describe("the seed and preview branches", () => {
  it("seeds in a child process, then cuts preview from seed", async () => {
    const t = await launchRun({ link: LINKED, projects: [MY_APP] });
    expect(await t.look()).toEqual([
      { is: "done", detail: "my-app" },
      { is: "todo", line: "build its seed and preview databases", byHand: expect.any(String) },
    ]);
    expect(await t.shared.do()).toBeUndefined();
    expect(t.made()).toEqual([
      "pnpm exec stack neon seed",
      "neon branches create --name preview --parent seed --output json --project-id p-1",
    ]);
    // What the child prints stays on the screen.
    const child = t.calls.find(({ command }) => command === "pnpm");
    expect(child?.options).toEqual({ inherit: true });
    expect(t.run.env).toEqual({ PATH: "/bin" });
    expect(await t.shared.look()).toEqual({ is: "done", detail: "seed, preview" });
  });

  it("stops when the seed fails, and cuts nothing from it", async () => {
    const t = await launchRun({ link: LINKED, projects: [MY_APP], seedCode: 3 });
    await t.look();
    await expect(t.shared.do()).rejects.toThrow(
      "pnpm exec stack neon seed failed (exit 3): what it said is above.",
    );
    expect(t.made()).toEqual(["pnpm exec stack neon seed"]);
    expect(t.notes).toEqual([]);
  });

  it("uses a preview that is there", async () => {
    const t = await launchRun(READY);
    expect(await t.look()).toEqual([
      { is: "done", detail: "my-app" },
      { is: "done", detail: "seed, preview" },
    ]);
    expect(t.made()).toEqual([]);
  });

  it("makes only the one that is missing", async () => {
    const branches = ["production", "seed"];
    const t = await launchRun({ ...READY, branches });
    const [, state] = await t.look();
    expect(state).toMatchObject({ is: "todo", line: "build its preview database" });
    await t.shared.do();
    expect(t.made()).toEqual([
      "neon branches create --name preview --parent seed --output json --project-id p-1",
    ]);

    // With no `seed`, the preview that is there was cut from something else.
    const parents = { preview: "production" };
    const seedless = await launchRun({ ...READY, branches: ["production", "preview"], parents });
    const [, lacks] = await seedless.look();
    expect(lacks).toMatchObject({ is: "todo", line: "build its seed database" });
    await seedless.shared.do();
    expect(seedless.made()).toEqual(["pnpm exec stack neon seed"]);
    expect(await seedless.shared.look()).toMatchObject({ is: "owner", pause: true });
  });

  it("looks at the branches of a project the folder is about to be linked to", async () => {
    const t = await launchRun({ ...READY, link: undefined, typed: ["my-app"] });
    const [, state] = await t.look();
    expect(state).toEqual({ is: "done", detail: "seed, preview" });
    expect(neonCalls(t.calls)).toContainEqual([
      "branches",
      "list",
      "--output",
      "json",
      "--project-id",
      "p-1",
    ]);
  });

  it("will not use a preview that was not cut from seed", async () => {
    const parents = { seed: "production", preview: "production" };
    const t = await launchRun({ ...READY, parents });
    const [, state] = await t.look();
    expect(state).toEqual({ is: "owner", what: expect.any(String), pause: true });
    const { what } = state as { what: string };
    expect(what).toContain("preview");
    expect(what).toContain("pnpm exec stack neon reset-preview --set-vercel");
    // Skipped.
    expect(await t.value(POOLED, "preview")).toBeUndefined();
    expect(await t.value(UNPOOLED, "preview")).toBeUndefined();
    expect(await t.value(POOLED, "production")).toBe(urlOf("production", true));
    expect(t.made()).toEqual([]);
  });

  it("finds the preview its owner cut from seed while it waited", async () => {
    const parents = { seed: "production", preview: "production" };
    const t = await launchRun({ ...READY, parents });
    await t.look();
    expect(await t.value(POOLED, "preview")).toBeUndefined();
    // As `stack neon reset-preview` leaves it: another branch of the same name.
    const seed = t.branches.find(({ name }) => name === "seed");
    const at = t.branches.findIndex(({ name }) => name === "preview");
    t.branches[at] = { id: "br-9", name: "preview", default: false, parent_id: seed?.id };
    expect(await t.shared.look()).toEqual({ is: "done", detail: "seed, preview" });
    expect(await t.value(POOLED, "preview")).toBe(urlOf("preview", true));
    expect(t.made()).toEqual([]);
  });

  it("on a live app names the command for a branch that is missing", async () => {
    const byHand = async (branches: string[]) => {
      const vercel = { [POOLED]: SECRET, [HOST]: hostOf("production", false) };
      const t = await launchRun({ ...READY, live: true, vercel, branches });
      const [, state] = await t.look();
      expect(state).toMatchObject({ is: "todo" });
      // Without it, what is missing is named and not made.
      expect(state).not.toHaveProperty("live");
      expect(t.made()).toEqual([]);
      return (state as { byHand: string }).byHand;
    };
    expect(await byHand(["production", "seed"])).toBe(
      "Neon has no preview branch: pnpm exec stack neon reset-preview --set-vercel.",
    );
    expect(await byHand(["production"])).toBe(
      "Neon has no seed and no preview branch: pnpm exec stack neon seed, then pnpm exec stack neon reset-preview --set-vercel.",
    );
    expect(await byHand(["production", "preview"])).toBe(
      "Neon has no seed branch: pnpm exec stack neon seed, then pnpm exec stack neon reset-preview --set-vercel.",
    );
  });

  it("notes how to work on it here", async () => {
    const t = await launchRun({ link: LINKED, projects: [MY_APP] });
    await t.look();
    expect(t.notes).toEqual([]);
    await t.shared.do();
    expect(t.notes).toEqual(["To work on it here: pnpm exec stack dev-setup, then pnpm dev"]);
  });

  it("stops when the default branch has a shared branch's name", async () => {
    for (const defaultBranch of ["seed", "preview"]) {
      const t = await launchRun({ ...READY, defaultBranch });
      await t.project.look();
      await expect(t.shared.look()).rejects.toThrow(
        `the Neon project my-app calls its default branch ${defaultBranch}`,
      );
      expect(t.made()).toEqual([]);
    }
  });
});

describe("the database's settings", () => {
  const looked = async (options: Options = {}) => {
    const t = await launchRun({ ...READY, ...options });
    await t.look();
    return t;
  };

  it("writes the host ahead of the URLs, and stores it so that it can be read", async () => {
    const { part } = await launchRun();
    const value = expect.any(Function);
    expect(part.variables).toEqual([
      { name: HOST, environments: ["production", "preview", "development"], readable: true, value },
      { name: POOLED, environments: ["production", "preview"], value },
      { name: UNPOOLED, environments: ["production", "preview"], value },
    ]);
  });

  it("gives Production production's URLs and Preview preview's", async () => {
    const t = await looked();
    expect(await t.value(POOLED, "production")).toBe(urlOf("production", true));
    expect(await t.value(UNPOOLED, "production")).toBe(urlOf("production", false));
    expect(await t.value(POOLED, "preview")).toBe(urlOf("preview", true));
    expect(await t.value(UNPOOLED, "preview")).toBe(urlOf("preview", false));
    // Every call names the app's project, and none holds a URL.
    for (const args of neonCalls(t.calls).filter(([group]) => group !== "projects")) {
      expect(args.slice(-2)).toEqual(["--project-id", "p-1"]);
      expect(args.join(" ")).not.toContain("postgres");
    }
  });

  it("never gives Preview a URL at production's endpoint", async () => {
    const t = await looked({ asProduction: ["preview"] });
    for (const name of [POOLED, UNPOOLED]) {
      const message = await t.value(name, "preview").catch(messageOf);
      expect(message).toBe(
        "Neon's preview branch answers with production's endpoint, so Preview is given no database.",
      );
    }
    expect(await t.value(POOLED, "production")).toBe(urlOf("production", true));
  });

  it("gives the same direct host to all three environments", async () => {
    const t = await looked({ branches: ["main", "seed", "preview"], defaultBranch: "main" });
    for (const environment of ["production", "preview", "development"] as const) {
      expect(await t.value(HOST, environment)).toBe(hostOf("main", false));
    }
  });

  it("gives nothing once Production has a database that may be another", async () => {
    const ours = hostOf("production", false);
    const since = {
      "is not set": { [POOLED]: SECRET },
      [`is ${hostOf("other", false)}`]: { [HOST]: hostOf("other", false) },
      "cannot be read": { [HOST]: SECRET },
    };
    for (const [found, vercel] of Object.entries(since)) {
      const t = await looked();
      // Vercel's variables are read again before the first value is asked for.
      Object.assign(t.vercel, vercel);
      for (const { name, environments } of t.part.variables) {
        for (const environment of environments) {
          await expect(t.value(name, environment)).rejects.toThrow(
            `Production's ${HOST} ${found}, and the Neon project my-app is at ${ours}.`,
          );
        }
      }
    }

    const same = await looked();
    Object.assign(same.vercel, { [HOST]: hostOf("production", true), [POOLED]: SECRET });
    expect(await same.value(UNPOOLED, "production")).toBe(urlOf("production", false));
  });

  it("repeats nothing of an answer it cannot read", async () => {
    const messages: unknown[] = [];
    const urls = await looked({ garbled: ["connection-string"] });
    for (const environment of ["production", "preview"] as const) {
      messages.push(await urls.value(POOLED, environment).catch(messageOf));
    }
    const cut = await looked({ branches: ["production", "seed"], garbled: ["branches create"] });
    messages.push(await cut.shared.do().catch(messageOf));
    const create = await launchRun({ garbled: ["projects create"] });
    await create.look();
    messages.push(await create.project.do().catch(messageOf));
    const answer = "gave an answer that cannot be read.";
    expect(messages).toEqual([
      `neon connection-string ${answer}`,
      `neon connection-string ${answer}`,
      `neon branches create ${answer}`,
      `neon projects create ${answer}`,
    ]);
    for (const { out, err, notes } of [urls, cut, create]) {
      expect([...out, ...err, ...notes].join("\n")).not.toContain("s3cret");
    }
  });
});
