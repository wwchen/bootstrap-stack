import { chmodSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { deployStep } from "../src/launch/deploy.ts";
import { launch } from "../src/launch/index.ts";
import { type Call, fakeContext } from "./helpers/context.ts";
import { fakeRun, readyApp, siteUp, writeFiles } from "./helpers/launch.ts";
import { type Deployment, git } from "./helpers/services.ts";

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

type Options = Pick<NonNullable<Parameters<typeof fakeRun>[0]>, "answer" | "seams">;

/** The step in a linked app that has never run in production, whose project the run has taken up. */
async function deploying(opts: Options = {}, builds: Deployment[] = [], live = false) {
  const { cwd, on } = readyApp({ live });
  on.state.deployments.push(...builds);
  const fake = await fakeRun({ cwd, on, ...opts });
  await fake.run.use(PROJECT);
  return { ...fake, cwd, on, step: deployStep(fake.run) };
}

const isDeploy = (args: string[]) => args[0] === "deploy";
const deploys = (calls: Call[]) => calls.filter((call) => isDeploy(call.args));

const isAdd = (args: string[]) => args.slice(-5, -2).join(" ") === "worktree add --detach";

/** The copy was in the system's temp folder, and nothing is left of it. */
function expectNoCopy({ cwd, calls }: { cwd: string; calls: Call[] }) {
  const copy = calls.find((call) => isAdd(call.args))?.args.at(-2) ?? "";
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

  // Such a hook is how many repositories get `.env` into each new worktree.
  it("uploads nothing that a hook of the repository's puts in the copy", async () => {
    const t = await deploying();
    writeFiles(t.cwd, { ".git/hooks/post-checkout": `#!/bin/sh\ncp "${t.cwd}/.env" .env\n` });
    chmodSync(join(t.cwd, ".git/hooks/post-checkout"), 0o755);
    await t.step.do();
    expect(t.on.state.uploads).toEqual([git(t.cwd, "ls-files").split("\n")]);
  });

  // The terminal sends Ctrl-C to the tool too, whose end is then a deploy that failed.
  it("outlives Ctrl-C while there is a copy to remove", async () => {
    const listeners = () => ["SIGINT", "SIGHUP"].map((name) => process.listenerCount(name));
    const before = listeners();
    let during: number[] = [];
    const t = await deploying({
      answer: (_, args) => {
        if (!isDeploy(args)) return undefined;
        during = listeners();
        return { stdout: "", code: 1 };
      },
    });
    await expect(t.step.do()).rejects.toThrow("vercel deploy failed");
    expect(during).toEqual(before.map((count) => count + 1));
    expect(listeners()).toEqual(before);
  });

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
