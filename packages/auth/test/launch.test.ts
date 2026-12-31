import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Env,
  ExecOptions,
  ExecResult,
  LaunchPart,
  LaunchQuestion,
  LaunchRun,
  LaunchVariable,
} from "@wwchen/stack";
import { afterEach, describe, expect, it } from "vitest";
import auth from "../src/stack.ts";
import { hostOf, neonContext } from "./helpers/neon.ts";

/** A variable Vercel has and will not show. */
const SECRET = null;
/** The password in every URL the fake Neon CLI gives. */
const PASSWORD = "s3cret";

const HOST = "PRODUCTION_DATABASE_HOST";
const ID = "GOOGLE_CLIENT_ID";
const CLIENT_SECRET = "GOOGLE_CLIENT_SECRET";
const YOU = "you@example.com";
const LINKED = { projectId: "p-1", orgId: "org-1" };
/** Production's variables once the settings are made. */
const SET = { [HOST]: hostOf("production", false) };

type Options = {
  live?: boolean;
  /** `launch`'s own environment. */
  env?: Env;
  /** Production's variables on Vercel, by name. */
  vercel?: Record<string, string | null>;
  /** The options `launch` was given, by name. */
  options?: Record<string, string>;
  /** What a person types, one line a question; without it there is no terminal. */
  typed?: string[];
  /** What the folder's `.neon` holds; no file without it. */
  link?: Record<string, unknown>;
  /** `src/lib/auth.ts` names Google's keys. */
  google?: boolean;
  basePath?: string;
  /** `assume.signInWithoutMail.preview`. */
  preview?: false | true | "secret";
  /** Git's `user.email`. */
  git?: string;
  /** Whether production has an admin, which `user:first-admin` changes. */
  admin?: boolean;
  /** What the child that asks or changes production answers, in place of the fake. */
  child?: (args: string[]) => ExecResult | undefined;
  /** What Neon's tool answers, in place of the fake. */
  neon?: (args: string[]) => ExecResult | undefined;
};

/** Every run of a test, for what holds of each of them. */
const runs: { said: () => string[]; cwd: string }[] = [];

