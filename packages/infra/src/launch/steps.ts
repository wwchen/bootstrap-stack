// What `launch` does with its steps: looks at every one, lists what it will do, and after one yes does each in order, looking again after it. The services are the only record of what is done.
import type { LaunchOwner, LaunchState, LaunchStep } from "@wwchen/stack";
import { messageOf, type Run, Stopped, Unanswered } from "./run.ts";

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
  for (const step of steps) {
    try {
      states.push(await step.look());
    } catch (error) {
      if (error instanceof Stopped) throw error;
      if (!(error instanceof Unanswered)) {
        run.log(`${step.name}: ${messageOf(error)}`);
        return undefined;
      }
      needs.add(error.message);
    }
  }
  if (needs.size === 0) return states;
  run.log("This run needs:");
  for (const need of needs) run.log(`  ${need}`);
  return undefined;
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

/** Says after `lead` what only the owner can do and, with `pause`, waits at the terminal; resolves to whether they say it is done. */
async function waitForOwner(run: Run, lead: string, state: LaunchOwner, pause: boolean) {
  run.log(inset(lead, `Only you can: ${state.what}${state.where ? `\n${state.where}` : ""}`));
  if (!pause) return false;
  const margin = " ".repeat(lead.length);
  const answer = await run.ask(`${margin}Press Enter when it's done, or s to skip. `);
  return answer !== undefined && !/^s(kip)?$/i.test(answer.trim());
}

/** Runs the steps, adding what is left to `left`; resolves to whether it got to the end. */
async function lookListDo(run: Run, steps: LaunchStep[], left: string[]): Promise<boolean> {
  const states = await lookAtAll(run, steps);
  if (!states) return false;
  const liveBefore = run.live;
  const lines: string[] = [];
  const found = steps.map((step, index) => {
    const state = states[index] as LaunchState;
    const listed = state.is === "todo" && allowed(run, state);
    return { step, state, number: listed ? lines.push(state.line) : undefined };
  });

  // One yes a run. With nothing on the list it is asked for only when what the owner did by hand leaves something to make.
  let agreed = false;
  const agree = async (what: string[]) => {
    agreed ||= await goAhead(run, what);
    return agreed;
  };
  if (lines.length > 0 && !(await agree(lines))) return false;

  // Whether a step, or the owner, has changed something since every step was looked at.
  let changed = false;
  for (const { step, state: first, number } of found) {
    const label = String(number ?? "").padStart(String(lines.length).length);
    const lead = (mark: "✓" | "!" | "✗") => `  ${mark} ${label}  `;
    let state = first;
    // Whether the run has done this step, or waited for its owner.
    let begun = false;
    try {
      if (changed) state = await step.look();
      while (state.is !== "done") {
        if (state.is === "owner") {
          // What an app was already live without is not worth waiting for.
          const pause = state.pause === true && (begun || !liveBefore);
          if (!(await waitForOwner(run, lead("!"), state, pause))) {
            left.push(state.what);
            break;
          }
          begun = changed = true;
          state = await step.look();
          continue;
        }
        if (!allowed(run, state)) {
          left.push(state.byHand);
          break;
        }
        if (!(await agree([state.line]))) return false;
        begun = changed = true;
        state = (await step.do()) ?? (await step.look());
        if (state.is === "todo") {
          const unchanged = `${step.name}: it ran, and "${state.line}" is still to do.`;
          run.log(inset(lead("✗"), unchanged));
          return false;
        }
      }
    } catch (error) {
      if (error instanceof Stopped) throw error;
      const needs = error instanceof Unanswered ? "this run needs " : "";
      run.log(inset(lead("✗"), `${step.name}: ${needs}${messageOf(error)}`));
      run.log("Run this again to carry on from here.");
      return false;
    }
    if (state.is === "done" && (number || begun)) {
      run.log(inset(lead("✓"), state.detail ?? step.name));
    }
  }
  if (!changed && left.length === 0) run.log("Everything is in place.");
  return true;
}

/**
 * Looks at every step, lists those to do, and after one yes does each in order. `stopped` when it did not get to the end, for a reason it has printed; `left` is what is still to do, in the steps' order.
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
