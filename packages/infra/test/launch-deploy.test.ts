import { chmodSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Env, LaunchStep } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
import { deployStep } from "../src/launch/deploy.ts";
import { launch } from "../src/launch/index.ts";
import { type Call, fakeContext } from "./helpers/context.ts";
import { fakeRun, readyApp, siteUp, writeFiles } from "./helpers/launch.ts";
import { type Deployment, git, gitWith } from "./helpers/services.ts";

const DEPLOY = "deploy to production";
const WAIT = "wait for the production build that is already going";
const INSPECT = "https://vercel.com/acme/my-app/dpl_going";
const PROJECT = { id: "prj_1", name: "my-app", orgId: "team_1" };

const build = (state: string, more: Partial<Deployment> = {}): Deployment => ({
  uid: "dpl_going",
  url: "my-app-going.vercel.app",
  state,
  inspectorUrl: INSPECT,
  projectId: "prj_1",
  target: "production",
  ...more,
});

type Options = Pick<NonNullable<Parameters<typeof fakeRun>[0]>, "answer" | "seams"> & {
  /** The owner's environment, for the app in `cwd`. */
  env?(cwd: string): Env;
};

/** The step in a linked app that has never run in production, whose project the run has taken up. */
async function deploying(opts: Options = {}, builds: Deployment[] = [], live = false) {
  const { cwd, on } = readyApp({ live });
  on.state.deployments.push(...builds);
  const fake = await fakeRun({ cwd, on, ...opts, env: opts.env?.(cwd) });
  await fake.run.use(PROJECT);
  return { ...fake, cwd, on, step: deployStep(fake.run) };
}

const isDeploy = (args: string[]) => args[0] === "deploy";
const deploys = (calls: Call[]) => calls.filter((call) => isDeploy(call.args));

/** Whether a `git` call is `command`, whichever options come before it. */
const runsGit = (args: string[], command: string) => ` ${args.join(" ")} `.includes(` ${command} `);
const isAdd = (args: string[]) => runsGit(args, "worktree add");
const isReset = (args: string[]) => runsGit(args, "reset --hard");
const isStatus = (args: string[]) => runsGit(args, "status --porcelain");
const isRemove = (args: string[]) => runsGit(args, "worktree remove");

const copyOf = (calls: Call[]) => calls.find((call) => isAdd(call.args))?.args.at(-2) ?? "";

/** The copy was in the system's temp folder, and nothing is left of it. */
function expectNoCopy({ cwd, calls }: { cwd: string; calls: Call[] }) {
  const copy = copyOf(calls);
  expect(dirname(dirname(copy))).toBe(tmpdir());
  expect(existsSync(dirname(copy))).toBe(false);
  expect(git(cwd, "worktree", "list").split("\n")).toHaveLength(1);
}

