import { describe, expect, it } from "vitest";
import { launch } from "../src/launch/index.ts";
import { repositoryStep } from "../src/launch/repository.ts";
import { type Call, fakeContext } from "./helpers/context.ts";
import {
  CONNECTED,
  committedApp,
  fakeRun,
  linkedApp,
  liveEnding,
  newApp,
  ORIGIN,
  REPOSITORY_DONE,
  REPOSITORY_MADE,
  siteUp,
  writeFiles,
} from "./helpers/launch.ts";
import { git, type ServiceOptions, services, type VercelProject } from "./helpers/services.ts";

const GO_AHEAD = "Go ahead? [y/N]";
const TAKEN = "GitHub already has you/my-app. Type it again to use that one, or another name:";
const INSTALLATIONS = "https://github.com/apps/vercel/installations/select_target";
const NOT_LEFT = { is: "done", detail: REPOSITORY_DONE };
const PROJECT = { id: "prj_1", name: "my-app", orgId: "team_1" };
/** What a call that reaches GitHub through Git starts with. */
const AS_GH = [
  "-c",
  "credential.https://github.com.helper=",
  "-c",
  "credential.https://github.com.helper=!gh auth git-credential",
];

const deploysFrom = (org: string, repo: string) => ({ link: { type: "github", org, repo } });

type Options = Omit<ServiceOptions, "cwd" | "projects"> & {
  args?: string[];
  env?: Record<string, string>;
  /** Answers a call ahead of the services. */
  answer?: NonNullable<Parameters<typeof fakeContext>[0]>["answer"];
  /** What the app's Vercel project has besides its name. */
  project?: Partial<VercelProject>;
};

/** The services of an app in `cwd` whose production has run, so that the repository is all there is to do. */
const live = (cwd: string, { project, ...opts }: Options = {}) =>
  services({ cwd, projects: [{ name: "my-app", live: true, ...project }], ...opts });

/** `launch` in `cwd`, over services of its own or, to run again, over `on`. */
async function launched(cwd: string, opts: Options = {}, on = live(cwd, opts)) {
  const { ctx, calls, out, err } = fakeContext({ cwd, on, env: opts.env, answer: opts.answer });
  const code = await launch(ctx, opts.args ?? [], siteUp());
  return { on, code, calls, out, err, asked: on.asked.map((a) => a.question.trim()) };
}

/** The step over a run of its own, whose project the run has taken up. */
async function step(cwd: string, { args = [], answer, ...opts }: Options = {}) {
  const on = live(cwd, opts);
  const fake = await fakeRun({ cwd, on, args, answer });
  await fake.run.use(PROJECT);
  return { ...fake, on, step: repositoryStep(fake.run) };
}

/** Whether a call is this command, whichever options come before it. */
const isCall = (command: string, ...words: string[]) => {
  const said = ` ${words.join(" ")} `;
  return (call: Call) => call.command === command && ` ${call.args.join(" ")} `.includes(said);
};
const isPush = isCall("git", "push");
const isConnect = isCall("vercel", "git connect");

