// `launch`'s deploy: production's first, from a clean copy of the commit. Never from the app's folder: Vercel's tool does not read `.gitignore`, and would upload `.env`, a file that holds production's URL, the local database and the mailed sign-in links.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import type { ExecResult, LaunchState, LaunchStep } from "@wwchen/stack";
import { newestDeployment, type Run, showSaid } from "./run.ts";

/** The states of a deployment whose build is not over. */
const GOING = ["QUEUED", "INITIALIZING", "BUILDING"];
const ASK_EVERY_MS = 5_000;
/** Vercel ends a build that takes longer. */
const LONGEST_BUILD_MINUTES = 45;

/** What Ctrl-C, and closing the terminal, send to this program and to the one it is running. */
const FROM_TERMINAL = ["SIGINT", "SIGHUP"] as const;

/** Stops the run, with what the program said on the screen, when `result` is of one that failed. */
function mustWork(run: Run, name: string, result: ExecResult): void {
  if (result.code === 0) return;
  showSaid(run, result);
  throw new Error(`${name} failed (exit ${result.code}): what it said is above.`);
}

/** Deploys the commit from a copy in the system's temp folder, which is gone afterwards whatever happens. */
async function deployCommit(run: Run): Promise<void> {
  const temporary = mkdtempSync(join(tmpdir(), "stack-launch-"));
  const copy = join(temporary, "app");
  // With no listener either signal ends this program, and the copy stays. The program it is running gets the signal too and ends, so the step fails and the run stops.
  const listen = () => {};
  for (const signal of FROM_TERMINAL) process.on(signal, listen);
  try {
    // Without the repository's hooks: one that readies a new worktree may put `.env` in it.
    const noHooks = ["-c", `core.hooksPath=${devNull}`];
    const add = [...noHooks, "worktree", "add", "--detach", copy, "HEAD"];
    mustWork(run, "git worktree add", await run.exec("git", add, { quiet: true }));
    mkdirSync(join(copy, ".vercel"), { recursive: true });
    const link = join(".vercel", "project.json");
    copyFileSync(join(run.cwd, link), join(copy, link));
    // Not quiet: the build takes minutes, and its progress is on stderr.
    const deploy = ["deploy", "--prod", "--yes", "--cwd", copy];
    mustWork(run, "vercel deploy", await run.exec("vercel", deploy));
  } finally {
    // An `add` that failed may have left a copy that Git knows of, or none.
    await run.exec("git", ["worktree", "remove", "--force", copy], { quiet: true });
    rmSync(temporary, { recursive: true, force: true });
    for (const signal of FROM_TERMINAL) process.off(signal, listen);
  }
}

/** Waits until production has run, through its newest build, whichever that is by then; throws when that ends otherwise. */
async function waitForBuild(run: Run): Promise<void> {
  const longest = LONGEST_BUILD_MINUTES * 60_000;
  for (let waited = 0; ; waited += ASK_EVERY_MS) {
    const build = await newestDeployment(run);
    if (!build || !GOING.includes(build.state)) {
      await run.refresh();
      if (run.live) return;
      throw new Error(
        build
          ? `the production build that was going ended in ${build.state}: ${build.inspectorUrl}`
          : "the production build that was going is gone from Vercel.",
      );
    }
    if (waited >= longest) {
      throw new Error(
        `the production build is still going after ${LONGEST_BUILD_MINUTES} minutes: ${build.inspectorUrl}`,
      );
    }
    await run.wait(ASK_EVERY_MS);
  }
}

export function deployStep(run: Run): LaunchStep {
  // Whether a build that this run did not start was going at a look. The list then says that the run waits for it, so one that fails before the wait is no reason to start another.
  let waits = false;
  const lookForBuild = async () => {
    waits ||= (await newestDeployment(run, GOING)) !== undefined;
    return waits;
  };

  return {
    name: "deploy",
    when: "after-deploy",

    async look(): Promise<LaunchState> {
      if (run.live) return { is: "done", detail: await run.address() };
      const going = await lookForBuild();
      return {
        is: "todo",
        line: going
          ? "wait for the production build that is already going"
          : "deploy to production",
        byHand: "Production has never run: docs/runbook.md, §3.",
      };
    },

    async do() {
      // The yes, and the steps before this one, have passed since the look.
      await run.refresh();
      if (run.live) return undefined;
      if (await lookForBuild()) {
        await waitForBuild(run);
      } else {
        await deployCommit(run);
        await run.refresh();
      }
      return undefined;
    },
  };
}