describe("stack launch's deploy", () => {
  it("uploads the commit's files and no other", async () => {
    let page: string | undefined;
    const t = await deploying({
      answer: (_, args) => {
        if (isDeploy(args)) page = readFileSync(join(String(args[4]), "src/app/page.tsx"), "utf8");
        return undefined;
      },
    });
    const committed = readFileSync(join(t.cwd, "src/app/page.tsx"), "utf8");
    writeFiles(t.cwd, {
      ".env.production-admin": "DATABASE_URL=postgres://production\n",
      ".neon": "{}",
      ".local-db/x": "",
      ".magic-links.log": "",
      "notes.txt": "",
      "src/app/page.tsx": "an edit nobody committed",
    });
    expect(await t.step.look()).toMatchObject({ is: "todo", line: DEPLOY });
    expect(t.run.live).toBe(false);
    expect(await t.step.do()).toBeUndefined();

    expect(t.on.state.uploads).toEqual([git(t.cwd, "ls-files").split("\n")]);
    expect(page).toBe(committed);
    expect(deploys(t.calls).map((call) => call.args)).toEqual([
      ["deploy", "--prod", "--yes", "--cwd", expect.stringMatching(/^\/.*\/app$/)],
    ]);
    expectNoCopy(t);
    expect(t.err).toEqual([]);
    expect(t.run.live).toBe(true);
    expect(await t.step.look()).toEqual({ is: "done", detail: "https://my-app.vercel.app" });
  });

  it("removes the copy when the deploy fails", async () => {
    const t = await deploying({
      answer: (_, args) => (isDeploy(args) ? { stdout: "", code: 1 } : undefined),
    });
    await expect(t.step.do()).rejects.toThrow(
      "vercel deploy failed (exit 1): what it said is above.",
    );
    expectNoCopy(t);
    expect(t.run.live).toBe(false);
  });

  it("removes the copy when the tool cannot be run", async () => {
    const t = await deploying({
      answer: (_, args) => {
        if (isDeploy(args)) throw new Error("spawn vercel ENOENT");
        return undefined;
      },
    });
    await expect(t.step.do()).rejects.toThrow("spawn vercel ENOENT");
    expectNoCopy(t);
  });

  // Git can fail with the copy made, and then still lists it.
  it("removes the copy when Git fails to make it, and uploads nothing", async () => {
    const t = await deploying({
      answer: (_, args) => {
        if (!isAdd(args)) return undefined;
        git(t.cwd, ...args);
        return { stdout: "", stderr: "fatal: no checkout\n", code: 128 };
      },
    });
    await expect(t.step.do()).rejects.toThrow(
      "git worktree add failed (exit 128): what it said is above.",
    );
    expect(t.err).toEqual(["fatal: no checkout"]);
    expect(deploys(t.calls)).toEqual([]);
    expectNoCopy(t);
  });

  /** What Vercel's tool asks Git in the folder it is given, before it collects the files. */
  const asksGit: Options["answer"] = (_, args, options) => {
    if (isDeploy(args)) {
      gitWith(options?.env, String(args[4]), "--no-optional-locks", "status", "-s");
    }
    return undefined;
  };

  /** A program that puts the app's `.env` in the folder it runs in, for Git to run. */
  function copiesEnv(cwd: string, name: string, when = "true") {
    const path = `.git/hooks/${name}`;
    writeFiles(cwd, { [path]: `#!/bin/sh\nif ${when}; then cp "${cwd}/.env" .env; fi\n` });
    chmodSync(join(cwd, path), 0o755);
    return join(cwd, path);
  }

  // The first is how many repositories get `.env` into each new worktree; the others run as the files are written and as they are looked at, by this program and by Vercel's.
  it.each(["post-checkout", "post-index-change", "fsmonitor"])(
    "uploads nothing that a hook of the repository's puts in the copy: %s",
    async (name) => {
      const t = await deploying({ answer: asksGit });
      const hook = copiesEnv(t.cwd, name);
      if (name === "fsmonitor") git(t.cwd, "config", "core.fsmonitor", hook);
      await t.step.do();
      expect(t.on.state.uploads).toEqual([git(t.cwd, "ls-files").split("\n")]);
    },
  );

  // Git from 2.54 on runs hooks that its configuration names, whatever `core.hooksPath` says. With 0 this one says that no file of the folder was written: a look at the files that saves what it found.
  it("uploads nothing that a hook in Git's configuration adds after the files are looked at", async () => {
    const t = await deploying({ answer: asksGit });
    const hook = copiesEnv(t.cwd, "configured", '[ "$1" = 0 ]');
    git(t.cwd, "config", "hook.ready.event", "post-index-change");
    git(t.cwd, "config", "hook.ready.command", hook);
    await t.step.do();
    expect(t.on.state.uploads).toEqual([git(t.cwd, "ls-files").split("\n")]);
  });

  it("gives Git and Vercel's tool its settings after the owner's own", async () => {
    const own = {
      EDITOR: "vi",
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "core.fsmonitor",
      GIT_CONFIG_VALUE_0: "true",
      GIT_CONFIG_KEY_1: "core.quotePath",
      GIT_CONFIG_VALUE_1: "false",
    };
    const t = await deploying({ env: () => ({ ...own, VERCEL_PROJECT_ID: "prj_other" }) });
    await t.step.do();
    const given = {
      ...own,
      GH_HOST: "github.com",
      GIT_CONFIG_COUNT: "5",
      GIT_CONFIG_KEY_2: "core.hooksPath",
      GIT_CONFIG_VALUE_2: "/dev/null",
      GIT_CONFIG_KEY_3: "core.fsmonitor",
      GIT_CONFIG_VALUE_3: "false",
      GIT_CONFIG_KEY_4: "core.sparseCheckout",
      GIT_CONFIG_VALUE_4: "false",
      GIT_OPTIONAL_LOCKS: "0",
    };
    const which = [isAdd, isReset, isStatus, isDeploy];
    const envs = which.map((is) => t.calls.find((call) => is(call.args))?.options?.env);
    expect(envs).toEqual([given, given, given, given]);
  });

  // With these Git works on the app's own folder, or its index, from wherever it runs.
  it.each([
    ["GIT_DIR and GIT_WORK_TREE", ["GIT_DIR", "GIT_WORK_TREE"]],
    ["GIT_DIR", ["GIT_DIR"]],
    ["GIT_WORK_TREE", ["GIT_WORK_TREE"]],
    ["GIT_INDEX_FILE", ["GIT_INDEX_FILE"]],
  ])("leaves the app's folder as it is with %s exported", async (_, names) => {
    const t = await deploying({
      answer: asksGit,
      env: (cwd) => {
        const at: Env = {
          GIT_DIR: join(cwd, ".git"),
          GIT_WORK_TREE: cwd,
          GIT_INDEX_FILE: join(cwd, ".git/index"),
        };
        return Object.fromEntries(names.map((name) => [name, at[name]]));
      },
    });
    const committed = git(t.cwd, "ls-files").split("\n");
    writeFiles(t.cwd, { "notes.txt": "a note", "src/app/page.tsx": "an edit nobody committed" });
    git(t.cwd, "add", "notes.txt");
    const before = git(t.cwd, "status", "--porcelain");
    await t.step.do();
    expect(git(t.cwd, "status", "--porcelain")).toBe(before);
    expect(readFileSync(join(t.cwd, "src/app/page.tsx"), "utf8")).toBe("an edit nobody committed");
    expect(t.on.state.uploads).toEqual([committed]);
    // What runs in the app's folder keeps them, for they say where its repository is.
    const kept = [isAdd, isRemove, isReset, isStatus, isDeploy].map((is) => {
      const given = t.calls.find((call) => is(call.args))?.options?.env ?? {};
      return names.filter((name) => name in given);
    });
    expect(kept).toEqual([names, names, [], [], []]);
    expectNoCopy(t);
  });

  // A hook in Git's own configuration, or a filter, is not turned off with the repository's.
  it.each([
    ["one Git ignores", { ".env": "DATABASE_URL=postgres://production\n" }, ".env"],
    ["one it does not", { "notes.txt": "a note of mine" }, "notes.txt"],
    [
      "a committed one with other text",
      { "src/app/page.tsx": "a note of mine" },
      "src/app/page.tsx",
    ],
  ])(
    "uploads nothing when the copy holds a file the commit does not: %s",
    async (_, files, named) => {
      const t = await deploying({
        answer: (_, args) => {
          if (!isReset(args)) return undefined;
          git(t.cwd, ...args);
          writeFiles(copyOf(t.calls), files);
          return { stdout: "", stderr: "", code: 0 };
        },
      });
      const stopped = await t.step.do().then(
        () => "",
        (error: Error) => error.message,
      );
      expect(stopped).toMatch(/holds what the commit does not, so nothing was uploaded: /);
      expect(stopped).toContain(`: ${named}. `);
      for (const text of Object.values(files)) expect(stopped).not.toContain(text.trim());
      expect(deploys(t.calls)).toEqual([]);
      expect(t.on.changes).toEqual([]);
      expectNoCopy(t);
    },
  );

  it("names ten of the files at most", async () => {
    const t = await deploying({
      answer: (_, args) => {
        if (!isReset(args)) return undefined;
        git(t.cwd, ...args);
        const names = Array.from({ length: 12 }, (_, index) => `node_modules/${index + 10}.js`);
        writeFiles(copyOf(t.calls), Object.fromEntries(names.map((name) => [name, ""])));
        return { stdout: "", stderr: "", code: 0 };
      },
    });
    await expect(t.step.do()).rejects.toThrow("node_modules/19.js and 2 more. ");
  });

  it("uploads the whole commit from a folder that holds a part of it", async () => {
    const t = await deploying();
    writeFiles(t.cwd, { "docs/a.md": "" });
    git(t.cwd, "add", "docs");
    git(t.cwd, "commit", "--quiet", "--message", "docs: a page");
    git(t.cwd, "sparse-checkout", "set", "src");
    expect(existsSync(join(t.cwd, "docs"))).toBe(false);
    await t.step.do();
    expect(t.on.state.uploads).toEqual([git(t.cwd, "ls-files").split("\n")]);
    expect(t.on.state.uploads[0]).toContain("docs/a.md");
    expectNoCopy(t);
  });

  const SIGNALS = ["SIGINT", "SIGHUP", "SIGTERM"] as const;
  const listeners = () => SIGNALS.map((name) => process.listenerCount(name));

  // The terminal sends Ctrl-C to the tool too, whose end is then a deploy that failed.
  it("outlives a signal while there is a copy to remove", async () => {
    const before = listeners();
    let during: number[] = [];
    const t = await deploying({
      answer: (_, args) => {
        if (!isDeploy(args)) return undefined;
        during = listeners();
        process.emit("SIGINT", "SIGINT");
        return { stdout: "", code: 1 };
      },
    });
    await expect(t.step.do()).rejects.toThrow("vercel deploy failed");
    expect(during).toEqual(before.map((count) => count + 1));
    expect(listeners()).toEqual(before);
    expectNoCopy(t);
  });

  it.each(SIGNALS)(
    "stops there, once the copy is gone, at a %s after the deploy",
    async (signal) => {
      const { cwd, on } = readyApp({ live: false, typed: ["y"] });
      let later = 0;
      const look = async () => ({ is: "todo", line: "make the first admin", byHand: "" }) as const;
      const admin: LaunchStep = {
        name: "first admin",
        when: "after-deploy",
        look,
        do: async () => {
          later += 1;
          return undefined;
        },
      };
      const { ctx, calls, out } = fakeContext({
        cwd,
        on,
        packages: [{ name: "@acme/admin", launch: async () => ({ steps: [admin] }) }],
        answer: (_, args) => {
          if (isRemove(args)) process.emit(signal, signal);
          return undefined;
        },
      });
      expect(await launch(ctx, [], siteUp())).toBe(1);
      expect(on.changes).toEqual(["vercel deploy my-app"]);
      expect(out.at(-1)).toBe("Stopped: nothing more was done.");
      expect(later).toBe(0);
      expectNoCopy({ cwd, calls });
    },
  );

  // SIGTERM reaches this program alone, so Git goes on.
  it("uploads nothing after a signal that came while the copy was made", async () => {
    const t = await deploying({
      answer: (_, args) => {
        if (isReset(args)) process.emit("SIGTERM", "SIGTERM");
        return undefined;
      },
    });
    await expect(t.step.do()).rejects.toThrow("Stopped: nothing more was done.");
    expect(deploys(t.calls)).toEqual([]);
    expect(t.on.changes).toEqual([]);
    expectNoCopy(t);
  });

  it.each([
    ["fails", { stdout: "", code: 1 }, "vercel deploy failed (exit 1)"],
    ["works", undefined, undefined],
  ])(
    "leaves no copy when Git cannot be run to remove it, and the deploy %s",
    async (_, answer, why) => {
      const before = listeners();
      const t = await deploying({
        answer: (_, args) => {
          if (isRemove(args)) throw new Error("spawn git EAGAIN");
          return isDeploy(args) ? answer : undefined;
        },
      });
      const end = await t.step.do().then(
        () => undefined,
        (error: Error) => error.message,
      );
      expect(end).toEqual(why && expect.stringContaining(why));
      expect(existsSync(dirname(copyOf(t.calls)))).toBe(false);
      expect(listeners()).toEqual(before);
    },
  );

  it("stops with the tool's message on the screen", async () => {
    const { cwd, on } = readyApp({ live: false, typed: ["y"] });
    const { ctx, calls, out, err } = fakeContext({
      cwd,
      on,
      answer: (_, args) =>
        isDeploy(args) ? { stdout: '{"reason":"refused"}\n', code: 1 } : undefined,
    });
    expect(await launch(ctx, [], siteUp())).toBe(1);
    expect(out.slice(-3)).toEqual([
      "",
      "  ✗ 1  deploy: vercel deploy failed (exit 1): what it said is above.",
      "Run this again to carry on from here.",
    ]);
    // Its progress and its errors are on stderr, which is the owner's screen unless the call is quiet.
    expect(deploys(calls).map((call) => call.options?.quiet)).toEqual([undefined]);
    expect(err).toEqual(['{"reason":"refused"}']);
    expect(on.changes).toEqual([]);
  });

  it("is done once production has run", async () => {
    const t = await deploying({}, [build("BUILDING")], true);
    expect(await t.step.look()).toEqual({ is: "done", detail: "https://my-app.vercel.app" });
    expect(t.on.changes).toEqual([]);
  });

  it("is to do before there is a project, and asks Vercel nothing", async () => {
    const { run, calls } = await fakeRun();
    expect(await deployStep(run).look()).toMatchObject({ is: "todo", line: DEPLOY });
    expect(calls).toEqual([]);
  });

  it("deploys nothing when production has run since the look", async () => {
    const t = await deploying();
    expect(await t.step.look()).toMatchObject({ line: DEPLOY });
    t.on.state.deployments.push(build("READY"));
    expect(await t.step.do()).toBeUndefined();
    expect(t.on.changes).toEqual([]);
    expect(t.run.live).toBe(true);
  });
});

