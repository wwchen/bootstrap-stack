// Whole runs of `stack launch` through the real CLI, with every package's own part, for each kind of app the template makes. The services are `services()`, and the site answers from what they hold. The apps are copies of the rendered examples (`pnpm example`), whose `node_modules` hold this repository's packages as they are built.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeProjectLink } from "@wwchen/stack/vercel";
import { afterAll, afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
// By their source: infra depends on no other package of the stack's, not even for its tests.
import { migrationStatus } from "../../db/src/migration-status.ts";
import { runCli } from "../../stack/src/cli/index.ts";
import { REPOSITORY_MADE, RUNBOOK_AT, TWO_TEAMS } from "./helpers/launch.ts";
import {
  git,
  type ServiceOptions,
  type State,
  services,
  type VercelProject,
} from "./helpers/services.ts";

// A test here is several whole runs, each with some forty of Git's.
vi.setConfig({ testTimeout: 30_000 });

const examples = fileURLToPath(new URL("../../../examples/", import.meta.url));

const KINDS = ["site", "scheduled", "members", "google", "everything"] as const;
type Kind = (typeof KINDS)[number];

const YOU = "you@example.com";
const DOMAIN = "mail.example.com";
const ADDRESS = "my-app.vercel.app";
const FROM = `My App <login@${DOMAIN}>`;
const LIVE = `Live: https://${ADDRESS}`;
const CHECKED = "Checked: the site answers; setup check: no errors, no warnings";
const GOOGLE = { GOOGLE_CLIENT_ID: "typed-client-id", GOOGLE_CLIENT_SECRET: "typed-secret" };

/** The questions a run asks. */
const ASKS = {
  mail: `Send mail from? [${FROM}]`,
  admin: `First admin's email? [${YOU}]`,
  yes: "Go ahead? [y/N]",
  googleId: expect.stringMatching(/^Google's keys are made at .*Its client ID, not shown/s),
  googleSecret: expect.stringMatching(/Its client secret, not shown/),
};

const templates = new Map<Kind, string>();
afterAll(() => {
  for (const dir of templates.values()) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Changes a JSON file. */
function edit(path: string, change: (json: Record<string, never>) => void): void {
  const json = JSON.parse(readFileSync(path, "utf8"));
  change(json);
  writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
}

/** Takes packages out of the app's package.json. */
const without = (dir: string, ...packages: string[]) =>
  edit(join(dir, "package.json"), ({ dependencies }) => {
    for (const name of packages) delete dependencies[`@wwchen/stack-${name}`];
  });

/** What makes each kind of app of `examples/basic`; a site is `examples/minimal`. */
const MADE: Partial<Record<Kind, (dir: string) => void>> = {
  scheduled(dir) {
    without(dir, "auth", "connections", "notify");
    cpSync(`${examples}minimal/stack.config.ts`, join(dir, "stack.config.ts"));
    edit(join(dir, "drizzle/meta/_journal.json"), (journal) => {
      Object.assign(journal, { entries: [] });
    });
  },
  members(dir) {
    without(dir, "connections");
    edit(join(dir, "vercel.json"), (config) => {
      delete config.crons;
    });
  },
  google(dir) {
    MADE.members?.(dir);
    const path = join(dir, "src/lib/auth.ts");
    const offers =
      "mailer,\n    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : undefined,";
    writeFileSync(path, readFileSync(path, "utf8").replace("mailer,", offers));
  },
};

/** An app of a kind as the template leaves it, a repository with nothing committed. It is made once, and each test works in a copy. Nothing Git ignores comes with it but the packages: a link, a build or an `.env` left in the example would change what a run does. */
function template(kind: Kind): string {
  const made = templates.get(kind);
  if (made) return made;
  const source = examples + (kind === "site" ? "minimal" : "basic");
  expect(existsSync(`${source}/package.json`), `${source}: run \`pnpm example\``).toBe(true);
  const dir = mkdtempSync(join(tmpdir(), "launch-template-"));
  templates.set(kind, dir);
  git(dir, "init", "--quiet", "--template=", "--initial-branch", "main");
  git(dir, "config", "user.email", YOU);
  const example = ["--git-dir", join(dir, ".git"), "--work-tree", source];
  const files = git(source, ...example, "ls-files", "--others", "--exclude-standard").split("\n");
  for (const file of files) {
    cpSync(join(source, file), join(dir, file), { verbatimSymlinks: true });
  }
  symlinkSync(`${source}/node_modules`, join(dir, "node_modules"));
  edit(join(dir, "package.json"), (json) => Object.assign(json, { name: "my-app" }));
  MADE[kind]?.(dir);
  return dir;
}

/** Another app's Neon project, which is there first, with branches of its own. */
const OTHER_DATABASE: ServiceOptions = {
  neonProjects: [{ name: "other-app", branches: ["production", "seed", "preview", "staging"] }],
};

type App = { cwd: string; on: ReturnType<typeof services> };

/** A new app of a kind, and the services it goes live over: an account at each, with nothing of the app's, and a mail domain that is verified. */
function app(kind: Kind, options: ServiceOptions = {}): App {
  const cwd = mkdtempSync(join(tmpdir(), "launch-run-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync(template(kind), cwd, { recursive: true, verbatimSymlinks: true });
  return { cwd, on: services({ cwd, mailDomains: [DOMAIN], ...options }) };
}

/** The app's Vercel project, whatever it is called. */
function projectOf(state: State): VercelProject {
  const found = state.projects.find(({ domains }) => domains.some(({ name }) => name === ADDRESS));
  if (!found) throw new Error(`no Vercel project is at ${ADDRESS}`);
  return found;
}

/** What Vercel has of a variable for an environment. */
const valueIn = (state: State, name: string, environment: string) =>
  projectOf(state).envs.find(({ key, target }) => key === name && target.includes(environment))
    ?.value;
const production = (state: State, name: string) => valueIn(state, name, "production");

/** The app's site: its health route's answer, with what the database's check says for a request with the token Production holds. */
const site =
  ({ cwd, on: { state } }: App): typeof fetch =>
  async (input, init) => {
    const { id } = projectOf(state);
    const served = state.deployments.some(({ projectId }) => projectId === id);
    if (!served || String(input) !== `https://${ADDRESS}/api/health`) {
      return new Response("The page could not be found", { status: 404 });
    }
    const token = production(state, "HEALTH_TOKEN");
    const given = new Headers(init?.headers).get("authorization");
    if (!token || given !== `Bearer ${token}`) return Response.json({ ok: true });
    if (state.databaseDown) return Response.json({ ok: true, db: "down", migrations: "unknown" });
    const host = production(state, "PRODUCTION_DATABASE_HOST");
    const applied = state.neonProjects
      .flatMap(({ branches }) => branches)
      .find(({ id }) => host?.startsWith(`ep-${id}.`));
    const database = { execute: async () => ({ rows: [{ count: applied?.migrations }] }) };
    const migrations = await migrationStatus(database as never, join(cwd, "drizzle"));
    return Response.json({ ok: true, db: "up", migrations });
  };

/** What the app's owner answers, by the question; undefined for one they do not expect. "" is Enter. */
function owner(question: string): string | undefined {
  if (question.includes("Go ahead?")) return "y";
  if (/Send mail from\?|First admin's email\?/.test(question)) return "";
  if (question.includes("client ID")) return GOOGLE.GOOGLE_CLIENT_ID;
  if (question.includes("client secret")) return GOOGLE.GOOGLE_CLIENT_SECRET;
  return question.match(/ already has (\S+)\. Type it again/)?.[1];
}

/** Runs `stack` in the app's folder; gives what this one run printed, asked, called and changed. `answer` goes ahead of `owner`, and with `null` there is no terminal. */
async function stack(
  { cwd, on }: App,
  argv: string[],
  { env = {}, answer }: { env?: Record<string, string>; answer?: typeof owner | null } = {},
) {
  vi.stubGlobal("fetch", site({ cwd, on }));
  const [called, changed] = [on.calls.length, on.changes.length];
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const code = await runCli(argv, {
    cwd,
    env: { PATH: "/bin", ...env },
    exec: on.exec,
    log: (line) => out.push(line),
    error: (line) => err.push(line),
    ...(answer !== null && {
      ask: async (question) => {
        asked.push(question.trim());
        const typed = answer?.(question) ?? owner(question);
        if (typed === undefined) throw new Error(`a question no test expects: ${question}`);
        return typed;
      },
    }),
  });
  return {
    code,
    out,
    err,
    asked,
    calls: on.calls.slice(called),
    changes: on.changes.slice(changed),
  };
}

const launch = (at: App, options?: Parameters<typeof stack>[2], ...args: string[]) =>
  stack(at, ["launch", ...args], options);

/** An app that a run took live. */
async function launched(kind: Kind, options?: ServiceOptions): Promise<App> {
  const at = app(kind, options);
  const { code, out } = await launch(at);
  expect(code, out.join("\n")).toBe(0);
  return at;
}

/** A new app whose run was cut short right after the last change that begins with `last`. */
async function cutAfter(kind: Kind, last: string): Promise<App> {
  const { changes } = (await launched(kind)).on;
  const at = app(kind);
  at.on.cutAfter(changes.findLastIndex((change) => change.startsWith(last)) + 1);
  expect((await launch(at)).code).toBe(1);
  expect(at.on.changes.at(-1)).toContain(last);
  at.on.cutAfter();
  return at;
}

/** Everything there is of the app at the four services, so that one of anything made twice shows. */
const madeOf = ({ on: { state } }: App) => ({
  projects: state.projects.map(({ name, link }) => `${name} from ${link?.org}/${link?.repo}`),
  settings: state.projects
    .flatMap(({ envs }) => envs.flatMap(({ key, target }) => target.map((at) => `${key} ${at}`)))
    .sort(),
  deployments: state.deployments.length,
  neon: state.neonProjects.map(({ name, branches }) => ({
    name,
    branches: branches.map((branch) => branch.name),
    admins: branches.flatMap(({ admins }) => admins),
  })),
  domains: state.mailDomains.map(({ name }) => name),
  repositories: state.repositories.map(({ name, folder }) => ({
    name,
    branches: git(folder, "for-each-ref", "--format=%(refname:lstrip=2)"),
  })),
});

const BOTH = ["preview", "production"];
const settings = (names: string[], targets = BOTH) =>
  names.flatMap((name) => targets.map((target) => `${name} ${target}`));

const DATABASE = [
  ...settings(["DATABASE_URL", "DATABASE_URL_UNPOOLED", "HEALTH_TOKEN"]),
  ...settings(["PRODUCTION_DATABASE_HOST"], ["development", ...BOTH]),
];
const SIGN_IN = [
  ...settings(["BETTER_AUTH_SECRET", "EMAIL_FROM", "RESEND_API_KEY"]),
  "PREVIEW_SIGN_IN_SECRET preview",
];
/** What each kind is asked in its first run, the services it uses, and the settings it has once live. */
const EXPECTED: Record<Kind, { asked: unknown[]; uses: string[]; settings: string[] }> = {
  site: { asked: [ASKS.yes], uses: ["github", "vercel"], settings: [] },
  scheduled: {
    asked: [ASKS.yes],
    uses: ["github", "neon", "vercel"],
    settings: [...settings(["CRON_SECRET"]), ...DATABASE],
  },
  members: {
    asked: [ASKS.mail, ASKS.admin, ASKS.yes],
    uses: ["github", "neon", "resend", "vercel"],
    settings: [...DATABASE, ...SIGN_IN],
  },
  google: {
    asked: [ASKS.mail, ASKS.admin, ASKS.yes, ASKS.googleId, ASKS.googleSecret],
    uses: ["github", "neon", "resend", "vercel"],
    settings: [...DATABASE, ...SIGN_IN, ...settings(Object.keys(GOOGLE), ["production"])],
  },
  everything: {
    asked: [ASKS.mail, ASKS.admin, ASKS.yes],
    uses: ["github", "neon", "resend", "vercel"],
    settings: [...settings(["CRON_SECRET", "TOKEN_ENCRYPTION_KEY"]), ...DATABASE, ...SIGN_IN],
  },
};

describe("a new app", () => {
  it.each(KINDS)("takes each kind live, and asks only about what it has: %s", async (kind) => {
    const at = app(kind);
    const { code, out, err, asked, calls, changes } = await launch(at);
    expect(code, out.join("\n")).toBe(0);
    expect(err).toEqual([]);
    expect(out).toContain(CHECKED);
    expect(out).toContain(LIVE);
    // It does what it listed, as it listed it.
    expect(out.filter((line) => line.startsWith("  +"))).toEqual([]);
    const { asked: questions, uses, settings } = EXPECTED[kind];
    expect(asked).toEqual(questions);
    // Each change begins with the service it is at.
    expect([...new Set(changes.map((line) => line.split(" ")[0]))].sort()).toEqual(uses);
    // Its owner may not have the tools of the others.
    const run = new Set(calls.map(({ command }) => command));
    for (const tool of ["neon", "resend"]) expect(run.has(tool)).toBe(uses.includes(tool));
    expect(madeOf(at).settings).toEqual([...settings].sort());
  });

  it.each(KINDS)("gives Preview nothing of Production's: %s", async (kind) => {
    const { state } = (await launched(kind)).on;
    const names = [...new Set(projectOf(state).envs.map(({ key }) => key))].sort();
    const values = (name: string) => BOTH.map((target) => valueIn(state, name, target));
    const same = names.filter((name) => new Set(values(name)).size === 1);
    // Neither is a secret: the address mail comes from, and the host that tells Preview's code which database is production's.
    expect(same).toEqual(
      names.filter((name) => ["EMAIL_FROM", "PRODUCTION_DATABASE_HOST"].includes(name)),
    );

    const branches = state.neonProjects.flatMap((project) => project.branches);
    const main = branches.find((branch) => branch.default)?.id;
    const preview = branches.find(({ name }) => name === "preview")?.id;
    for (const [name, pooled] of [
      ["DATABASE_URL", "-pooler"],
      ["DATABASE_URL_UNPOOLED", ""],
    ] as const) {
      if (!names.includes(name)) continue;
      expect(values(name)).toEqual([
        expect.stringContaining(`@ep-${preview}${pooled}.`),
        expect.stringContaining(`@ep-${main}${pooled}.`),
      ]);
    }
  });

  it.each(KINDS)("leaves the doctor with nothing to say about a new app: %s", async (kind) => {
    const { code, out, err } = await stack(await launched(kind), ["doctor"]);
    expect(out.at(-1)).toBe("[doctor] 0 errors, 0 warnings.");
    expect(err).toEqual([]);
    expect(code).toBe(0);
  });

  it.each(["everything", "google"] as const)(
    "has settings its own code starts with: %s",
    async (kind) => {
      const { cwd, on } = await launched(kind);
      for (const target of BOTH) {
        const set = projectOf(on.state).envs.filter((variable) => variable.target.includes(target));
        const env = {
          ...Object.fromEntries(set.map(({ key, value }) => [key, value])),
          NODE_ENV: "production",
          VERCEL_ENV: target,
          VERCEL_URL: "my-app-abc123.vercel.app",
          VERCEL_PROJECT_PRODUCTION_URL: ADDRESS,
        };
        // It throws, with what the program said, when that refuses a value or misses one.
        execFileSync(process.execPath, ["src/lib/env.ts"], { cwd, env, stdio: "pipe" });
      }
    },
  );

  it.each(KINDS)("makes nothing on a second run: %s", async (kind) => {
    const { code, out, asked, changes } = await launch(await launched(kind));
    expect(changes).toEqual([]);
    expect(asked).toEqual([]);
    expect(out).toContain("Everything is in place.");
    expect(out.at(-1)).toBe(LIVE);
    expect(code).toBe(0);
  });
});

/** What the next run asks about, by the change it made last before it had linked the folder to what it made. */
const NOT_LINKED: Record<string, string> = {
  "vercel project my-app": "Vercel already has my-app.",
  "neon project my-app": "Neon already has my-app.",
  "github repository you/my-app": "GitHub already has you/my-app.",
};

describe("a run that was cut short", () => {
  it("finishes from wherever it was cut", { timeout: 180_000 }, async () => {
    const uncut = await launched("everything");
    const whole = madeOf(uncut);
    expect(whole).toEqual({
      projects: ["my-app from you/my-app"],
      settings: [...EXPECTED.everything.settings].sort(),
      deployments: 1,
      neon: [{ name: "my-app", branches: ["main", "seed", "preview"], admins: [YOU] }],
      domains: [DOMAIN],
      repositories: [{ name: "you/my-app", branches: "main" }],
    });
    for (let cut = 1; cut <= uncut.on.changes.length; cut += 1) {
      const at = app("everything");
      at.on.cutAfter(cut);
      const first = await launch(at);
      expect([first.code, first.changes.length]).toEqual([1, cut]);
      at.on.cutAfter();
      const { code, out, asked } = await launch(at);
      const last = first.changes.at(-1) ?? "";
      const after = `cut after ${last}`;
      expect(code, [after, ...out].join("\n")).toBe(0);
      // One that was made and not linked is taken up only on its owner's word.
      const taken = asked.filter((question) => question.includes(" already has "));
      const there = NOT_LINKED[last];
      expect(taken, after).toEqual(there ? [expect.stringContaining(there)] : []);
      expect(madeOf(at), after).toEqual(whole);
      // Nobody can use a key whose value was lost: its owner is told which one to delete.
      const used = at.on.state.projects.flatMap(({ envs }) => envs.map(({ value }) => value));
      const lost = at.on.state.mailKeys.filter(({ token }) => !used.includes(token));
      for (const { id } of lost) expect(out.join("\n"), after).toContain(`(${id})`);
    }
  });

  it("adds the mail domain once when it was cut right after", async () => {
    const at = app("members", { mailDomains: [] });
    const answer = (question: string) => (question.includes("Send mail from?") ? FROM : undefined);
    // After the Vercel project, the Neon project and its two branches.
    at.on.cutAfter(5);
    expect((await launch(at, { answer })).changes.at(-1)).toBe(`resend domain ${DOMAIN}`);
    at.on.cutAfter();
    for (const there of at.on.state.mailDomains) there.status = "verified";
    const { code, out, changes } = await launch(at, { answer });
    expect(changes.slice(0, 2)).toEqual([
      "resend key my-app production",
      "resend key my-app preview",
    ]);
    expect(madeOf(at).domains).toEqual([DOMAIN]);
    expect(out).toContain(LIVE);
    expect(code).toBe(0);
  });

  it("deploys on the run after the settings were made", async () => {
    const at = await cutAfter("members", "vercel env add");
    const { code, out, asked, changes } = await launch(at);
    expect(changes).toEqual(["vercel deploy my-app", `neon admin ${YOU}`, ...REPOSITORY_MADE]);
    expect(asked).toEqual([ASKS.admin, ASKS.yes]);
    expect(out).toContain(LIVE);
    expect(code).toBe(0);
  });

  it("makes the admin on the run after the deploy, and asks for nothing else", async () => {
    const at = await cutAfter("members", "vercel deploy");
    expect(madeOf(at).neon).toMatchObject([{ admins: [] }]);
    const { code, out, asked, changes } = await launch(at);
    expect(asked).toEqual([ASKS.admin, ASKS.yes]);
    expect(changes).toEqual([`neon admin ${YOU}`, ...REPOSITORY_MADE]);
    expect(madeOf(at).neon).toMatchObject([{ admins: [YOU] }]);
    expect(out).toContain(LIVE);
    expect(code).toBe(0);
  });
});

describe("an app that is live", () => {
  /** Takes away what a fresh clone does not have. */
  const unlink = ({ cwd }: App, ...links: string[]) => {
    for (const link of links) rmSync(join(cwd, link), { recursive: true });
  };

  it("changes nothing the app runs on, once it is live: linked and complete", async () => {
    const at = await launched("everything");
    writeFileSync(join(at.cwd, "src/draft.ts"), "export {};\n");
    const { code, out, changes } = await launch(at);
    expect(changes).toEqual([]);
    expect(git(at.cwd, "status", "--porcelain")).toBe("?? src/draft.ts");
    expect(out.at(-1)).toBe(LIVE);
    expect(code).toBe(0);
  });

  it("changes nothing the app runs on, once it is live: with settings missing", async () => {
    const at = await launched("everything");
    const gone = ["RESEND_API_KEY production", "RESEND_API_KEY preview", "DATABASE_URL preview"];
    const project = projectOf(at.on.state);
    project.envs = project.envs.filter(({ key, target }) => !gone.includes(`${key} ${target}`));
    const { code, out, asked, changes } = await launch(at);
    expect(changes).toEqual([]);
    expect(asked).toEqual([]);
    const left = out.slice(out.indexOf("Still to do:")).join("\n");
    for (const missing of gone) {
      const [name, target] = missing.split(" ");
      const where = target === "preview" ? "Preview" : "Production";
      expect(left).toContain(`${where} has no ${name}`);
    }
    expect(code).toBe(1);
  });

  it("changes nothing the app runs on, once it is live: with no .neon", async () => {
    const at = await launched("everything", OTHER_DATABASE);
    unlink(at, ".neon");
    const { code, out, asked, changes } = await launch(at, {
      answer: (question) => (question.includes("Which Neon project is it?") ? "2" : undefined),
    });
    expect(changes).toEqual([]);
    expect(asked).toEqual([
      expect.stringMatching(/^Production has a database\. Which Neon project is it\?/),
      ASKS.yes,
    ]);
    expect(out).toContain("  1. link this folder to the Neon project my-app");
    expect(out.at(-1)).toBe(LIVE);
    expect(code).toBe(0);
  });

  it("changes nothing the app runs on, once it is live: a fresh clone, and a project of another name", async () => {
    const at = await launched("everything");
    unlink(at, ".neon", ".vercel");
    projectOf(at.on.state).name = "other-name";
    const { code, out, changes } = await launch(at, {
      answer: (question) => (/Which (Neon )?project is/.test(question) ? "1" : undefined),
    });
    expect(changes).toEqual([]);
    expect(out).toContain("  1. link this folder to the Vercel project other-name");
    expect(out.at(-1)).toBe(LIVE);
    expect(code).toBe(0);
  });

  it("is asked for no more than a run with no terminal can know: a fresh clone", async () => {
    const at = await launched("everything");
    unlink(at, ".neon", ".vercel");
    const args: string[] = [];
    const run = async (...added: string[]) => {
      args.push(...added);
      const { code, out, changes } = await launch(at, { answer: null }, ...args);
      expect(changes).toEqual([]);
      const from = out.indexOf("This run needs:");
      return { code, out, needs: from < 0 ? [] : out.slice(from + 1) };
    };

    const first = await run();
    expect(first.needs).toEqual([
      "  --project: you/my-app deploys to Vercel already. Which project is this app's? One of my-app",
    ]);
    expect(first.code).toBe(1);
    const second = await run("--project", "my-app");
    expect(second.needs).toEqual([
      expect.stringMatching(/^ {2}--neon-project: Production has a database\./),
    ]);
    expect(second.code).toBe(1);
    const last = await run("--neon-project", "my-app", "--yes");
    expect(last.needs).toEqual([]);
    expect(last.out.at(-1)).toBe(LIVE);
    expect(last.code).toBe(0);
  });

  it("gets no second project when --team names another account than the one it is in", async () => {
    const at = app("members", { teams: TWO_TEAMS });
    expect((await launch(at, {}, "--team", "work")).code).toBe(0);
    unlink(at, ".neon", ".vercel");

    const answers = ["--mail-from", FROM, "--admin", YOU, "--neon-project", "my-app", "--yes"];
    const alone = await launch(at, { answer: null }, "--team", "mine", ...answers);
    expect(alone.changes).toEqual([]);
    expect(alone.out.join("\n")).toContain(
      "  --project: you/my-app deploys to Vercel already. Which project is this app's? One of my-app in Work",
    );
    expect(alone.code).toBe(1);

    const { code, out, changes } = await launch(
      at,
      { answer: (question) => (/Which (Neon )?project is/.test(question) ? "1" : undefined) },
      "--team",
      "mine",
    );
    expect(changes).toEqual([]);
    expect(out).toContain("  1. link this folder to the Vercel project my-app in Work");
    expect(out.at(-1)).toBe(LIVE);
    expect(code).toBe(0);
  });

  it.each(["scheduled", "members"] as const)(
    "does not call an app with its database down live: %s",
    async (kind) => {
      const at = await launched(kind);
      at.on.state.databaseDown = true;
      const { code, out, changes } = await launch(at);
      expect(out.join("\n")).toContain("db is down");
      expect(out.join("\n")).not.toContain("Live:");
      expect(changes).toEqual([]);
      expect(code).toBe(1);
    },
  );
});

it("names every need at once when Vercel has nothing of the app's", async () => {
  const at = app("everything", { teams: TWO_TEAMS });
  const { code, out, changes } = await launch(at, { answer: null });
  const needs = out.slice(out.indexOf("This run needs:") + 1);
  expect(needs.map((line) => line.trim().split(":")[0])).toEqual([
    "--team",
    "--mail-from",
    "--admin",
  ]);
  expect(changes).toEqual([]);
  expect(code).toBe(1);
});

describe("an app that changes while the run waits", () => {
  /** Answers as the owner does, once `change` has happened during the question that holds `text`. */
  const during =
    (text: string, change: () => void): typeof owner =>
    (question) => {
      if (question.includes(text)) change();
      if (question.includes("Press Enter")) return "";
      return question.includes("Send mail from?") ? FROM : undefined;
    };

  /** An app its owner committed and linked by hand to a Vercel project that has nothing yet. */
  function linkedByHand(options: ServiceOptions): App {
    const at = app("members", { projects: [{ name: "my-app" }], ...options });
    git(at.cwd, "add", "--all");
    git(at.cwd, "commit", "--quiet", "--message", "chore: start");
    writeProjectLink(at.cwd, { projectId: "prj_1", orgId: "team_1", projectName: "my-app" });
    return at;
  }

  /** Gives Production the other app's database, as its owner does by hand at Vercel. */
  function giveDatabase(state: State): void {
    const host = "ep-br-p-1-1.us-east-1.aws.neon.tech";
    const url = `postgresql://owner:npg_password_of_p-1@${host.replace(".", "-pooler.")}/neondb?sslmode=require`;
    const given = {
      PRODUCTION_DATABASE_HOST: ["encrypted", host],
      DATABASE_URL: ["sensitive", url],
    };
    for (const [key, [type = "", value]] of Object.entries(given)) {
      projectOf(state).envs.push({ id: key, key, type, target: ["production"], value });
    }
  }
  const WENT_LIVE =
    "  !    This app went live while this run waited: its settings are left as they are, and this run deploys nothing itself.";

  it("is given nothing at Neon, Resend or Vercel once it went live during the yes", async () => {
    const at = linkedByHand({ mailDomains: [] });
    const answer = during("Go ahead?", () => at.on.goLive("my-app"));
    const { code, out, asked, changes } = await launch(at, { answer });
    expect(asked).toEqual(["Send mail from?", ASKS.admin, ASKS.yes]);
    expect(changes).toEqual(REPOSITORY_MADE);
    expect(out.filter((line) => line === WENT_LIVE)).toHaveLength(1);
    const left = out.slice(out.indexOf("Still to do:")).join("\n");
    expect(left).toContain("Production has no database");
    expect(left).toContain("Mail is not set up");
    expect(code).toBe(1);
  });

  it("is given no mail domain, key or setting once it went live while its owner was waited for", async () => {
    const at = app("members", {
      mailDomains: [],
      neonProjects: [{ name: "my-app", branches: ["main", "seed", "preview"] }],
    });
    const [main, seed, preview] = at.on.state.neonProjects[0]?.branches ?? [];
    Object.assign(preview ?? {}, { parent_id: main?.id });
    const answer = during("Press Enter", () => {
      Object.assign(preview ?? {}, { parent_id: seed?.id });
      at.on.goLive("my-app");
    });
    const { code, asked, changes } = await launch(at, { answer });
    expect(asked.at(-1)).toMatch(/^Press Enter/);
    expect(changes).toEqual(["vercel project my-app", ...REPOSITORY_MADE]);
    expect(code).toBe(1);
  });

  it("is given no mail domain or key once it went live during a question that a look asks after the yes", async () => {
    const at = linkedByHand({ ...OTHER_DATABASE, mailDomains: [] });
    const answer = during("Go ahead?", () => giveDatabase(at.on.state));
    const { out, asked, changes } = await launch(at, {
      answer(question) {
        if (!question.includes("Production has a database.")) return answer(question);
        at.on.goLive("my-app");
        return "1";
      },
    });
    expect(asked.at(-1)).toMatch(/^Production has a database\. Which Neon project is it\?/);
    expect(
      changes.filter((line) => /^(resend|neon (project|branch)|vercel env)/.test(line)),
    ).toEqual([]);
    expect(out.filter((line) => line === WENT_LIVE)).toHaveLength(1);
  });

  it("goes on with the database Production was given during the yes, and gets no other", async () => {
    const at = linkedByHand(OTHER_DATABASE);
    const { state } = at.on;
    const answer = during("Go ahead?", () => giveDatabase(state));
    const { code, out, asked, changes } = await launch(at, {
      answer: (question) =>
        question.includes("Production has a database.") ? "1" : answer(question),
    });
    expect(asked).toEqual([
      ASKS.mail,
      ASKS.admin,
      ASKS.yes,
      expect.stringMatching(/^Production has a database\. Which Neon project is it\?/),
    ]);
    expect(changes.filter((line) => line.startsWith("neon project"))).toEqual([]);
    expect(state.neonProjects.map(({ name }) => name)).toEqual(["other-app"]);
    expect(out).toContain("  + 1  I will now link this folder to the Neon project other-app");
    expect(out).toContain(LIVE);
    expect(code).toBe(0);
  });
});

describe("another app in the same accounts", () => {
  it("keeps other apps' ids and keys away from the tools", async () => {
    const link = { type: "github", org: "you", repo: "other-app" };
    const at = app("everything", {
      ...OTHER_DATABASE,
      projects: [{ name: "other-app", link, live: true }],
    });
    const { state } = at.on;
    state.mailKeys.push({ id: "k-1", name: "other-app production", token: "re_other" });
    const [project] = state.projects;
    const env = {
      VERCEL_ORG_ID: project?.accountId ?? "",
      VERCEL_PROJECT_ID: project?.id ?? "",
      VERCEL_TEAM_ID: project?.accountId ?? "",
      NEON_PROJECT_ID: state.neonProjects[0]?.id ?? "",
      RESEND_API_KEY: "re_other",
    };
    const others = () => ({
      project,
      deployments: state.deployments.filter(({ projectId }) => projectId === project?.id),
      database: state.neonProjects[0],
      key: state.mailKeys[0],
    });
    const before = structuredClone(others());
    const { code, out, calls } = await launch(at, {
      env,
      answer(question) {
        if (question.includes("names the Neon project other-app. Is it this app's?")) return "n";
        return question.includes("or a name for one to create: [my-app]") ? "" : undefined;
      },
    });
    expect(out).toContain(LIVE);
    expect(code).toBe(0);
    expect(before.deployments).toHaveLength(1);
    expect(others()).toEqual(before);
    // A call that gives no environment has the shell's.
    const reached = calls.filter(({ options }) =>
      Object.keys(env).some((name) => name in (options?.env ?? env)),
    );
    expect(reached).toEqual([]);
    // What its owner refused is not on the list.
    expect(out.filter((line) => line.startsWith("Taken from your environment"))).toEqual([]);
    expect(production(state, "RESEND_API_KEY")).toMatch(/^re_token_of_/);
  });

  it("reads and changes no Neon project but the app's own", async () => {
    const at = app("everything", OTHER_DATABASE);
    const { state } = at.on;
    const other = structuredClone(state.neonProjects[0]);
    const runs = [await launch(at), await launch(at)];
    expect(runs.map(({ code }) => code)).toEqual([0, 0]);
    const ids = runs
      .flatMap(({ calls }) => calls.filter(({ command }) => command === "neon"))
      .flatMap(({ args }) => args.filter((arg) => /^p-\d+$/.test(arg)));
    expect([...new Set(ids)]).toEqual(["p-2"]);
    expect(state.neonProjects[0]).toEqual(other);
    const databases = projectOf(state).envs.flatMap(
      ({ value }) => value?.match(/ep-br-p-\d+/) ?? [],
    );
    expect(new Set(databases.map(String))).toEqual(new Set(["ep-br-p-2"]));
  });
});

describe("a secret", () => {
  /** The text of every file under `dir`, Git's own included, but not the packages'. */
  const textsIn = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return textsIn(path);
      return entry.isFile() ? [readFileSync(path, "utf8")] : [];
    });

  it.each(["everything", "google"] as const)("keeps every secret to itself: %s", async (kind) => {
    const at = app(kind);
    const temporary = mkdtempSync(join(tmpdir(), "launch-tmp-"));
    onTestFinished(() => rmSync(temporary, { recursive: true, force: true }));
    vi.stubEnv("TMPDIR", temporary);
    // The second run reads what it can of the first one's.
    const runs = [await launch(at), await launch(at)];
    expect(runs.map(({ code }) => code)).toEqual([0, 0]);

    const { secrets, state } = at.on;
    // Two of the values given to Vercel are no secret: the address mail comes from, which a question suggests, and the host of production's database, which a run names when it is not the app's. A value that Vercel can show, as the health token is, is one all the same.
    const shown = ["EMAIL_FROM", "PRODUCTION_DATABASE_HOST"].map((name) => production(state, name));
    const hidden = new Set(secrets.filter((value) => !shown.includes(value)));
    const { envs } = projectOf(state);
    const readable = envs
      .filter(({ type }) => type !== "sensitive")
      .flatMap(({ key, target }) => target.map((environment) => `${key} ${environment}`));
    expect(readable.sort()).toEqual(
      [
        ...settings(["EMAIL_FROM", "HEALTH_TOKEN"]),
        ...settings(["PRODUCTION_DATABASE_HOST"], ["development", ...BOTH]),
        "PREVIEW_SIGN_IN_SECRET preview",
        ...(kind === "everything" ? settings(["CRON_SECRET"]) : []),
      ].sort(),
    );
    for (const { key, value = "" } of envs) {
      if (!shown.includes(value)) expect(hidden, key).toContain(value);
    }
    expect([...hidden]).toContainEqual(expect.stringMatching(/^postgresql:.*@ep-br-p-1-1\./));
    const calls = runs.flatMap((run) => run.calls);
    const texts = [
      ...calls.flatMap(({ args }) => args),
      ...runs.flatMap(({ out, err, asked }) => [...out, ...err, ...asked]),
      ...textsIn(at.cwd),
      ...textsIn(temporary),
      // Git compresses what it keeps.
      git(at.cwd, "log", "--all", "--patch", "--root"),
    ];
    for (const secret of hidden) expect(texts.filter((text) => text.includes(secret))).toEqual([]);
    // One program has any in its environment: what makes the admin and asks for one has production's database.
    const given = calls.filter(({ options }) =>
      Object.values(options?.env ?? {}).some((value) => value !== undefined && hidden.has(value)),
    );
    expect(new Set(given.map(({ args }) => args[2]))).toEqual(new Set(["user:first-admin"]));
  });
});

describe("a run without a terminal", () => {
  const answers = ["--mail-from", FROM, "--admin", YOU];

  it("needs its answers up front without a terminal", async () => {
    const at = app("members");
    const unanswered = await launch(at, { answer: null });
    expect(unanswered.code).toBe(1);
    expect(unanswered.changes).toEqual([]);
    expect(unanswered.out.join("\n")).toMatch(
      /^This run needs:\n {2}--mail-from: .*\n {2}--admin: /m,
    );

    const { code, out } = await launch(at, { answer: null }, ...answers, "--yes");
    expect(out).toContain(LIVE);
    expect(code).toBe(0);
  });

  it("stops before it changes anything when --yes comes without the admin", async () => {
    const at = app("members");
    const mail = answers.slice(0, 2);
    const { code, out, changes } = await launch(at, { answer: null }, ...mail, "--yes");
    expect(code).toBe(1);
    expect(changes).toEqual([]);
    expect(git(at.cwd, "status", "--porcelain")).not.toBe("");
    expect(out.slice(-2)).toEqual(["This run needs:", "  --admin: First admin's email?"]);
  });
});

describe("Google's keys", () => {
  const NAMES = Object.keys(GOOGLE);
  const SHELL = { GOOGLE_CLIENT_ID: "shell-client-id", GOOGLE_CLIENT_SECRET: "shell-secret" };
  const keysOf = ({ on: { state } }: App) => NAMES.map((name) => production(state, name));
  /** The calls of a run that have one of the keys in their environment. One that gives none has the shell's. */
  const given = ({ calls }: Awaited<ReturnType<typeof launch>>) =>
    calls.filter(({ options }) => NAMES.some((name) => name in (options?.env ?? SHELL)));

  it("go to Production when both are typed", async () => {
    const at = app("google");
    const run = await launch(at);
    expect(keysOf(at)).toEqual(Object.values(GOOGLE));
    expect(run.asked.join("\n")).toContain(`https://${ADDRESS}/api/auth/callback/google`);
    expect(given(run)).toEqual([]);
    expect(run.code).toBe(0);
  });

  it("can be skipped, and the app goes live without Google", async () => {
    const at = app("google");
    const { code, out, asked } = await launch(at, {
      answer: (question) => (question.includes("client ID") ? "" : undefined),
    });
    expect(asked).toEqual([ASKS.mail, ASKS.admin, ASKS.yes, ASKS.googleId]);
    expect(keysOf(at)).toEqual([undefined, undefined]);
    expect(out).toContain(LIVE);
    expect(out.join("\n")).toMatch(/Google sign-in is off in production\. To turn it on, /);
    expect(code).toBe(0);
  });

  it("can both come from the environment", async () => {
    const at = app("google");
    const run = await launch(at, { env: SHELL });
    expect(run.asked).toEqual([ASKS.mail, ASKS.admin, ASKS.yes]);
    expect(run.out).toContain(`Taken from your environment: ${NAMES.join(", ")}`);
    expect(keysOf(at)).toEqual(Object.values(SHELL));
    expect(given(run)).toEqual([]);
    expect(run.code).toBe(0);
  });

  it.each([
    ["GOOGLE_CLIENT_ID", ASKS.googleSecret],
    ["GOOGLE_CLIENT_SECRET", ASKS.googleId],
  ] as const)("can come from the environment and the terminal: %s", async (name, asks) => {
    const at = app("google");
    const env = { [name]: SHELL[name] };
    const run = await launch(at, { env });
    expect(run.asked).toEqual([ASKS.mail, ASKS.admin, ASKS.yes, asks]);
    expect(keysOf(at)).toEqual(Object.values({ ...GOOGLE, ...env }));
    // With one of the two the app's own code does not start.
    expect(given(run)).toEqual([]);
    expect(run.code).toBe(0);
  });
});

describe("the ending", () => {
  it("gives the runbook's address once, whichever packages name the runbook", async () => {
    const at = await launched("members");
    projectOf(at.on.state).envs = [];
    rmSync(join(at.cwd, ".neon"));
    const { code, out, changes } = await launch(at);
    const lines = out.join("\n");
    // The database's, mail's and infra's own.
    for (const section of ["docs/runbook.md §2", "docs/runbook.md §5", "docs/runbook.md, §3"]) {
      expect(lines).toContain(section);
    }
    expect(out.at(-1)).toBe(RUNBOOK_AT);
    expect(out.filter((line) => line === RUNBOOK_AT)).toHaveLength(1);
    expect(changes).toEqual([]);
    expect(code).toBe(1);
  });

  it("says that a site which is up is not finished while something is left", async () => {
    const at = app("members", { mailDomains: [] });
    const { code, out } = await launch(at, {
      answer: (question) => (question.includes("Send mail from?") ? FROM : undefined),
    });
    expect(out).not.toContain(LIVE);
    const [, blank, title, left] = out.slice(out.indexOf(`${LIVE}, but not finished.`));
    expect([blank, title]).toEqual(["", "Still to do:"]);
    expect(left).toContain(`  add these records where ${DOMAIN}'s DNS is managed:`);
    expect(left).toContain(`TXT  resend._domainkey.${DOMAIN}`);
    expect(code).toBe(1);

    for (const domain of at.on.state.mailDomains) domain.status = "verified";
    const again = await launch(at);
    expect(again.changes).toEqual([]);
    expect(again.asked).toEqual([]);
    expect(again.out.at(-1)).toBe(LIVE);
    expect(again.code).toBe(0);
  });
});
