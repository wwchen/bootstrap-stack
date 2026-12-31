import { type ParseArgsConfig, parseArgs } from "node:util";

/** Every option that answers a question, with what its value is. A secret has none, because arguments are visible to other programs. */
const ANSWERS = {
  repo: "name",
  team: "team",
  project: "name",
  "neon-org": "organization",
  "neon-project": "project",
  region: "region",
  "mail-from": "address",
  admin: "email",
};

const USAGE = [
  "usage: stack launch [--yes]",
  ...Object.entries(ANSWERS).map(([name, value]) => `[--${name} <${value}>]`),
].join(" ");

/** The answers given up front, by option, and whether the list has its yes already. */
export type LaunchOptions = { answers: Record<string, string>; yes: boolean };

const OPTIONS: ParseArgsConfig["options"] = { yes: { type: "boolean" } };
for (const name of Object.keys(ANSWERS)) OPTIONS[name] = { type: "string" };

/** Throws the usage on an option `launch` does not have, one with no value, or a word that is no option; it repeats nothing that was typed. */
export function parseOptions(args: string[]): LaunchOptions {
  let values: ReturnType<typeof parseArgs>["values"];
  try {
    ({ values } = parseArgs({ args, options: OPTIONS }));
  } catch {
    throw new Error(USAGE);
  }
  const { yes = false, ...given } = values;
  const answers = Object.fromEntries(
    Object.entries(given).map(([name, value]) => [name, String(value).trim()]),
  );
  if (Object.values(answers).includes("")) throw new Error(USAGE);
  return { answers, yes: yes === true };
}