// Vercel's tool returns when the build says that it is over, which is not when the list of deployments does.
describe("a deploy that Vercel is slow to list", () => {
  /** A step whose deploy works and records nothing: `after` is what each wait changes in `builds`. */
  async function slow(builds: Deployment[], after: (waited: number, builds: Deployment[]) => void) {
    const waits: number[] = [];
    const listed: Deployment[] = [];
    const t = await deploying({
      answer: (_, args) => {
        if (!isDeploy(args)) return undefined;
        t.on.state.deployments.push(...listed.splice(0));
        return { stdout: "https://my-app-going.vercel.app\n", code: 0 };
      },
      seams: {
        wait: async (ms) => {
          waits.push(ms);
          after(waits.length, t.on.state.deployments);
        },
      },
    });
    listed.push(...builds);
    return { ...t, waits };
  }

  it("waits for one that is listed as still building", async () => {
    const going = build("BUILDING");
    const t = await slow([going], (waited) => {
      if (waited === 2) going.state = "READY";
    });
    expect(await t.step.do()).toBeUndefined();
    expect(t.waits).toEqual([5000, 5000]);
    expect(t.run.live).toBe(true);
    expect(deploys(t.calls)).toHaveLength(1);
  });

  it("waits for one that is not listed", async () => {
    const t = await slow([], (waited, builds) => {
      if (waited === 2) builds.push(build("READY"));
    });
    expect(await t.step.do()).toBeUndefined();
    expect(t.waits).toEqual([5000, 5000]);
    expect(t.run.live).toBe(true);
  });

  it("does not take an earlier one that failed for it", async () => {
    const t = await slow([], (waited, builds) => {
      if (waited === 2) builds.push(build("READY"));
    });
    t.on.state.deployments.push(build("ERROR", { uid: "dpl_earlier" }));
    expect(await t.step.do()).toBeUndefined();
    expect(t.waits).toEqual([5000, 5000]);
    expect(t.run.live).toBe(true);
  });

  // The list of those that are ready is another request.
  it("waits for one that is not yet among those that are ready", async () => {
    let deployed = false;
    let looks = 0;
    const waits: number[] = [];
    const t = await deploying({
      answer: (_, args) => {
        if (isDeploy(args)) {
          deployed = true;
          t.on.state.deployments.push(build("READY"));
          return { stdout: "", code: 0 };
        }
        const ready = args.some((arg) => arg.includes("state=READY"));
        if (!ready || !deployed) return undefined;
        looks += 1;
        return looks < 3 ? { stdout: '{"deployments":[]}', code: 0 } : undefined;
      },
      seams: { wait: async (ms) => void waits.push(ms) },
    });
    expect(await t.step.do()).toBeUndefined();
    expect(waits).toEqual([5000, 5000]);
    expect(t.run.live).toBe(true);
  });

  it("says that the deploy worked when it is never listed, and stops", async () => {
    const t = await slow([], () => {});
    await expect(t.step.do()).rejects.toThrow(
      "vercel deploy worked, and Vercel does not list it yet: run this again in a few minutes.",
    );
    expect(t.waits).toEqual(Array(12).fill(5000));
    expect(deploys(t.calls)).toHaveLength(1);
  });

  // Of a build that took a while, the minute starts when it leaves the list.
  it("gives a build that took a while the same minute", async () => {
    const going = build("BUILDING");
    const t = await slow([going], (waited, builds) => {
      if (waited === 20) builds.length = 0;
      if (waited === 22) builds.push(build("READY"));
    });
    expect(await t.step.do()).toBeUndefined();
    expect(t.waits).toHaveLength(22);
    expect(t.run.live).toBe(true);
  });

  it("stops at one that is listed as failed", async () => {
    const t = await slow([build("ERROR")], () => {});
    await expect(t.step.do()).rejects.toThrow(`ended in ERROR: ${INSPECT}`);
    expect(t.waits).toEqual([]);
  });
});

