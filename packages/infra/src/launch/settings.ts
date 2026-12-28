// `launch`'s settings step: every package's variables, and the app's own, on Vercel. Each value goes to Vercel's tool on stdin, and a variable that is there is left as it is, whatever it holds.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type LaunchQuestion,
  type LaunchState,
  type LaunchStep,
  type LaunchVariable,
  VERCEL_TARGET,
  type VercelTarget,
} from "@wwchen/stack";
import type { Run } from "./run.ts";

const { production, preview, development } = VERCEL_TARGET;

/** Each environment as its owner reads it. */
const TITLES: Record<VercelTarget, string> = {
  [production]: "Production",
  [preview]: "Preview",
  [development]: "Development",
};

/** Where an app's own variable is looked for. It is set for Production alone: a preview does not get production's keys. */
const OWN_ENVIRONMENTS = [production, preview];

type Setting = { variable: LaunchVariable; environment: VercelTarget };

/** The prefixes Vercel's CLI takes for a value a browser is given, which it will not store as a secret. */
const PUBLIC_PREFIXES = [
  "NEXT_PUBLIC_",
  "VUE_APP_",
  "REACT_APP_",
  "GATSBY_",
  "GRIDSOME_",
  "NUXT_PUBLIC_",
  "STORYBOOK_",
  "VITE_",
  "PUBLIC_",
  "EXPO_PUBLIC_",
  "NG_APP_",
  "REDWOOD_ENV_",
];

const settingsOf = (variables: LaunchVariable[]): Setting[] =>
  variables.flatMap((variable) =>
    variable.environments.map((environment) => ({ variable, environment })),
  );

const missing = ({ variable, environment }: Setting) =>
  `${TITLES[environment]} has no ${variable.name}`;

/** The names on the uncommented `NAME=` lines of an app's `.env.example` that are outside the stack's blocks. */
export function ownVariables(envExample: string): string[] {
  const names = new Set<string>();
  let inBlock = false;
  for (const line of envExample.split("\n")) {
    const marker = line.trim().match(/^# (BEGIN|END):\S+$/)?.[1];
    if (marker) inBlock = marker === "BEGIN";
    const name = inBlock ? undefined : line.match(/^\s*([A-Za-z_]\w*)\s*=/)?.[1];
    if (name) names.add(name);
  }
  return [...names];
}

function readEnvExample(cwd: string): string {
  try {
    return readFileSync(join(cwd, ".env.example"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

/** What the list says, by which of Production and Preview are written. */
function lineOf(settings: Setting[]): string {
  const [first, second] = [production, preview]
    .filter((target) => settings.some(({ environment }) => environment === target))
    .map((target) => `${TITLES[target]}'s`);
  if (second) return `set ${first} and ${second} settings on Vercel, with different secrets`;
  return `set ${first ?? "this app's"} settings on Vercel`;
}

/** Adds a variable that an environment lacks. Without `--force` the tool refuses one that is there. It writes several lines when all is well, so what it says is shown only when it refuses; some of that can be on stdout. */
async function add(run: Run, { variable, environment }: Setting, value: string): Promise<void> {
  const stored = variable.readable ? "--no-sensitive" : "--sensitive";
  const args = ["env", "add", variable.name, "--environment", environment, stored, "--yes"];
  const { stdout, stderr, code } = await run.exec("vercel", args, { input: value, quiet: true });
  if (code !== 0) {
    const said = [stderr, stdout].map((text) => text?.trim()).filter(Boolean);
    if (said.length > 0) run.error(said.join("\n"));
    throw new Error(
      `vercel env add ${variable.name} for ${TITLES[environment]} failed (exit ${code}): what it said is above.`,
    );
  }
}

export function settingsStep(run: Run, variables: LaunchVariable[]): LaunchStep {
  // The optional settings whose function had no value, which are not missing.
  const without = new Set<string>();
  const listed = new Set(variables.map(({ name }) => name));
  const ownNames = () => ownVariables(readEnvExample(run.cwd)).filter((name) => !listed.has(name));

  const question = (name: string): LaunchQuestion => ({
    question: `${name} for Production, this app's own (Enter leaves it out):`,
    secret: name,
    optional: true,
  });
  const own = (name: string): LaunchVariable => ({
    name,
    environments: [production],
    optional: true,
    ...(PUBLIC_PREFIXES.some((prefix) => name.startsWith(prefix)) && { readable: true }),
    value: async () => (await run.answer(question(name))) || undefined,
  });

  /** Notes where one of the app's own is not; `given` is one this run is about to set for Production. */
  function noteOwn(name: string, given: boolean): void {
    for (const environment of OWN_ENVIRONMENTS) {
      if (run.has(name, environment) || (given && environment === production)) continue;
      const needs = environment === production ? "the app" : "a preview";
      run.note(
        `${TITLES[environment]} has no ${name}: this app's own variable. Set it in Vercel if ${needs} needs it.`,
      );
    }
  }

  /** What a live app is told of the settings it lacks. */
  const byHand = (settings: Setting[]) =>
    [...settings.map(missing), "docs/runbook.md, §3 has how to set them."].join("\n");

  return {
    name: "settings",
    when: "before-settings",

    async look(): Promise<LaunchState> {
      const names = ownNames();
      // Whether an optional one has a value is known only to its function, which `do` calls. A live app is not missing it.
      const toSet = settingsOf(variables).filter(
        ({ variable, environment }) =>
          !run.has(variable.name, environment) &&
          (!variable.optional || (!run.live && !without.has(`${variable.name} ${environment}`))),
      );
      for (const name of names) {
        // Asked here, so that the list and the one yes come after every question.
        const given =
          !run.live && !run.has(name, production) && (await run.answer(question(name))) !== "";
        if (given) toSet.push({ variable: own(name), environment: production });
        noteOwn(name, given);
      }
      if (toSet.length === 0) {
        const known = [
          ...settingsOf(variables),
          ...settingsOf(names.map((name) => ({ ...own(name), environments: OWN_ENVIRONMENTS }))),
        ];
        const there = known.filter((s) => run.has(s.variable.name, s.environment));
        return { is: "done", detail: `${there.length} settings` };
      }
      return { is: "todo", line: lineOf(toSet), byHand: byHand(toSet) };
    },

    async do() {
      // The questions, the yes and any wait for the owner have passed since the look.
      await run.refresh();
      if (run.live) {
        for (const name of ownNames()) noteOwn(name, false);
        const lacked = settingsOf(variables).filter(
          ({ variable, environment }) => !variable.optional && !run.has(variable.name, environment),
        );
        return lacked.length > 0 ? { is: "owner", what: byHand(lacked) } : undefined;
      }
      const nobodyHas: string[] = [];
      for (const setting of settingsOf([...variables, ...ownNames().map(own)])) {
        const { variable, environment } = setting;
        if (run.has(variable.name, environment)) continue;
        const value =
          variable.value === "made"
            ? randomBytes(32).toString("base64")
            : await variable.value(environment);
        if (value) await add(run, setting, value);
        else if (variable.optional) without.add(`${variable.name} ${environment}`);
        else nobodyHas.push(missing(setting));
      }
      await run.refresh();
      return nobodyHas.length > 0 ? { is: "owner", what: nobodyHas.join("\n") } : undefined;
    },
  };
}