describe("a folder with no repository on GitHub", () => {
  it("creates a private repository, pushes the main branch and connects it", async () => {
    const cwd = linkedApp(null);
    const { on, code, calls, out, asked, err } = await launched(cwd, { typed: ["y"] });
    expect(code).toBe(0);
    expect(asked).toEqual([GO_AHEAD]);
    expect(out).toContain(
      "  1. create the private repository you/my-app, push, and connect it to Vercel",
    );
    expect(out.slice(-4)).toEqual([`  ✓ 1  ${REPOSITORY_DONE}`, "", ...liveEnding()]);
    expect(on.changes).toEqual(REPOSITORY_MADE);
    expect(err).toEqual([]);

    const [made] = on.state.repositories;
    expect(made?.private).toBe(true);
    expect(git(made?.folder ?? "", "rev-parse", "main")).toBe(git(cwd, "rev-parse", "main"));
    expect(git(cwd, "rev-parse", "--abbrev-ref", "main@{upstream}")).toBe("origin/main");
    expect(on.state.projects[0]?.link).toEqual(CONNECTED.link);
    expect(calls.filter(isConnect).map((call) => call.args)).toEqual([
      ["git", "connect", ORIGIN, "--yes"],
    ]);

    const again = await launched(cwd, {}, on);
    expect(again.code).toBe(0);
    expect(again.out).toContain("Everything is in place.");
    expect(on.changes).toEqual(REPOSITORY_MADE);
  });

  it("is on the list of an app that has no commit and no project yet", async () => {
    const cwd = newApp();
    const { on, out } = await launched(cwd, { typed: ["n"] }, services({ cwd, typed: ["n"] }));
    expect(out).toContain(
      "  3. create the private repository you/my-app, push, and connect it to Vercel",
    );
    expect(on.changes).toEqual([]);
  });

  it("pushes to and connects the origin that gh makes, over ssh where it is set to", async () => {
    const cwd = linkedApp(null);
    const on = live(cwd);
    on.state.ghProtocol = "ssh";
    const { code, calls } = await launched(cwd, { args: ["--yes"] }, on);
    expect(code).toBe(0);
    expect(on.changes).toEqual(REPOSITORY_MADE);
    expect(calls.find(isConnect)?.args[2]).toBe("git@github.com:you/my-app.git");
  });

  it("creates it on github.com, whichever host the shell names", async () => {
    const env = { GH_HOST: "github.example.com" };
    const { code, calls } = await launched(linkedApp(null), { args: ["--yes"], env });
    expect(code).toBe(0);
    const asked = calls.filter((call) => call.command === "gh");
    expect(asked.some(isCall("gh", "repo create"))).toBe(true);
    for (const { options } of asked) expect(options?.env?.GH_HOST).toBe("github.com");
  });

  it("makes nothing until the yes", async () => {
    const cwd = linkedApp(null);
    const { on, code } = await launched(cwd, { typed: ["n"] });
    expect(code).toBe(1);
    expect(on.changes).toEqual([]);
    expect(git(cwd, "remote")).toBe("");
  });

  // Cut right after the first, it is a repository that is nobody's `origin`, and its owner has to say that it is this app's.
  it.each([
    [1, ["--repo", "my-app"]],
    [2, []],
  ])("is carried on by the next run after change %i", async (changes, says) => {
    const cwd = linkedApp(null);
    const on = live(cwd);
    on.cutAfter(changes);
    expect((await launched(cwd, { args: ["--yes"] }, on)).code).toBe(1);
    expect(git(cwd, "remote")).toBe(changes === 1 ? "" : "origin");
    on.cutAfter();
    expect((await launched(cwd, { args: ["--yes", ...says] }, on)).code).toBe(0);
    expect(on.changes).toEqual(REPOSITORY_MADE);
    expect(on.state.repositories).toHaveLength(1);
  });

  it("creates none for a live app whose folder has no commit", async () => {
    const cwd = newApp();
    const link = { projectId: "prj_1", orgId: "team_1", projectName: "my-app" };
    writeFiles(cwd, { ".vercel/project.json": JSON.stringify(link) });
    const { on, code, out } = await launched(cwd, { args: ["--yes"] });
    expect(code).toBe(1);
    expect(on.changes).toEqual([]);
    expect(out.at(-1)).toBe(
      "  commit this app's files on main, then run this again: there is nothing yet to push to you/my-app.",
    );
  });

  it.each([
    ["the name again", ["you/my-app", "y"], []],
    ["the name without its owner", ["my-app", "y"], []],
    ["the name as an address ends", ["you/my-app.git", "y"], []],
    ["--repo with the name", ["y"], ["--repo", "my-app"]],
    ["--repo with the owner too", ["y"], ["--repo", "you/my-app"]],
    ["--repo with the name as an address ends", ["y"], ["--repo", "my-app.git"]],
  ])("asks before using a repository that has the name: %s", async (_, typed, args) => {
    const cwd = linkedApp(null);
    const repositories = [{ name: "you/my-app", branches: [] }];
    const { on, code, out, asked } = await launched(cwd, { typed, args, repositories });
    expect(code).toBe(0);
    expect(asked).toEqual(args.length > 0 ? [GO_AHEAD] : [TAKEN, GO_AHEAD]);
    expect(out).toContain(
      "  1. push main to you/my-app, which is there and empty, and connect it to Vercel",
    );
    expect(on.changes).toEqual(["github push main", "vercel connect you/my-app"]);
    expect(git(cwd, "remote", "get-url", "origin")).toBe(ORIGIN);
  });

  it.each([
    ["another name typed", ["other-app", "y"], [], "you/other-app"],
    ["another owner's typed", ["acme/my-app", "y"], [], "acme/my-app"],
    ["--repo with a name", ["y"], ["--repo", "other-app"], "you/other-app"],
    ["--repo with an owner", ["y"], ["--repo", "acme/my-app"], "acme/my-app"],
    ["--repo as an address ends", ["y"], ["--repo", "other-app.git"], "you/other-app"],
  ])("creates the one that is named: %s", async (_, typed, args, name) => {
    const cwd = linkedApp(null);
    const repositories = [{ name: "you/my-app" }];
    const { on, code } = await launched(cwd, { typed, args, repositories });
    expect(code).toBe(0);
    expect(on.changes).toEqual([
      `github repository ${name}`,
      "github push main",
      `vercel connect ${name}`,
    ]);
  });

  it("says that the one that is named is public, before the yes", async () => {
    const repositories = [{ name: "you/my-app", branches: [], private: false }];
    const args = ["--repo", "my-app"];
    const { on, out } = await launched(linkedApp(null), { typed: ["n"], args, repositories });
    expect(out).toContain(
      "  1. push main to the public repository you/my-app, which is there and empty, and connect it to Vercel",
    );
    expect(on.changes).toEqual([]);
  });

  it("leaves one that has the name and holds something to its owner", async () => {
    const cwd = linkedApp(null);
    const repositories = [{ name: "you/my-app", branches: ["topic"] }];
    const { on, code, out } = await launched(cwd, { args: ["--repo", "my-app"], repositories });
    expect(code).toBe(1);
    expect(on.changes).toEqual([]);
    expect(out.at(-1)).toBe(
      `  run \`git remote add origin ${ORIGIN}\` if you/my-app is this app's, then run this again, or name another with --repo: it holds something, and \`stack launch\` pushes only to an empty repository.`,
    );
    expect(git(cwd, "remote")).toBe("");
  });

  it("with no terminal says what would answer, and makes nothing", async () => {
    const repositories = [{ name: "you/my-app" }];
    const { on, code, out } = await launched(linkedApp(null), { args: ["--yes"], repositories });
    expect(code).toBe(1);
    expect(out.slice(-2)).toEqual([
      "This run needs:",
      "  --repo: GitHub already has you/my-app. Type it again to use that one, or another name",
    ]);
    expect(on.changes).toEqual([]);
  });

  it("asks again for a name GitHub does not take, and stops at one from --repo", async () => {
    const repositories = [{ name: "you/my-app" }];
    const typed = ["https://github.com/you/other-app", ".git", "other-app", "n"];
    const { out, asked } = await launched(linkedApp(null), { typed, repositories });
    const problem =
      "type a name, or owner/name, of letters, digits, hyphens, dots and underscores alone";
    expect(asked).toEqual([TAKEN, TAKEN, TAKEN, GO_AHEAD]);
    expect(out.filter((line) => line === `  ${problem}`)).toHaveLength(2);

    const given = await launched(linkedApp(null), { args: ["--repo", "my app", "--yes"] });
    expect(given.code).toBe(1);
    expect(given.out.at(-1)).toBe(`repository: --repo: ${problem}`);
    expect(given.on.changes).toEqual([]);
  });

  it.each([
    "error connecting to api.github.com",
    "gh: Bad credentials (HTTP 401)",
    "gh: Resource protected by organization SAML enforcement. (HTTP 403)",
  ])("does not take a name for free when GitHub cannot be asked: %s", async (said) => {
    const cwd = linkedApp(null);
    const on = live(cwd);
    on.state.githubFails = said;
    const { code, out, err } = await launched(cwd, { args: ["--yes"] }, on);
    expect(code).toBe(1);
    expect(err).toEqual([said]);
    expect(out.at(-1)).toBe(
      "repository: gh api repos/you/my-app failed (exit 1): what it said is above.",
    );
    expect(on.changes).toEqual([]);
  });

  it("shows why GitHub refuses to create one", async () => {
    const cwd = linkedApp(null);
    const stderr = "GraphQL: you cannot create a repository (createRepository)\n";
    const { on, code, out, err } = await launched(cwd, {
      args: ["--yes"],
      answer: (_, [first]) => (first === "repo" ? { stdout: "", stderr, code: 1 } : undefined),
    });
    expect(code).toBe(1);
    expect(err).toEqual([stderr.trim()]);
    expect(out).toContain(
      "  ✗ 1  repository: gh repo create failed (exit 1): what it said is above.",
    );
    expect(on.changes).toEqual([]);
  });

  it("does not take up a repository that got the name after the look", async () => {
    const cwd = linkedApp(null);
    const t = await step(cwd);
    expect(await t.step.look()).toMatchObject({ is: "todo", live: true });
    t.on.state.repositories.push(
      ...services({ repositories: [{ name: "you/my-app" }] }).state.repositories,
    );
    const why = "GitHub did not have you/my-app when this run looked, and has it now.";
    await expect(t.step.do()).rejects.toThrow(why);
    expect(t.on.changes).toEqual([]);
    expect(git(cwd, "remote")).toBe("");
  });

  it("creates none when the project is connected after the look", async () => {
    const t = await step(linkedApp(null));
    expect(await t.step.look()).toMatchObject({ is: "todo" });
    Object.assign(t.on.state.projects[0] ?? {}, deploysFrom("you", "other-app"));
    expect(await t.step.do()).toMatchObject({ is: "owner" });
    expect(t.on.changes).toEqual([]);
  });

  // A folder that lost its remote is not a new app.
  it.each([
    [
      "GitHub",
      deploysFrom("you", "other-app"),
      "https://github.com/you/other-app.git",
      "you/other-app",
    ],
    [
      "another host",
      { link: { type: "gitlab" } } as unknown as Partial<VercelProject>,
      "<its address>",
      "gitlab",
    ],
  ])("creates none when the project deploys from one: %s", async (_, project, address, name) => {
    const { on, code, out } = await launched(linkedApp(null), { args: ["--yes"], project });
    expect(code).toBe(1);
    expect(on.changes).toEqual([]);
    expect(out.at(-1)).toBe(
      `  run \`git remote add origin ${address}\`: the Vercel project deploys from ${name}, and this folder has no \`origin\`.`,
    );
  });
});