describe("a production build that is already going", () => {
  /** A whole run that finds `going`; `after` is what each wait does to it. */
  async function launched(going: Deployment, after: (waited: number) => void, typed = ["y"]) {
    const { cwd, on } = readyApp({ live: false, typed });
    on.state.deployments.push(going);
    const waits: number[] = [];
    const wait = async (ms: number) => {
      waits.push(ms);
      after(waits.length);
    };
    const { ctx, out } = fakeContext({ cwd, on });
    const code = await launch(ctx, [], siteUp({ wait }));
    return { code, out, on, cwd, waits };
  }

  it.each(["QUEUED", "INITIALIZING", "BUILDING"])(
    "waits for a production build that is already going, and starts none: %s",
    async (state) => {
      const going = build(state);
      const { code, out, on, waits } = await launched(going, (waited) => {
        going.state = waited < 2 ? "BUILDING" : "READY";
      });
      expect(code).toBe(0);
      expect(out).toContain(`  1. ${WAIT}`);
      expect(out).toContain("  ✓ 1  https://my-app.vercel.app");
      expect(waits).toEqual([5000, 5000]);
      expect(on.changes).toEqual([]);
    },
  );

  it.each(["ERROR", "CANCELED"])(
    "stops at one that ends in %s, and deploys on the next run",
    async (state) => {
      const going = build("BUILDING");
      const { code, out, on, cwd } = await launched(going, () => {
        going.state = state;
      });
      expect(code).toBe(1);
      expect(out.slice(-2)).toEqual([
        `  ✗ 1  deploy: the production build that was going ended in ${state}: ${INSPECT}`,
        "Run this again to carry on from here.",
      ]);
      expect(on.changes).toEqual([]);

      const again = fakeContext({ cwd, on });
      expect(await launch(again.ctx, ["--yes"], siteUp())).toBe(0);
      expect(again.out).toContain(`  1. ${DEPLOY}`);
      expect(on.changes).toEqual(["vercel deploy my-app"]);
    },
  );

  // The list said that the run would wait, so it does not start a build in its place.
  it("starts none for one that failed before the wait", async () => {
    const going = build("BUILDING");
    const t = await deploying({}, [going]);
    expect(await t.step.look()).toMatchObject({ is: "todo", line: WAIT });
    going.state = "ERROR";
    expect(await t.step.look()).toMatchObject({ is: "todo", line: WAIT });
    await expect(t.step.do()).rejects.toThrow(INSPECT);
    expect(t.on.changes).toEqual([]);
  });

  it("follows the newest one", async () => {
    const [first, second] = [build("BUILDING"), build("QUEUED", { uid: "dpl_newer" })];
    const t = await deploying(
      {
        seams: {
          wait: async () => {
            first.state = "CANCELED";
            if (t.on.state.deployments.includes(second)) second.state = "READY";
            else t.on.state.deployments.push(second);
          },
        },
      },
      [first],
    );
    await t.step.look();
    expect(await t.step.do()).toBeUndefined();
    expect(t.run.live).toBe(true);
    expect(t.on.changes).toEqual([]);
  });

  it("is waited for when it started after the look", async () => {
    const going = build("QUEUED");
    const t = await deploying({
      seams: {
        wait: async () => {
          going.state = "READY";
        },
      },
    });
    expect(await t.step.look()).toMatchObject({ line: DEPLOY });
    t.on.state.deployments.push(going);
    expect(await t.step.do()).toBeUndefined();
    expect(t.run.live).toBe(true);
    expect(t.on.changes).toEqual([]);
  });

  it("stops when it is gone from Vercel", async () => {
    const t = await deploying({}, [build("BUILDING")]);
    await t.step.look();
    t.on.state.deployments.length = 0;
    await expect(t.step.do()).rejects.toThrow(
      "the production build that was going is gone from Vercel",
    );
    expect(t.on.changes).toEqual([]);
  });

  it("is waited for 45 minutes, and no longer", async () => {
    let waited = 0;
    const t = await deploying(
      {
        seams: {
          wait: async (ms) => {
            waited += ms;
          },
        },
      },
      [build("BUILDING")],
    );
    await expect(t.step.do()).rejects.toThrow(
      `the production build is still going after 45 minutes: ${INSPECT}`,
    );
    expect(waited).toBe(45 * 60_000);
    expect(t.on.changes).toEqual([]);
  });
});