/** Sign-in's part over a `LaunchRun` in a temp folder. Questions, options and the environment are answered as infra's run answers them, and `run.env` is without the part's variables. */
async function signIn({
  live = false,
  env = {},
  vercel = {},
  options = {},
  typed,
  link,
  google = false,
  basePath = "",
  preview,
  git,
  admin = false,
  child,
  neon,
}: Options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "stack-auth-launch-"));
  if (link) writeFileSync(join(cwd, ".neon"), JSON.stringify(link));
  mkdirSync(join(cwd, "src", "lib"), { recursive: true });
  writeFileSync(
    join(cwd, "src", "lib", "auth.ts"),
    google ? `google: env.${ID} && env.${CLIENT_SECRET}` : "export const auth = {};",
  );
  const state = { live, admin, vercel };
  const t = neonContext({ cwd });
  const lines = typed && [...typed];
  const questions: LaunchQuestion[] = [];
  const asked: { question: string; hidden?: boolean }[] = [];
  const taken: string[] = [];
  const notes: string[] = [];
  const found: string[] = [];
  const answers = new Map<string, string>();
  const calls: { line: string; args: string[]; options?: ExecOptions }[] = [];

  const exec = async (command: string, args: string[], opts?: ExecOptions): Promise<ExecResult> => {
    calls.push({ line: [command, ...args].join(" "), args, options: opts });
    if (command === "neon") return neon?.(args) ?? t.ctx.exec(command, args, opts);
    if (command === "git") return { stdout: git ? `${git}\n` : "", code: git ? 0 : 1 };
    const [email] = args.slice(3);
    if (command !== "pnpm" || args.slice(0, 3).join(" ") !== "exec stack user:first-admin") {
      throw new Error(`a call no test expects: ${command} ${args.join(" ")}`);
    }
    const answer = child?.(args);
    if (answer) return answer;
    // The app's own modules may print while they load.
    if (email === "--check") {
      return { stdout: `loaded the app\n${state.admin ? "yes" : "no"}\n`, code: 0 };
    }
    const said = state.admin
      ? "There is an admin already. Nothing changed."
      : `${email} is the first admin. They can sign in now.`;
    state.admin = true;
    return { stdout: `loaded the app\n${said}\n`, code: 0 };
  };

  const run: LaunchRun = {
    ...t.ctx,
    env: { PATH: "/bin", ...env },
    exec,
    importApp: () => Promise.reject(new Error("the part imports nothing of the app's")),
    app: { name: "my-app", title: "My App", basePath },
    get live() {
      return state.live;
    },
    address: async () => "https://my-app.vercel.app",
    has: (name, environment) => environment === "production" && name in vercel,
    read: async (name, environment) => (environment === "production" && vercel[name]) || undefined,
    async ask(question, opts) {
      if (!lines) return undefined;
      asked.push({ question, ...opts });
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
    async answer(question) {
      const name = question.secret ?? `--${question.option}`;
      const held = answers.get(name);
      if (held !== undefined) return held;
      const { suggested = "", optional } = question;
      let value =
        question.secret === undefined ? options[question.option] : run.given(question.secret);
      if (value === undefined) {
        questions.push(question);
        const line = await run.ask(
          question.question,
          question.secret ? { hidden: true } : undefined,
        );
        if (line === undefined && !optional) throw new Error(`this run needs ${name}`);
        value = line || suggested;
      }
      const problem = value === "" ? undefined : question.problem?.(value);
      if (problem) throw new Error(`${name}: ${problem}`);
      answers.set(name, value);
      return value;
    },
    note: (text) => {
      if (!notes.includes(text)) notes.push(text);
    },
  };

  const settings = preview === undefined ? {} : { assume: { signInWithoutMail: { preview } } };
  const composed = auth({ auth: async () => ({}) as never, ...settings });
  const part = (await composed.launch(run)) as Required<LaunchPart>;
  // As infra does once it has every part.
  for (const { name } of part.variables) delete run.env[name];
  /** What a step found or threw, kept with what the run said. */
  const kept = async <T>(result: Promise<T>): Promise<T> => {
    try {
      const value = await result;
      found.push(JSON.stringify(value) ?? "");
      return value;
    } catch (error) {
      found.push(String(error));
      throw error;
    }
  };
  const step = (name: string) => {
    const there = part.steps.find((s) => s.name === name);
    if (!there) throw new Error(`no step ${name}`);
    return { look: () => kept(there.look()), do: () => kept(there.do()) };
  };
  const said = () => [
    ...calls.flatMap(({ args }) => args),
    ...asked.map(({ question }) => question),
    ...[...t.out, ...t.err, ...notes, ...found],
  ];
  runs.push({ said, cwd });
  return {
    run,
    part,
    state,
    step,
    calls,
    questions,
    asked,
    taken,
    notes,
    cwd,
    out: t.out,
    /** The calls that reach production's database. */
    children: () => calls.filter(({ line }) => line.startsWith("pnpm")).map(({ line }) => line),
    /** What a variable's function gives for Production. */
    value: (name: string) => {
      const variable = part.variables.find((v) => v.name === name) as LaunchVariable;
      if (typeof variable.value !== "function") throw new Error(`${name} has no function`);
      return kept(variable.value("production"));
    },
    link: (to: Record<string, unknown>) => writeFileSync(join(cwd, ".neon"), JSON.stringify(to)),
  };
}