describe("a folder whose origin is on GitHub", () => {
  it.each([
    ["as it is", ORIGIN, {}],
    ["over ssh", "git@github.com:you/my-app.git", {}],
    // GitHub's names are the same in either case.
    [
      "in other letters",
      "https://github.com/You/My-App",
      { detail: expect.stringMatching(/^github\.com\/You\/My-App: a push/) },
    ],
  ])(
    "is done when origin has the main branch and the project deploys from it: %s",
    async (_, origin, more) => {
      const t = await step(linkedApp(origin), { project: CONNECTED });
      expect(await t.step.look()).toEqual({ ...NOT_LEFT, ...more });
      expect(t.run.notes).toEqual([]);
      expect(t.on.changes).toEqual([]);
    },
  );

  it("finishes a push that failed", async () => {
    const repositories = [{ name: "you/my-app", branches: [] }];
    const { on, code, out } = await launched(linkedApp(), { args: ["--yes"], repositories });
    expect(code).toBe(0);
    expect(out).toContain("  1. push main to you/my-app and connect it to Vercel");
    expect(on.changes).toEqual(["github push main", "vercel connect you/my-app"]);
  });

  it.each([
    ["and connects it", {}, " and connect it to Vercel"],
    ["when the project deploys from it already", CONNECTED, ""],
  ])("says that an empty origin is public, before the yes: %s", async (_, project, connects) => {
    const repositories = [{ name: "you/my-app", branches: [], private: false }];
    const { on, out } = await launched(linkedApp(), { typed: ["n"], repositories, project });
    expect(out).toContain(`  1. push main to the public repository you/my-app${connects}`);
    expect(on.changes).toEqual([]);
  });

  it("asks GitHub whether origin is public only for the line of a push", async () => {
    const isAsked = isCall("gh", "api repos/you/my-app");
    const holds = await step(linkedApp(), { repositories: [{ name: "you/my-app" }] });
    expect(await holds.step.look()).toMatchObject({ line: "connect you/my-app to Vercel" });
    expect(holds.calls.filter(isAsked)).toEqual([]);

    const repositories = [{ name: "you/my-app", branches: [], private: false }];
    const empty = await step(linkedApp(), { repositories });
    await empty.step.look();
    await empty.step.do();
    expect(empty.on.changes).toEqual(["github push main", "vercel connect you/my-app"]);
    expect(empty.calls.filter(isAsked)).toHaveLength(1);
  });

  // `gh` can be signed in as someone else than the key that Git reaches it with.
  it("does not call public an origin that GitHub does not show gh, and stops when GitHub gives no answer", async () => {
    const answers = [
      { stdout: "", stderr: "gh: Not Found (HTTP 404)\n", code: 1 },
      { stdout: "", stderr: "error connecting to api.github.com\n", code: 1 },
    ];
    const t = await step(linkedApp(), {
      repositories: [{ name: "you/my-app", branches: [] }],
      answer: (command) => (command === "gh" ? answers.shift() : undefined),
    });
    expect(await t.step.look()).toMatchObject({
      line: "push main to you/my-app and connect it to Vercel",
    });
    await expect(t.step.look()).rejects.toThrow("gh api repos/you/my-app failed (exit 1)");
    expect(t.err).toEqual(["error connecting to api.github.com"]);
  });

  it("pushes to one the project deploys from already", async () => {
    const repositories = [{ name: "you/my-app", branches: [] }];
    const { on, code, out, calls } = await launched(linkedApp(), {
      args: ["--yes"],
      repositories,
      project: CONNECTED,
    });
    expect(code).toBe(0);
    expect(out).toContain("  1. push main to you/my-app");
    expect(on.changes).toEqual(["github push main"]);
    expect(calls.filter(isConnect)).toEqual([]);
  });

  it("never pushes to a repository that holds something", async () => {
    const other = await launched(linkedApp(), {
      args: ["--yes"],
      repositories: [{ name: "you/my-app", branches: ["main/old", "topic"] }],
    });
    expect(other.code).toBe(1);
    expect(other.on.changes).toEqual([]);
    expect(other.out.at(-1)).toBe(
      "  run `git push --set-upstream origin main`, then run this again: you/my-app has other branches and no main, and `stack launch` pushes only to an empty repository.",
    );

    // Its `main` is not this folder's.
    const main = await launched(linkedApp(), {
      args: ["--yes"],
      repositories: [{ name: "you/my-app" }],
    });
    expect(main.code).toBe(0);
    expect(main.out).toContain("  1. connect you/my-app to Vercel");
    expect(main.on.changes).toEqual(["vercel connect you/my-app"]);
    for (const { calls } of [other, main]) expect(calls.filter(isPush)).toEqual([]);
  });

  it("pushes nothing to one that got a branch after the look", async () => {
    const t = await step(linkedApp(), { repositories: [{ name: "you/my-app", branches: [] }] });
    expect(await t.step.look()).toMatchObject({ is: "todo" });
    const [there] = t.on.state.repositories;
    const [full] = services({ repositories: [{ name: "you/my-app", branches: ["topic"] }] }).state
      .repositories;
    if (there && full) there.folder = full.folder;
    expect(await t.step.do()).toMatchObject({ is: "owner" });
    expect(t.calls.filter(isPush)).toEqual([]);
    expect(t.on.changes).toEqual([]);
  });

  // Git reads from `origin`'s own address, and pushes to its push addresses.
  it.each([
    ["to another", ["--push", "origin", "https://you:ghp_secret@github.com/you/other-app.git"]],
    ["to it and another", ["--add", "origin", "https://github.com/you/other-app.git"]],
    ["to another host", ["--push", "origin", "https://gitlab.com/you/my-app.git"]],
  ])("pushes nothing when origin pushes %s", async (_, setUrl) => {
    const owner = {
      is: "owner",
      what: "make `origin` push to you/my-app alone, then run this again: it pushes to another repository than it reads from. `git remote get-url --push --all origin` shows where.",
    };
    const other = { name: "you/other-app", branches: ["topic"] };
    for (const branches of [[], ["topic"]]) {
      const cwd = linkedApp();
      git(cwd, "remote", "set-url", ...setUrl);
      const t = await step(cwd, { repositories: [{ name: "you/my-app", branches }, other] });
      expect(await t.step.look()).toEqual(owner);
      expect(await t.step.do()).toEqual(owner);
      expect(t.calls.filter(isPush)).toEqual([]);
      expect(t.on.changes).toEqual([]);
    }

    const cwd = linkedApp();
    const t = await step(cwd, { repositories: [{ name: "you/my-app", branches: [] }, other] });
    expect(await t.step.look()).toMatchObject({ is: "todo" });
    git(cwd, "remote", "set-url", ...setUrl);
    expect(await t.step.do()).toEqual(owner);
    expect(t.calls.filter(isPush)).toEqual([]);
    expect(t.on.changes).toEqual([]);
  });

  it("minds no push address when there is nothing to push", async () => {
    const cwd = linkedApp();
    git(cwd, "remote", "set-url", "--push", "origin", "https://github.com/you/other-app.git");
    const { on, code } = await launched(cwd, {
      args: ["--yes"],
      repositories: [{ name: "you/my-app" }],
    });
    expect(code).toBe(0);
    expect(on.changes).toEqual(["vercel connect you/my-app"]);
  });

  it("pushes to the same repository at an address of another form", async () => {
    const line = "push main to you/my-app and connect it to Vercel";
    const repositories = [{ name: "you/my-app", branches: [] }];
    const instead = linkedApp();
    git(instead, "config", "url.git@github.com:.pushInsteadOf", "https://github.com/");
    expect(git(instead, "remote", "get-url", "--push", "origin")).toBe(
      "git@github.com:you/my-app.git",
    );
    // The fake cannot take the push itself: Git rewrites an address once.
    const looked = await step(instead, { repositories });
    expect(await looked.step.look()).toMatchObject({ is: "todo", line });

    const cwd = linkedApp();
    git(cwd, "remote", "set-url", "--push", "origin", "git@github.com:You/My-App.git");
    const t = await step(cwd, { repositories });
    expect(await t.step.look()).toMatchObject({ is: "todo", line });
    expect(await t.step.do()).toBeUndefined();
    expect(t.on.changes).toEqual(["github push main", "vercel connect you/my-app"]);
  });

  it("pushes with gh's own sign-in, and says what a refused push may need", async () => {
    const refusal =
      "! [remote rejected] main -> main (refusing to allow an OAuth App to create or update workflow `.github/workflows/ci.yml` without `workflow` scope)";
    const repositories = [{ name: "you/my-app", branches: [] }];
    let said = refusal;
    const t = await step(linkedApp(), {
      repositories,
      answer: (_, args) =>
        args.includes("push") && said ? { stdout: "", stderr: `${said}\n`, code: 1 } : undefined,
    });
    await expect(t.step.do()).rejects.toThrow(
      /^git push failed \(exit 1\): what it said is above\. If GitHub refused the workflow files, run `gh auth refresh --scopes workflow`\.$/,
    );
    expect(t.err).toEqual([refusal]);

    // What it says is another cause, and no guess goes beside it.
    said = "pre-push: the workflow check failed\nerror: failed to push some refs to 'origin'";
    await expect(t.step.do()).rejects.toThrow(
      /^git push failed \(exit 1\): what it said is above\.$/,
    );
    expect(t.on.changes).toEqual([]);

    said = "";
    expect(await t.step.do()).toBeUndefined();
    expect(t.calls.filter(isPush).at(-1)?.args).toEqual([
      ...AS_GH,
      "push",
      "--set-upstream",
      "origin",
      "main",
    ]);
    const lists = t.calls.filter(isCall("git", "ls-remote"));
    expect(lists.at(-1)?.args).toEqual([...AS_GH, "ls-remote", "--heads", "origin"]);
  });

  it("stops the look with what Git says when origin cannot be read", async () => {
    const { on, code, out, err } = await launched(linkedApp(), { args: ["--yes"] });
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("remote: Repository not found.");
    expect(out.at(-1)).toBe("repository: git ls-remote failed (exit 128): what it said is above.");
    expect(on.changes).toEqual([]);
  });

  it.each([
    ["my-app", 0],
    ["You/My-App", 0],
    ["my-app.git", 0],
    ["other-app", 1],
    ["acme/my-app", 1],
  ])("goes on with origin, and stops for a --repo that names another: %s", async (repo, code) => {
    const end = await launched(linkedApp(), { args: ["--repo", repo], project: CONNECTED });
    expect(end.code).toBe(code);
    if (code === 1) {
      expect(end.out.at(-1)).toBe(
        `repository: --repo ${repo}: this folder's \`origin\` is you/my-app. Run this again without the option to go on with that one.`,
      );
    }
  });
});

