// `launch`'s deploy: production's first, from a clean copy of the commit. Never from the app's folder: Vercel's tool does not read `.gitignore`, and would upload `.env`, a file that holds production's URL, the local database and the mailed sign-in links.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import type { Env, ExecResult, LaunchState, LaunchStep } from "@wwchen/stack";
import { newestDeployment, type Run, Stopped, showSaid } from "./run.ts";

/** The states of a deployment whose build is not over. */
const GOING = ["QUEUED", "INITIALIZING", "BUILDING"];
const ASK_EVERY_MS = 5_000;
/** Vercel ends a build that takes longer. */
const LONGEST_BUILD_MINUTES = 45;
/** How long Vercel may take to list a deployment that its tool says is made. */
const LISTED_WITHIN_MS = 60_000;

/** What Ctrl-C, closing the terminal and a program that ends this one send. */
const SIGNALS = ["SIGINT", "SIGHUP", "SIGTERM"] as const;

/** Git's settings for the copy, so that it holds the commit's files alone, and all of them: Git runs none of the repository's hooks and no monitor of its files, any of which may put `.env` in it, and leaves nothing out when the app's folder holds a part of the commit. */
const COPY_SETTINGS = [
  ["core.hooksPath", devNull],
  ["core.fsmonitor", "false"],
  ["core.sparseCheckout", "false"],
] as const;

/** What points Git at a folder or an index of its own, wherever it runs. */
const ELSEWHERE = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"];

/** The most files a line names. */
const MOST_NAMED = 10;

/** Stops the run, with what the program said on the screen, when `result` is of one that failed. */
function mustWork(run: Run, name: string, result: ExecResult): void {
  if (result.code === 0) return;
  showSaid(run, result);
  throw new Error(`${name} failed (exit ${result.code}): what it said is above.`);
}

/** `env` for what makes the copy: Git reads COPY_SETTINGS after the settings `env` holds, and a look at the files does not write to the index, which would run a hook that Git's configuration names. */
function envForCopy(env: Env): Env {
  const held = Number(env.GIT_CONFIG_COUNT ?? 0);
  const settings = COPY_SETTINGS.flatMap(([key, value], index) => [
    [`GIT_CONFIG_KEY_${held + index}`, key],
    [`GIT_CONFIG_VALUE_${held + index}`, value],
  ]);
  return {
    ...env,
    ...Object.fromEntries(settings),
    GIT_CONFIG_COUNT: String(held + COPY_SETTINGS.length),
    GIT_OPTIONAL_LOCKS: "0",
  };
}

/** `env` for what runs in the copy, Vercel's tool too, which asks Git about the folder before it collects the files. With ELSEWHERE in it, Git would work on the app's own folder there, and throw away what is not committed. */
const envInCopy = (env: Env): Env =>
  Object.fromEntries(Object.entries(envForCopy(env)).filter(([name]) => !ELSEWHERE.includes(name)));

/** Makes `copy` a worktree that holds the commit's files, all of them and no other; throws when it holds anything else. */
async function copyCommit(run: Run, copy: string): Promise<void> {
  const git = async (name: string, args: string[], env: Env) => {
    const result = await run.exec("git", args, { quiet: true, env });
    mustWork(run, name, result);
    return result.stdout;
  };
  const add = ["worktree", "add", "--no-checkout", "--detach", copy, "HEAD"];
  await git("git worktree add", add, envForCopy(run.env));
  const inCopy = envInCopy(run.env);
  await git("git reset", ["-C", copy, "reset", "--hard", "HEAD"], inCopy);

  // This is what keeps `.env` out of the upload, whatever put it there: Git also runs hooks that its configuration names, and filters.
  const status = ["status", "--porcelain", "--ignored", "--untracked-files=all"];
  const listed = await git("git status", ["-C", copy, ...status], inCopy);
  const others = listed.split("\n").filter(Boolean);
  if (others.length === 0) return;
  // Each line is two letters, a space and the file's name.
  const names = others.slice(0, MOST_NAMED).map((line) => line.slice(3));
  const more = others.length > MOST_NAMED ? ` and ${others.length - MOST_NAMED} more` : "";
  throw new Error(
    `the copy of the commit holds what the commit does not, so nothing was uploaded: ${names.join(", ")}${more}. A hook or a filter in your Git configuration may be what puts it there.`,
  );
}

/** Removes the copy, and the folder it is in even when Git cannot be run. */
async function removeCopy(run: Run, temporary: string, copy: string): Promise<void> {
  try {
    // A copy that could not be made may be one that Git knows of, or none.
    await run.exec("git", ["worktree", "remove", "--force", copy], { quiet: true });
  } catch {
    // How the deploy ended is what the run has to say.
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

/** Deploys the commit from a copy in the system's temp folder, which is gone afterwards whatever happens. */
async function deployCommit(run: Run): Promise<void> {
  const temporary = mkdtempSync(join(tmpdir(), "stack-launch-"));
  const copy = join(temporary, "app");
  // With no listener each of these ends this program, and the copy stays. One from the terminal also ends the program that is running, which fails the step; after any other end the run stops here.
  let signalled = false;
  const listen = () => {
    signalled = true;
  };
  const stopWhenSignalled = () => {
    if (signalled) throw new Stopped("Stopped: nothing more was done.");
  };
  for (const signal of SIGNALS) process.on(signal, listen);
  try {
    try {
      await copyCommit(run, copy);
      stopWhenSignalled();
      mkdirSync(join(copy, ".vercel"), { recursive: true });
      const link = join(".vercel", "project.json");
      copyFileSync(join(run.cwd, link), join(copy, link));
      // Not quiet: the build takes minutes, and its progress is on stderr.
      const deploy = ["deploy", "--prod", "--yes", "--cwd", copy];
      const env = envInCopy(run.env);
      mustWork(run, "vercel deploy", await run.exec("vercel", deploy, { env }));
    } finally {
      await removeCopy(run, temporary, copy);
    }
    stopWhenSignalled();
  } finally {
    for (const signal of SIGNALS) process.off(signal, listen);
  }
}

/**
 * Waits until production has run, through its newest build, whichever that is by then; throws when that ends otherwise.
 *
 * `deployed` is for a build this run made, which Vercel may take a while to list: `newest` is what it listed first before that.
 */
async function waitForBuild(run: Run, deployed?: { newest: string | undefined }): Promise<void> {
  const longest = LONGEST_BUILD_MINUTES * 60_000;
  let unlisted = 0;
  for (let waited = 0; ; waited += ASK_EVERY_MS) {
    const newest = await newestDeployment(run);
    const build = deployed && newest?.uid === deployed.newest ? undefined : newest;
    if (build && GOING.includes(build.state)) {
      if (waited >= longest) {
        throw new Error(
          `the production build is still going after ${LONGEST_BUILD_MINUTES} minutes: ${build.inspectorUrl}`,
        );
      }
    } else {
      await run.refresh();
      if (run.live) return;
      // The list of those that are ready is another request, and may be behind.
      if (build && !(deployed && build.state === "READY")) {
        throw new Error(
          `the production build that was going ended in ${build.state}: ${build.inspectorUrl}`,
        );
      }
      if (!deployed) throw new Error("the production build that was going is gone from Vercel.");
      if (unlisted >= LISTED_WITHIN_MS) {
        throw new Error(
          "vercel deploy worked, and Vercel does not list it yet: run this again in a few minutes.",
        );
      }
      unlisted += ASK_EVERY_MS;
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
        const newest = (await newestDeployment(run))?.uid;
        await deployCommit(run);
        await waitForBuild(run, { newest });
      }
      return undefined;
    },
  };
}
