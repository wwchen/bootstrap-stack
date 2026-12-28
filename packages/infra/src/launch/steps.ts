// What `launch` does with its steps: looks at every one, lists what it will do, and after one yes does each in order, looking at it again before and after. The services are the only record of what is done.
import type { LaunchOwner, LaunchState, LaunchStep } from "@wwchen/stack";
import { messageOf, type Run, Stopped, Unanswered, Undecided } from "./run.ts";

/** The project, the parts' `before-settings` steps with those that ask first, the settings, the deploy, the parts' `after-deploy` steps, the repository. */
export function orderSteps(
  parts: LaunchStep[],
  own: Partial<Record<"project" | "settings" | "deploy" | "repository", LaunchStep>>,
): LaunchStep[] {
  const before = parts.filter((step) => step.when === "before-settings");
  return [
    own.project,
    ...before.filter((step) => step.asks),
    ...before.filter((step) => !step.asks),
    own.settings,
    own.deploy,
    ...parts.filter((step) => step.when === "after-deploy"),
    own.repository,
  ].filter((step) => step !== undefined);
}

/** `text` after `lead`, its further lines under its first. */
export const inset = (lead: string, text: string) =>
  lead + text.replaceAll("\n", `\n${" ".repeat(lead.length)}`);

type Todo = Extract<LaunchState, { is: "todo" }>;

/** Once production has run, only what says so may still be done. */
const allowed = (run: Run, state: Todo) => !run.live || state.live === true;

/** Looks at every step in order; undefined, once it has said why, when the run cannot go on. */
async function lookAtAll(run: Run, steps: LaunchStep[]): Promise<LaunchState[] | undefined> {
  const states: LaunchState[] = [];
  const needs = new Set<string>();
  let failure: string | undefined;
  for (const step of steps) {
    try {
      states.push(await step.look());
    } catch (error) {
      if (error instanceof Stopped) throw error;
      if (!(error instanceof Unanswered)) {
        failure = `${step.name}: ${messageOf(error)}`;
        break;
      }
      needs.add(error.message);
      if (error instanceof Undecided) break;
    }
  }
  // The needs come first: a step passed over for want of an answer may be why a later look failed.
  if (needs.size > 0) run.log("This run needs:");
  for (const need of needs) run.log(`  ${need}`);
  if (failure !== undefined) run.log(failure);
  return needs.size === 0 && failure === undefined ? states : undefined;
}

/** Lists what will be done, and what of it came from the environment, and resolves to whether the owner said yes. */
async function goAhead(run: Run, lines: string[]): Promise<boolean> {
  run.log("");
  run.log("I will");
  for (const [index, line] of lines.entries()) run.log(`  ${index + 1}. ${line}`);
  if (run.taken.length > 0) run.log(`Taken from your environment: ${run.taken.join(", ")}`);
  const answer = run.options.yes ? "yes" : await run.ask("\nGo ahead? [y/N] ");
  if (answer !== undefined && /^(y|yes)$/i.test(answer.trim())) {
    run.log("");
    return true;
  }
  run.log(
    answer === undefined
      ? "Nothing was made. Run it again with --yes to go ahead."
      : "Nothing was made.",
  );
  return false;
}

/** Says after `lead` what only the owner can do and, with `pause`, waits at the terminal; resolves to whether they say it is done, undefined when nobody was waited for. */
async function waitForOwner(run: Run, lead: string, state: LaunchOwner, pause: boolean) {
  run.log(inset(lead, `Only you can: ${state.what}${state.where ? `\n${state.where}` : ""}`));
  if (!pause) return undefined;
  const margin = " ".repeat(lead.length);
  const answer = await run.ask(`${margin}Press Enter when it's done, or s to skip. `);
  return answer === undefined ? undefined : !/^s(kip)?$/i.test(answer.trim());
}