describe("the project's connection", () => {
  it("connects only a project that is connected to nothing", async () => {
    const repositories = [{ name: "you/my-app" }];
    const { on, code, out, calls } = await launched(linkedApp(), {
      project: deploysFrom("you", "other"),
      repositories,
    });
    // A repository that was renamed looks the same, so this is nothing left to do.
    expect(code).toBe(0);
    expect(out).toContain("Everything is in place.");
    expect(out.at(-1)).toBe(
      "Repository: the Vercel project deploys from you/other, not you/my-app.",
    );
    expect(on.changes).toEqual([]);
    expect(calls.filter(isConnect)).toEqual([]);
  });

  it("does not say of another host's repository that a push deploys", async () => {
    const project = { link: { type: "gitlab" } } as unknown as Partial<VercelProject>;
    const t = await step(linkedApp(), { project, repositories: [{ name: "you/my-app" }] });
    expect(await t.step.look()).toEqual({ is: "done", detail: "github.com/you/my-app" });
    expect(t.run.notes).toEqual([
      "Repository: the Vercel project deploys from gitlab, not you/my-app.",
    ]);
  });

  it("leaves a connection made after the look", async () => {
    const repositories = [{ name: "you/my-app", branches: [] }];
    const t = await step(linkedApp(), {
      repositories,
      // While the push runs, someone connects the project elsewhere.
      answer: (_, args) => {
        if (!args.includes("push")) return undefined;
        Object.assign(t.on.state.projects[0] ?? {}, deploysFrom("you", "other"));
        return undefined;
      },
    });
    expect(await t.step.look()).toMatchObject({
      line: "push main to you/my-app and connect it to Vercel",
    });
    expect(await t.step.do()).toBeUndefined();
    expect(t.on.changes).toEqual(["github push main"]);
    expect(t.calls.filter(isConnect)).toEqual([]);
    expect(t.on.state.projects[0]?.link?.repo).toBe("other");
  });

  it("waits while Vercel cannot see the repository", async () => {
    const cwd = linkedApp();
    const repositories = [{ name: "you/my-app" }];
    const on = live(cwd, { typed: ["y", "", "s", "y", ""], repositories });
    on.state.vercelSeesRepository = false;
    const left = await launched(cwd, {}, on);
    expect(left.code).toBe(1);
    const wait = "       Press Enter when it's done, or s to skip.";
    expect(left.asked).toEqual([GO_AHEAD, wait.trim(), wait.trim()]);
    const only = `Only you can: let Vercel see the repository you/my-app:\n       ${INSTALLATIONS}`;
    expect(left.out.filter((line) => line === `  ! 1  ${only}`)).toHaveLength(2);
    expect(left.out.slice(-2)).toEqual([
      "Still to do:",
      `  let Vercel see the repository you/my-app:\n  ${INSTALLATIONS}`,
    ]);
    expect(left.err[0]).toContain("Couldn't find Git repository https://github.com/you/my-app.");
    expect(on.changes).toEqual([]);

    // Enter tries again, and by then Vercel can.
    const ask = on.ask;
    const next = {
      ...on,
      ask: (question: string) => {
        if (question.includes("Press Enter")) on.state.vercelSeesRepository = true;
        return ask(question);
      },
    };
    const again = await launched(cwd, {}, next);
    expect(again.code).toBe(0);
    expect(again.out).toContain(`  ✓ 1  ${REPOSITORY_DONE}`);
    expect(on.changes).toEqual(["vercel connect you/my-app"]);
  });

  it("does not wait with no terminal, and the next run connects", async () => {
    const cwd = linkedApp();
    const on = live(cwd, { repositories: [{ name: "you/my-app" }] });
    on.state.vercelSeesRepository = false;
    const left = await launched(cwd, { args: ["--yes"] }, on);
    expect(left.code).toBe(1);
    on.state.vercelSeesRepository = true;
    expect((await launched(cwd, { args: ["--yes"] }, on)).code).toBe(0);
    expect(on.changes).toEqual(["vercel connect you/my-app"]);
  });

  it.each([
    "✗ Can't connect https://github.com/you/my-app. The Git repository has reached its limit of 10 projects.",
    "✗ You don't have permission to connect https://github.com/you/my-app.",
    "✗ Failed to connect https://github.com/you/my-app.\n  Add a Login Connection to your GitHub account:\n    https://vercel.com/account/settings/authentication",
  ])("does not say why Vercel refuses when Vercel does: %s", async (stderr) => {
    const t = await step(linkedApp(), {
      repositories: [{ name: "you/my-app" }],
      answer: (_, args) =>
        args.includes("connect") ? { stdout: "", stderr: `${stderr}\n`, code: 1 } : undefined,
    });
    expect(await t.step.do()).toEqual({
      is: "owner",
      what: "connect you/my-app to the Vercel project: `vercel git connect` could not (exit 1), and what it said is above.",
      pause: true,
    });
    expect(t.err).toEqual([stderr]);
  });

  // With two remotes and no address the tool asks which one.
  it.each([ORIGIN, "git@github.com:you/my-app.git"])(
    "connects origin in an app that has a second remote: %s",
    async (origin) => {
      const cwd = linkedApp(origin);
      git(cwd, "remote", "add", "upstream", "https://github.com/acme/other-app.git");
      const { on, code, calls } = await launched(cwd, {
        args: ["--yes"],
        repositories: [{ name: "you/my-app" }],
      });
      expect(code).toBe(0);
      expect(on.changes).toEqual(["vercel connect you/my-app"]);
      expect(calls.filter(isConnect).map((call) => call.args)).toEqual([
        ["git", "connect", origin, "--yes"],
      ]);
    },
  );

  it("puts no sign-in that origin holds in an argument or a line", async () => {
    const secret = "ghp_secret";
    const cwd = linkedApp(`https://you:${secret}@github.com/you/my-app.git`);
    const repositories = [{ name: "you/my-app", branches: [] }];
    const on = live(cwd, { repositories });
    on.state.vercelSeesRepository = false;
    const { calls, out, err } = await launched(
      cwd,
      {
        args: ["--yes"],
        // The tool lists the remotes as Git's configuration has them.
        answer: (_, args) => {
          if (!args.includes("connect")) return undefined;
          const stderr = `Found a repository in your local Git Config: https://you:${secret}@github.com/you/my-app.git\n`;
          return { stdout: "", stderr, code: 1 };
        },
      },
      on,
    );
    expect(on.changes).toEqual(["github push main"]);
    expect(err).toEqual([
      "Found a repository in your local Git Config: https://github.com/you/my-app.git",
    ]);
    expect(JSON.stringify([calls.map((call) => call.args), out, err])).not.toContain(secret);
  });
});