// Whatever a run does, production's URLs are in nothing it says and in no file.
afterEach(() => {
  for (const { said, cwd } of runs.splice(0)) {
    expect(said().filter((text) => text.includes(PASSWORD))).toEqual([]);
    const files = readdirSync(cwd, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
    expect(files.filter((text) => text.includes(PASSWORD))).toEqual([]);
    rmSync(cwd, { recursive: true, force: true });
  }
});

const CHECK = "pnpm exec stack user:first-admin --check";
const MAKE = `pnpm exec stack user:first-admin ${YOU}`;

describe("sign-in's settings", () => {
  it("makes the settings the app's own configuration needs", async () => {
    const secret = {
      name: "BETTER_AUTH_SECRET",
      environments: ["production", "preview"],
      value: "made",
    };
    const preview = {
      name: "PREVIEW_SIGN_IN_SECRET",
      environments: ["preview"],
      readable: true,
      value: "made",
    };
    const key = (name: string) => ({
      name,
      environments: ["production"],
      optional: true,
      value: expect.any(Function),
    });
    const variables = async (options: Options) => (await signIn(options)).part.variables;
    expect(await variables({})).toEqual([secret, preview]);
    expect(await variables({ preview: "secret" })).toEqual([secret, preview]);
    expect(await variables({ preview: true })).toEqual([secret]);
    expect(await variables({ preview: false })).toEqual([secret]);
    expect(await variables({ preview: false, google: true })).toEqual([
      secret,
      key(ID),
      key(CLIENT_SECRET),
    ]);
  });

  it("has Google's step only in an app that offers Google, and nothing runs before the looks", async () => {
    const steps = async (options: Options) => {
      const t = await signIn({ env: { [ID]: "id" }, typed: [], ...options });
      expect([t.calls, t.asked, t.taken]).toEqual([[], [], []]);
      return t.part.steps.map(({ name, when, asks }) => ({ name, when, asks }));
    };
    const admin = { name: "first admin", when: "after-deploy", asks: undefined };
    expect(await steps({})).toEqual([admin]);
    expect(await steps({ google: true })).toEqual([
      { name: "Google's keys", when: "before-settings", asks: true },
      admin,
    ]);
  });

  it("takes an app without src/lib/auth.ts for one that does not offer Google", async () => {
    const { run, cwd } = await signIn();
    rmSync(join(cwd, "src"), { recursive: true });
    const part = await auth({ auth: async () => ({}) as never }).launch(run);
    expect(part.steps?.map(({ name }) => name)).toEqual(["first admin"]);
  });
});

describe("Google's keys", () => {
  const STEP = "Google's keys";
  const REDIRECT = "https://my-app.vercel.app/api/auth/callback/google";
  const OFF = `Google sign-in is off in production. To turn it on, make a client for a web application at https://console.cloud.google.com/auth/clients with the redirect address ${REDIRECT}, set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET for Production in Vercel, and deploy again.`;
  const HALF =
    "give Production its GOOGLE_CLIENT_SECRET in Vercel, or remove its GOOGLE_CLIENT_ID there: a site with one of the two does not start.";

  it("shows the address Google needs, and takes the two values", async () => {
    const t = await signIn({ google: true, basePath: "/app", typed: ["the-id", "the-secret"] });
    const step = t.step(STEP);
    expect(await step.look()).toEqual({
      is: "todo",
      line: "ask you for Google's keys, which you can skip",
      byHand: "Production has no GOOGLE_CLIENT_ID and no GOOGLE_CLIENT_SECRET.",
    });
    // The address exists only once the Vercel project does.
    expect(t.asked).toEqual([]);
    expect(await step.do()).toBeUndefined();
    expect(t.questions).toMatchObject([
      { secret: ID, optional: true },
      { secret: CLIENT_SECRET, optional: true },
    ]);
    expect(t.asked.map(({ hidden }) => hidden)).toEqual([true, true]);
    expect(t.asked[0]?.question).toContain(
      "https://my-app.vercel.app/app/api/auth/callback/google",
    );
    expect(t.asked[1]?.question).not.toContain("https://");
    expect(await step.look()).toEqual({ is: "done" });
    expect(await t.value(ID)).toBe("the-id");
    // The settings step writes the first before it asks for the second, and the run does not see it.
    expect(await t.value(CLIENT_SECRET)).toBe("the-secret");
    expect(t.notes).toEqual([]);
  });

  it("goes live without Google when the owner skips it", async () => {
    // Either of them blank, one of them from the environment, and nobody to ask.
    const skipped: [Options, number][] = [
      [{ typed: [""] }, 1],
      [{ typed: ["the-id", ""] }, 2],
      [{ typed: [""], env: { [ID]: "the-id" } }, 1],
      [{}, 0],
    ];
    for (const [options, asked] of skipped) {
      const t = await signIn({ google: true, ...options });
      const step = t.step(STEP);
      expect(await step.look()).toMatchObject({ is: "todo" });
      expect(t.notes).toEqual([]);
      expect(await step.do()).toBeUndefined();
      expect(t.asked).toHaveLength(asked);
      expect(await step.look()).toEqual({ is: "done", detail: "Google's keys: skipped" });
      expect([await t.value(ID), await t.value(CLIENT_SECRET)]).toEqual([undefined, undefined]);
      expect(t.notes).toEqual([OFF]);
      expect(t.out).toEqual([]);
    }
  });

  it("takes what the environment gives at the look, so that the list names it", async () => {
    const env = { [ID]: "the-id", [CLIENT_SECRET]: "the-secret" };
    const both = await signIn({ google: true, env, typed: [] });
    expect(await both.step(STEP).look()).toEqual({ is: "done" });
    expect(both.taken).toEqual([ID, CLIENT_SECRET]);
    expect(both.notes).toEqual([]);
    expect([await both.value(ID), await both.value(CLIENT_SECRET)]).toEqual(Object.values(env));
    // Nobody was shown the address.
    expect(both.notes).toEqual([
      `Google's keys came from your environment: their client at Google needs the redirect address ${REDIRECT}.`,
    ]);

    const one = await signIn({ google: true, env: { [CLIENT_SECRET]: "s" }, typed: ["the-id"] });
    expect(await one.step(STEP).look()).toMatchObject({
      line: "ask you for Google's client ID, which you can skip",
    });
    expect(one.taken).toEqual([CLIENT_SECRET]);
    await one.step(STEP).do();
    expect(one.asked).toEqual([{ question: expect.stringContaining(REDIRECT), hidden: true }]);
    expect([await one.value(ID), await one.value(CLIENT_SECRET)]).toEqual(["the-id", "s"]);
    expect(one.notes).toEqual([]);
  });

  it("asks for only the one that is missing", async () => {
    const vercel = { [ID]: SECRET };
    const t = await signIn({ google: true, vercel, typed: ["the-secret"] });
    const step = t.step(STEP);
    expect(await step.look()).toEqual({
      is: "todo",
      line: "ask you for Google's client secret, which Production lacks",
      byHand: HALF,
    });
    expect(await step.do()).toBeUndefined();
    expect(t.questions).toMatchObject([{ secret: CLIENT_SECRET }]);
    expect(await step.look()).toEqual({ is: "done" });
    expect(await t.value(CLIENT_SECRET)).toBe("the-secret");

    // The one Production has is not taken from the environment.
    const env = { [ID]: "another", [CLIENT_SECRET]: "the-secret" };
    const given = await signIn({ google: true, vercel, env, typed: [] });
    expect(await given.step(STEP).look()).toEqual({ is: "done" });
    expect(given.taken).toEqual([CLIENT_SECRET]);

    const complete = { [ID]: SECRET, [CLIENT_SECRET]: SECRET };
    const there = await signIn({ google: true, vercel: complete, env, typed: [] });
    expect(await there.step(STEP).look()).toEqual({ is: "done" });
    expect(there.taken).toEqual([]);
  });

  it("stops before the deploy when Production would be left with one of the two", async () => {
    // Skipped, and with nobody to ask.
    for (const typed of [[""], undefined]) {
      const t = await signIn({ google: true, vercel: { [ID]: SECRET }, typed });
      await t.step(STEP).look();
      await expect(t.step(STEP).do()).rejects.toThrow(new Error(HALF));
      expect(t.notes).toEqual([]);
    }
    const other = await signIn({ google: true, vercel: { [CLIENT_SECRET]: SECRET } });
    await expect(other.step(STEP).do()).rejects.toThrow(
      "give Production its GOOGLE_CLIENT_ID in Vercel, or remove its GOOGLE_CLIENT_SECRET there",
    );

    // One that its owner set in Vercel after both were skipped here.
    const vercel: Record<string, string | null> = {};
    const later = await signIn({ google: true, vercel, typed: [""] });
    await later.step(STEP).do();
    vercel[ID] = SECRET;
    await expect(later.value(CLIENT_SECRET)).rejects.toThrow(new Error(HALF));
  });

  it("on a live app without them notes it and asks nothing", async () => {
    const env = { [ID]: "the-id" };
    const none = await signIn({ google: true, live: true, env, typed: [] });
    expect(await none.step(STEP).look()).toEqual({ is: "done" });
    expect(none.notes).toEqual([OFF]);
    expect(none.taken).toEqual([]);

    const one = await signIn({ google: true, live: true, vercel: { [ID]: SECRET }, typed: [] });
    expect(await one.step(STEP).look()).toEqual({ is: "owner", what: HALF });
    expect(one.notes).toEqual([]);
  });
});

describe("the first admin", () => {
  const STEP = "first admin";
  const LINE = `make ${YOU} the first admin`;
  const UNCHECKED =
    'make sure production has an admin: docs/runbook.md, "First admin (production)". It was not checked here:';
  const TODO = {
    is: "todo",
    line: LINE,
    byHand: 'Production has no admin: docs/runbook.md, "First admin (production)".',
    live: true,
  };

  it("asks for the first admin's address before the deploy, suggesting Git's", async () => {
    const t = await signIn({ link: LINKED, git: YOU, typed: [""] });
    const step = t.step(STEP);
    expect(await step.look()).toEqual(TODO);
    expect(await step.look()).toEqual(TODO);
    expect(t.questions).toMatchObject([
      { question: "First admin's email?", option: "admin", suggested: YOU },
    ]);
    // Its tables come with the first build.
    expect(t.calls.map(({ line }) => line)).toEqual(["git config user.email"]);

    // Git has none, one that is no address, or GitHub's, which gets no mail.
    for (const git of [undefined, "you", "1234+You@users.noreply.GitHub.com"]) {
      const typed = await signIn({ git, typed: [" You@Example.com "] });
      expect(await typed.step(STEP).look()).toMatchObject({ line: LINE });
      expect(typed.questions[0]?.suggested).toBeUndefined();
    }
    const option = await signIn({ options: { admin: YOU } });
    expect(await option.step(STEP).look()).toMatchObject({ line: LINE });
    // The command takes the second for a flag.
    for (const admin of ["you", "-you@example.com"]) {
      const wrong = await signIn({ options: { admin } });
      await expect(wrong.step(STEP).look()).rejects.toThrow(
        "--admin: write an email address, as in you@example.com",
      );
    }
    const nobody = await signIn({ git: YOU });
    await expect(nobody.step(STEP).look()).rejects.toThrow("this run needs --admin");
  });

  it("makes the admin against production, in a child process", async () => {
    const t = await signIn({ link: LINKED, vercel: SET, typed: [YOU] });
    const step = t.step(STEP);
    await step.look();
    t.state.live = true;
    expect(await step.look()).toEqual(TODO);
    expect(await step.do()).toBeUndefined();
    expect(await step.look()).toEqual({ is: "done", detail: YOU });

    expect(t.children()).toEqual([CHECK, MAKE, CHECK]);
    const url = (pooled: boolean) =>
      `postgres://user:${PASSWORD}@${hostOf("production", pooled)}/db`;
    for (const { options } of t.calls.filter(({ line }) => line.startsWith("pnpm"))) {
      expect(options).toEqual({
        env: {
          PATH: "/bin",
          DATABASE_URL: url(true),
          DATABASE_URL_UNPOOLED: url(false),
          [HOST]: hostOf("production", false),
          ALLOW_REMOTE_DATABASE: "1",
        },
      });
    }
    expect(t.run.env).toEqual({ PATH: "/bin" });
    expect(t.asked).toHaveLength(1);
    expect(t.notes).toEqual([]);
  });

  it("gives the child neither of Google's keys when the shell had one and the other was typed", async () => {
    const t = await signIn({
      google: true,
      link: LINKED,
      vercel: SET,
      env: { [ID]: "the-id" },
      typed: [YOU, "the-secret"],
    });
    await t.step(STEP).look();
    await t.step("Google's keys").look();
    await t.step("Google's keys").do();
    expect([await t.value(ID), await t.value(CLIENT_SECRET)]).toEqual(["the-id", "the-secret"]);
    t.state.live = true;
    await t.step(STEP).look();
    await t.step(STEP).do();
    expect(t.children()).toEqual([CHECK, MAKE]);
    for (const { options } of t.calls) {
      expect(options?.env ?? {}).not.toHaveProperty(ID);
      expect(options?.env ?? {}).not.toHaveProperty(CLIENT_SECRET);
    }
  });

  it("gives the child none of the shell's own settings for Postgres", async () => {
    const env = { PGPORT: "1", PGOPTIONS: "-c search_path=other", PGHOST: "elsewhere", OWN: "x" };
    const t = await signIn({ live: true, link: LINKED, vercel: SET, env, typed: [YOU] });
    await t.step(STEP).look();
    await t.step(STEP).do();
    expect(t.children()).toEqual([CHECK, MAKE]);
    for (const { options } of t.calls.filter(({ line }) => line.startsWith("pnpm"))) {
      expect(Object.keys(options?.env ?? {}).sort()).toEqual(
        [
          "PATH",
          "OWN",
          "DATABASE_URL",
          "DATABASE_URL_UNPOOLED",
          HOST,
          "ALLOW_REMOTE_DATABASE",
        ].sort(),
      );
    }
    expect(t.run.env).toEqual({ PATH: "/bin", ...env });
  });

  it("is done when production has an admin", async () => {
    const t = await signIn({ live: true, link: LINKED, vercel: SET, admin: true, typed: [] });
    expect(await t.step(STEP).look()).toEqual({ is: "done" });
    expect(t.children()).toEqual([CHECK]);
    expect(t.notes).toEqual([]);
  });

  it("asks a live app that has no admin for the address", async () => {
    const t = await signIn({ live: true, link: LINKED, vercel: SET, typed: [YOU] });
    expect(await t.step(STEP).look()).toEqual(TODO);
    expect(t.children()).toEqual([CHECK]);
  });

  it("does not say that an address was made an admin when someone else is one", async () => {
    const note = `Production has an admin already, so nothing was changed for ${YOU}.`;
    // Between the look and the change, and before the look.
    const raced = await signIn({ live: true, link: LINKED, vercel: SET, typed: [YOU] });
    await raced.step(STEP).look();
    raced.state.admin = true;
    await raced.step(STEP).do();
    expect(raced.children()).toEqual([CHECK, MAKE]);
    const options = { admin: YOU };
    const there = await signIn({ live: true, link: LINKED, vercel: SET, options, admin: true });
    for (const t of [raced, there]) {
      expect(await t.step(STEP).look()).toEqual({ is: "done" });
      expect(t.notes).toEqual([note]);
    }
  });

  it("waits for the Neon project to be linked", async () => {
    const at = async (options: Options) => {
      const t = await signIn({ live: true, vercel: SET, ...options });
      expect(await t.step(STEP).look()).toEqual({
        is: "todo",
        line: "check that production has an admin",
        byHand: expect.stringContaining('docs/runbook.md, "First admin (production)"'),
        live: true,
      });
      expect([t.calls, t.asked]).toEqual([[], []]);
      return t;
    };
    const has = await at({ admin: true, typed: [] });
    has.link(LINKED);
    expect(await has.step(STEP).do()).toBeUndefined();
    expect(has.children()).toEqual([CHECK]);
    expect(await has.step(STEP).look()).toEqual({ is: "done" });

    const lacks = await at({ typed: [YOU] });
    lacks.link(LINKED);
    expect(await lacks.step(STEP).do()).toBeUndefined();
    expect(lacks.children()).toEqual([CHECK, MAKE]);
    expect(await lacks.step(STEP).look()).toEqual({ is: "done", detail: YOU });

    // With an address given up front, the yes is to making them an admin.
    for (const admin of [false, true]) {
      const t = await signIn({ live: true, vercel: SET, options: { admin: YOU }, admin });
      expect(await t.step(STEP).look()).toMatchObject({
        is: "todo",
        line: `make ${YOU} the first admin, if production has none`,
        live: true,
      });
      expect([t.calls, t.asked]).toEqual([[], []]);
      t.link(LINKED);
      expect(await t.step(STEP).do()).toBeUndefined();
      expect(await t.step(STEP).look()).toEqual({ is: "done", detail: admin ? undefined : YOU });
      expect(t.children()).toEqual([MAKE, CHECK]);
      expect(t.notes).toEqual(
        admin ? [`Production has an admin already, so nothing was changed for ${YOU}.`] : [],
      );
    }

    // The folder is still linked to none, or its database cannot be asked.
    const still = await at({ typed: [] });
    expect(await still.step(STEP).do()).toEqual({
      is: "owner",
      what: `${UNCHECKED} this folder names no Neon project.`,
    });
    expect(still.calls).toEqual([]);
    const down = await at({ typed: [], child: () => ({ stdout: "", code: 1 }) });
    down.link(LINKED);
    expect(await down.step(STEP).do()).toMatchObject({ is: "owner" });
    expect(down.children()).toEqual([CHECK]);
  });

  it("does nothing to a database that is not this app's", async () => {
    const elsewhere = hostOf("other", false);
    const ours = hostOf("production", false);
    const unread = `${UNCHECKED} Vercel shows no host in Production's ${HOST}.`;
    const cases: [Record<string, string | null>, string][] = [
      [
        { [HOST]: elsewhere },
        `${UNCHECKED} Production's ${HOST} is ${elsewhere}, and this folder's Neon project is at ${ours}.`,
      ],
      [{}, unread],
      // A value that is no host can be anything, so it is not repeated.
      [{ [HOST]: `${PASSWORD} or so` }, unread],
    ];
    for (const [vercel, what] of cases) {
      const t = await signIn({ live: true, link: LINKED, vercel, options: { admin: YOU } });
      expect(await t.step(STEP).look()).toEqual({ is: "owner", what });
      expect(await t.step(STEP).do()).toEqual({ is: "owner", what });
      expect(t.children()).toEqual([]);
    }

    // Production's pooled host is the same database.
    const vercel = { [HOST]: hostOf("production", true) };
    const same = await signIn({ live: true, link: LINKED, vercel, admin: true });
    expect(await same.step(STEP).look()).toEqual({ is: "done" });
  });

  it("notes a host that Vercel does not show, and changes nothing", async () => {
    const hidden = { is: "done", detail: "first admin: not checked" };
    const note = `Not checked: whether production has an admin. Vercel does not show Production's ${HOST}. docs/runbook.md, "First admin (production)" has how to make one.`;
    // Whether the folder names a Neon project or not.
    for (const link of [LINKED, undefined]) {
      const vercel = { [HOST]: SECRET };
      const t = await signIn({ live: true, link, vercel, options: { admin: YOU } });
      expect(await t.step(STEP).look()).toEqual(hidden);
      expect([t.calls, t.asked, t.notes]).toEqual([[], [], [note]]);
    }
    // Made a secret since the look.
    const vercel: Record<string, string | null> = { ...SET };
    const t = await signIn({ live: true, link: LINKED, vercel, typed: [YOU] });
    expect(await t.step(STEP).look()).toEqual(TODO);
    vercel[HOST] = SECRET;
    expect(await t.step(STEP).do()).toBeUndefined();
    expect(await t.step(STEP).look()).toEqual(hidden);
    expect(t.children()).toEqual([CHECK]);
    expect(t.notes).toEqual([note]);
  });

  it("compares the host again before it changes anything", async () => {
    const vercel = { ...SET };
    const t = await signIn({ live: true, link: LINKED, vercel, typed: [YOU] });
    expect(await t.step(STEP).look()).toEqual(TODO);
    vercel[HOST] = hostOf("other", false);
    expect(await t.step(STEP).do()).toMatchObject({ is: "owner" });
    expect(t.children()).toEqual([CHECK]);
  });

  it("gives the child no URL that is not at production's endpoint", async () => {
    const other = `postgres://user:${PASSWORD}@${hostOf("other", true)}/db`;
    const t = await signIn({
      live: true,
      link: LINKED,
      vercel: SET,
      neon: (args) => (args.includes("--pooled") ? { stdout: other, code: 0 } : undefined),
    });
    expect(await t.step(STEP).look()).toEqual({
      is: "owner",
      what: expect.stringContaining(`this folder's Neon project is at ${hostOf("other", true)}.`),
    });
    expect(t.children()).toEqual([]);
  });

  it("names a database it could not ask", async () => {
    const answers: [ExecResult, string][] = [
      [{ stdout: "", code: 1 }, `${CHECK} failed (exit 1), and what it said is above.`],
      [{ stdout: "yes\n", code: 1 }, `${CHECK} failed (exit 1), and what it said is above.`],
      // Its answer is the last line, and nothing else of what it printed is repeated.
      [{ stdout: `no\n${PASSWORD}\n`, code: 0 }, `${CHECK} answered neither yes nor no.`],
      [{ stdout: "", code: 0 }, `${CHECK} answered neither yes nor no.`],
    ];
    for (const [answer, why] of answers) {
      const t = await signIn({
        live: true,
        link: LINKED,
        vercel: SET,
        typed: [],
        child: () => answer,
      });
      expect(await t.step(STEP).look()).toEqual({ is: "owner", what: `${UNCHECKED} ${why}` });
      expect(t.children()).toEqual([CHECK]);
    }
  });

  it("stops when the admin could not be made", async () => {
    const child = (args: string[]) =>
      args.includes(YOU) ? { stdout: `${PASSWORD}\n`, code: 1 } : undefined;
    const t = await signIn({ live: true, link: LINKED, vercel: SET, typed: [YOU], child });
    await t.step(STEP).look();
    await expect(t.step(STEP).do()).rejects.toThrow(
      new Error(`${MAKE} failed (exit 1): what it said is above.`),
    );
  });

  it("stops at an answer that does not say whether the admin was made, and repeats nothing of it", async () => {
    const said = `${YOU} is the first admin. They can sign in now.\n`;
    for (const stdout of ["", `${said}${PASSWORD}\n`, said.replace(YOU, "me@example.com")]) {
      const child = (args: string[]) => (args.includes(YOU) ? { stdout, code: 0 } : undefined);
      const t = await signIn({ live: true, link: LINKED, vercel: SET, typed: [YOU], child });
      await t.step(STEP).look();
      await expect(t.step(STEP).do()).rejects.toThrow(
        new Error(`${MAKE} gave an answer that was not understood.`),
      );
    }
  });

  it("names an answer of Neon's that cannot be read, and repeats nothing of it", async () => {
    const url = `postgres://user:${PASSWORD}@${hostOf("production", false)}/db`;
    const answers: ((args: string[]) => ExecResult | undefined)[] = [
      () => ({ stdout: url, code: 0 }),
      (args) => (args[0] === "branches" ? undefined : { stdout: `${PASSWORD}: ${url}`, code: 0 }),
      (args) => (args.includes("--pooled") ? { stdout: `${PASSWORD}:`, code: 0 } : undefined),
    ];
    for (const neon of answers) {
      const t = await signIn({ live: true, link: LINKED, vercel: SET, neon });
      await expect(t.step(STEP).look()).rejects.toThrow(
        new Error("Neon's tool gave an answer that cannot be read."),
      );
      expect(t.children()).toEqual([]);
    }
    // What it says of its own failure is not a parser's.
    const neon = () => ({ stdout: "", code: 1 });
    const failed = await signIn({ live: true, link: LINKED, vercel: SET, neon });
    await expect(failed.step(STEP).look()).rejects.toThrow("neon branches list failed (exit 1).");
  });
});