/** Runs the steps, adding what is left to `left`; resolves to whether it got to the end. */
async function lookListDo(run: Run, steps: LaunchStep[], left: string[]): Promise<boolean> {
  const states = await lookAtAll(run, steps);
  if (!states) return false;
  // Whether the app is live by another hand than this run's.
  let foundLive = run.live;
  const lines: string[] = [];
  const found = steps.map((step, index) => {
    const state = states[index] as LaunchState;
    const listed = state.is === "todo" && allowed(run, state);
    return { step, state, number: listed ? lines.push(state.line) : undefined };
  });

  /** Names once what this run leaves missing. */
  const leave = (state: LaunchState) => {
    if (state.is === "done") return;
    const text = state.is === "owner" ? state.what : state.byHand;
    if (!left.includes(text)) left.push(text);
  };
  /** Stops ahead of the step at `next`, and leaves what the looks found missing from there on. What was on the list is not named: running again does it. */
  const stopAt = (next: number) => {
    for (const { state, number } of found.slice(next)) if (!number) leave(state);
    return false;
  };

  /** Where a step's lines begin: a mark, and its number on the list. */
  const leadOf = (mark: "✓" | "!" | "✗" | "+", number: number | "" = "") =>
    `  ${mark} ${String(number).padStart(String(lines.length).length)}  `;

  // Whether something may have changed since every step was looked at: by a step, by the owner, or while the run waited for them.
  let changed = false;
  /** Looks at a step again, after a fresh read of Vercel when the run has waited for its owner, as a look that asks them something does too. */
  const lookAgain = async (step: LaunchStep): Promise<LaunchState> => {
    const liveBefore = run.live;
    const sayLive = () => {
      if (foundLive || liveBefore || !run.live) return;
      foundLive = true;
      // It does not say that nothing changes: a step a live app may still do can push, which starts a build at Vercel, or write to production's database.
      const kept = "its settings are left as they are, and this run deploys nothing itself";
      run.log(`${leadOf("!")}This app went live while this run waited: ${kept}.`);
    };
    if (run.waited) {
      run.waited = false;
      await run.refresh();
      sayLive();
    }
    const state = await step.look();
    sayLive();
    return run.waited ? lookAgain(step) : state;
  };

  // One yes a run. With nothing on the list it is asked for only when what the owner did by hand leaves something to make.
  let agreed = false;
  if (lines.length > 0) {
    agreed = await goAhead(run, lines);
    if (!agreed) return stopAt(0);
    changed = true;
  }

  for (const [index, { step, state: first, number }] of found.entries()) {
    const lead = (mark: Parameters<typeof leadOf>[0]) => leadOf(mark, number);
    let state = first;
    // Whether the run has done this step, or waited for its owner.
    let begun = false;
    // The line last shown for this step, on the list or since.
    let shown = number ? lines[number - 1] : undefined;
    try {
      if (changed) state = await lookAgain(step);
      while (state.is !== "done") {
        if (state.is === "owner") {
          // What an app was already live without is not worth waiting for.
          const pause = state.pause === true && (begun || !foundLive);
          const isDone = await waitForOwner(run, lead("!"), state, pause);
          if (isDone !== undefined) changed = true;
          if (!isDone) {
            leave(state);
            break;
          }
          begun = true;
          state = await lookAgain(step);
          continue;
        }
        if (!allowed(run, state)) {
          leave(state);
          break;
        }
        if (!agreed) {
          agreed = await goAhead(run, [state.line]);
          if (!agreed) return stopAt(index + 1);
          shown = state.line;
          state = await lookAgain(step);
          continue;
        }
        if (state.line !== shown) {
          run.log(inset(lead("+"), `I will ${number ? "now" : "also"} ${state.line}`));
        }
        shown = state.line;
        begun = changed = true;
        state = (await step.do()) ?? (await lookAgain(step));
        if (state.is === "todo") {
          const unchanged = `${step.name}: it ran, and "${state.line}" is still to do.`;
          run.log(inset(lead("✗"), unchanged));
          return stopAt(index + 1);
        }
      }
    } catch (error) {
      if (error instanceof Stopped) throw error;
      const needs = error instanceof Unanswered ? "this run needs " : "";
      run.log(inset(lead("✗"), `${step.name}: ${needs}${messageOf(error)}`));
      run.log("Run this again to carry on from here.");
      return stopAt(index + 1);
    }
    if (state.is === "done" && (number || begun)) {
      run.log(inset(lead("✓"), state.detail ?? step.name));
    }
  }
  // What the run did is set apart from what it ends by saying.
  if (changed) run.log("");
  else if (left.length === 0) run.log("Everything is in place.");
  return true;
}

/**
 * Looks at every step, lists those to do, and after one yes does each in order. `stopped` when it did not get to the end, for a reason it has printed; `left` is what the run leaves missing, in the steps' order; of a run that stopped, without the listed steps it did not get to.
 */
export async function runSteps(
  run: Run,
  steps: LaunchStep[],
): Promise<{ stopped: boolean; left: string[] }> {
  const left: string[] = [];
  try {
    return { stopped: !(await lookListDo(run, steps, left)), left };
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    run.log(error.message);
    return { stopped: true, left };
  }
}