describe("a folder whose origin is not on GitHub", () => {
  const ELSEWHERE = "https://gitlab.com/you/my-app.git";

  it("is done when the project is connected to a repository", async () => {
    const project = { link: { type: "gitlab" } } as unknown as Partial<VercelProject>;
    const { on, code, out, calls } = await launched(linkedApp(ELSEWHERE), { project });
    expect(code).toBe(0);
    expect(out.slice(-3)).toEqual(["Everything is in place.", ...liveEnding()]);
    expect(on.changes).toEqual([]);
    expect(calls.filter(isCall("git", "ls-remote"))).toEqual([]);
  });

  it.each([ELSEWHERE, "git@work:you/my-app.git", "https://github.com.example.com/you/my-app"])(
    "is left to its owner when it is not, with none created beside it: %s",
    async (origin) => {
      const { on, code, out, calls } = await launched(linkedApp(origin), { args: ["--yes"] });
      expect(code).toBe(1);
      expect(on.changes).toEqual([]);
      expect(out.at(-1)).toBe(
        "  push main to `origin`, and connect that repository in the Vercel project's settings, under Git: its address is not one on github.com, where `stack launch` does both.",
      );
      expect(calls.filter((call) => /repo|remote add|push/.test(call.args.join(" ")))).toEqual([]);
    },
  );
});

it("comes last: a run that does not deploy makes no repository", async () => {
  const cwd = committedApp();
  const on = services({ cwd });
  const { code } = await launched(
    cwd,
    {
      args: ["--yes"],
      answer: (_, [first]) => (first === "deploy" ? { stdout: "", code: 1 } : undefined),
    },
    on,
  );
  expect(code).toBe(1);
  expect(on.changes).toEqual(["vercel project my-app"]);
});
