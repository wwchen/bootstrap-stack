// Sign-in's part in `stack launch`: its secrets on Vercel, Google's keys in an app that offers Google, and production's first admin. The package's `./stack` entry loads it only when `launch` runs.
//
// The first admin is the one thing `launch` writes to production's database. Its URLs come from Neon and are in the environment of the one child process that needs them: no argument, line, note, error or file holds one.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Env,
  type LaunchOwner,
  type LaunchPart,
  type LaunchRun,
  type LaunchState,
  type LaunchStep,
  type LaunchVariable,
  type VariableOf,
  VERCEL_TARGET,
} from "@wwchen/stack";
import { linkedNeonProject, productionEnv } from "@wwchen/stack-db/branches";
import type { dbEnv } from "@wwchen/stack-db/env";
import { connectionHostOf, endpointOf, productionHostOf } from "@wwchen/stack-db/target";
import { HAS_ADMIN, madeFirstAdmin } from "./commands/users.ts";
import type { AuthConfig } from "./config.ts";
import { normaliseEmail, validEmail } from "./email.ts";
import type { authEnv } from "./env.ts";

const { production, preview } = VERCEL_TARGET;

type AuthVariable = VariableOf<typeof authEnv>;
type DatabaseVariable = VariableOf<typeof dbEnv>;

const CLIENT_ID = "GOOGLE_CLIENT_ID" satisfies AuthVariable;
const CLIENT_SECRET = "GOOGLE_CLIENT_SECRET" satisfies AuthVariable;
/** Both or neither: with one of them the site does not start, though it builds. */
const GOOGLE_KEYS = [CLIENT_ID, CLIENT_SECRET] as const;
type GoogleKey = (typeof GOOGLE_KEYS)[number];
/** Each as Google's page names it. */
const TITLES: Record<GoogleKey, string> = {
  [CLIENT_ID]: "client ID",
  [CLIENT_SECRET]: "client secret",
};
/** Where the keys are made. */
const GOOGLE_CLIENTS = "https://console.cloud.google.com/auth/clients";

const PRODUCTION_HOST = "PRODUCTION_DATABASE_HOST" satisfies DatabaseVariable;
const DATABASE_URLS = [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
] as const satisfies readonly DatabaseVariable[];
/** Lets a command on purpose past the app's guard against production's database. */
const OPT_IN = "ALLOW_REMOTE_DATABASE" satisfies DatabaseVariable;

const FIRST_ADMIN = ["exec", "stack", "user:first-admin"];
const RUNBOOK = 'docs/runbook.md, "First admin (production)"';

/** Whether the app offers Google: `src/lib/auth.ts` names its keys. */
function offersGoogle(cwd: string): boolean {
  try {
    return readFileSync(join(cwd, "src", "lib", "auth.ts"), "utf8").includes(CLIENT_ID);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Google's keys: the step that takes them from their owner, and the variables they are the values of. */
function googleKeys(run: LaunchRun): { step: LaunchStep; variables: LaunchVariable[] } {
  // What was given, which the settings step writes.
  const held = new Map<GoogleKey, string>();
  // Whether a question showed the address Google needs.
  let shown = false;
  let skipped = false;

  const lackedKeys = () => GOOGLE_KEYS.filter((name) => !run.has(name, production));

  const redirectAddress = async () =>
    `${(await run.address()) ?? "https://<production's domain>"}${run.app.basePath}/api/auth/callback/google`;

  const withoutGoogle = async () =>
    `Google sign-in is off in production. To turn it on, make a client for a web application at ${GOOGLE_CLIENTS} with the redirect address ${await redirectAddress()}, set ${GOOGLE_KEYS.join(" and ")} for Production in Vercel, and deploy again.`;

  /** What to do when Production has one of the two and `lacked` is the other. */
  const giveTheOther = ([lacked]: GoogleKey[]) =>
    `give Production its ${lacked} in Vercel, or remove its ${lacked === CLIENT_ID ? CLIENT_SECRET : CLIENT_ID} there: a site with one of the two does not start.`;

  /** A key's value; undefined, for both alike, when Production is to have neither. */
  async function keyFor(name: GoogleKey): Promise<string | undefined> {
    const lacked = lackedKeys();
    if (!lacked.every((key) => held.has(key))) {
      // Its owner may have set one in Vercel since the step.
      if (lacked.length < GOOGLE_KEYS.length) throw new Error(giveTheOther(lacked));
      return undefined;
    }
    if (!shown) {
      run.note(
        `Google's keys came from your environment: their client at Google needs the redirect address ${await redirectAddress()}.`,
      );
    }
    return held.get(name);
  }

  const step: LaunchStep = {
    name: "Google's keys",
    when: "before-settings",
    asks: true,

    async look(): Promise<LaunchState> {
      const lacked = lackedKeys();
      if (lacked.length === 0) return { is: "done" };
      const hasOther = lacked.length < GOOGLE_KEYS.length;
      if (run.live) {
        if (hasOther) return { is: "owner", what: giveTheOther(lacked) };
        run.note(await withoutGoogle());
        return { is: "done" };
      }
      // Read here, so that the list names what the environment gave.
      for (const name of lacked) {
        const given = run.given(name);
        if (given) held.set(name, given);
      }
      const [first, second] = lacked.filter((name) => !held.has(name));
      if (!first) return { is: "done" };
      if (skipped) return { is: "done", detail: "Google's keys: skipped" };
      return {
        is: "todo",
        line: `ask you for Google's ${second ? "keys" : TITLES[first]}, which ${hasOther ? "Production lacks" : "you can skip"}`,
        byHand: hasOther
          ? giveTheOther(lacked)
          : `Production has no ${GOOGLE_KEYS.join(" and no ")}.`,
      };
    },

    async do() {
      const lacked = lackedKeys();
      const hasOther = lacked.length < GOOGLE_KEYS.length;
      const blank = hasOther ? "Enter stops here" : "Enter goes on without Google";
      let lead = `Google's keys are made at ${GOOGLE_CLIENTS}, in a client for a web application with this redirect address:\n    ${await redirectAddress()}\n  `;
      for (const name of lacked) {
        if (held.has(name)) continue;
        const question = `${lead}Its ${TITLES[name]}, not shown as you type (${blank}):`;
        const value = await run.answer({ question, secret: name, optional: true });
        if (!value) {
          if (hasOther) throw new Error(giveTheOther(lacked));
          skipped = true;
          run.note(await withoutGoogle());
          return undefined;
        }
        held.set(name, value);
        shown = true;
        lead = "";
      }
      return undefined;
    },
  };

  const variables = GOOGLE_KEYS.map((name) => ({
    name,
    environments: [production],
    optional: true as const,
    value: () => keyFor(name),
  }));
  return { step, variables };
}

/** The address in its one form; undefined when it is none, or one `user:first-admin` takes for a flag. */
function addressOf(text: string): string | undefined {
  const address = validEmail(text);
  return address && !address.startsWith("-") ? address : undefined;
}

/** GitHub's private address, which Git often has and which gets no mail: its owner could not sign in by link. */
const NO_MAIL = "@users.noreply.github.com";

/** `env` without the settings that Postgres's driver takes beside a URL (`PGPORT`, `PGOPTIONS`). */
const withoutPostgres = (env: Env): Env =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith("PG")));

/** The last line a child printed: the app's own modules may print before it. */
const lastLine = (stdout: string) => stdout.trimEnd().split("\n").at(-1)?.trim();

/** What is left to its owner when this run did not learn whether production has an admin. */
const unchecked = (why: string): LaunchOwner => ({
  is: "owner",
  what: `make sure production has an admin: ${RUNBOOK}. It was not checked here: ${why}.`,
});

/** Production's first admin, made by a child process once the first build has made the tables. */
function firstAdmin(run: LaunchRun): LaunchStep {
  let address: string | undefined;
  // The address this run made an admin.
  let made: string | undefined;

  const isGiven = () => run.option("admin") !== undefined;

  /** Git's own address, when it can be suggested. */
  async function addressInGit(): Promise<string | undefined> {
    const { stdout, code } = await run.exec("git", ["config", "user.email"], { quiet: true });
    const found = code === 0 ? addressOf(stdout) : undefined;
    return found?.endsWith(NO_MAIL) ? undefined : found;
  }

  async function askForAddress(): Promise<string> {
    const answer = await run.answer({
      question: "First admin's email?",
      option: "admin",
      suggested: isGiven() ? undefined : await addressInGit(),
      problem: (typed) =>
        addressOf(typed) ? undefined : "write an email address, as in you@example.com",
    });
    return normaliseEmail(answer);
  }

  /** What Neon gives for production, and the hosts in it. */
  async function readProduction(): Promise<{ env: Env; hosts: string[] }> {
    const unreadable = () => new Error("Neon's tool gave an answer that cannot be read.");
    let env: Env;
    try {
      env = await productionEnv(run);
    } catch (error) {
      // A parser's own error quotes what it was given, which can be a URL.
      if (error instanceof SyntaxError || error instanceof TypeError) throw unreadable();
      throw error;
    }
    const hosts = [
      productionHostOf(env[PRODUCTION_HOST]),
      ...DATABASE_URLS.map((name) => connectionHostOf(env[name] ?? "")),
    ].map((host) => {
      if (!host) throw unreadable();
      return host;
    });
    return { env, hosts };
  }

  /** The environment of a child that reaches production's database, or why there is no child: the database of a Neon project that may not be Production's gets none. An app whose host Vercel does not show gets a note, because its owner has nothing to do. */
  async function reachProduction(): Promise<
    { env: Env } | { owner: LaunchOwner; unlinked?: true } | { hidden: true }
  > {
    const value = await run.read(PRODUCTION_HOST, production);
    if (value === undefined && run.has(PRODUCTION_HOST, production)) {
      run.note(
        `Not checked: whether production has an admin. Vercel does not show Production's ${PRODUCTION_HOST}. ${RUNBOOK} has how to make one.`,
      );
      return { hidden: true };
    }
    const stored = productionHostOf(value);
    if (!stored) {
      return { owner: unchecked(`Vercel shows no host in Production's ${PRODUCTION_HOST}`) };
    }
    if (!linkedNeonProject(run.cwd)) {
      return { owner: unchecked("this folder names no Neon project"), unlinked: true };
    }
    const { env, hosts } = await readProduction();
    const other = hosts.find((host) => endpointOf(host) !== endpointOf(stored));
    if (other) {
      const found = `Production's ${PRODUCTION_HOST} is ${stored}, and this folder's Neon project is at ${other}`;
      return { owner: unchecked(found) };
    }
    return { env: { ...withoutPostgres(run.env), ...env, [OPT_IN]: "1" } };
  }

  /** Whether production has an admin, or what is left to its owner when its database could not be asked. */
  async function hasAdmin(env: Env): Promise<boolean | LaunchOwner> {
    const args = [...FIRST_ADMIN, "--check"];
    const command = `pnpm ${args.join(" ")}`;
    const { stdout, code } = await run.exec("pnpm", args, { env });
    if (code !== 0) {
      return unchecked(`${command} failed (exit ${code}), and what it said is above`);
    }
    const answer = lastLine(stdout);
    if (answer === "yes" || answer === "no") return answer === "yes";
    return unchecked(`${command} answered neither yes nor no`);
  }

  return {
    name: "first admin",
    when: "after-deploy",

    async look(): Promise<LaunchState> {
      if (run.live) {
        const reached = await reachProduction();
        if ("hidden" in reached) return { is: "done", detail: "first admin: not checked" };
        // The database's step links the folder, ahead of this one's `do`.
        if ("owner" in reached && reached.unlinked) {
          if (isGiven()) address ??= await askForAddress();
          return {
            is: "todo",
            line: address
              ? `make ${address} the first admin, if production has none`
              : "check that production has an admin",
            byHand: `Not known: whether production has an admin. ${RUNBOOK} has how to make one.`,
            live: true,
          };
        }
        if ("owner" in reached) return reached.owner;
        const found = await hasAdmin(reached.env);
        if (typeof found !== "boolean") return found;
        if (found) {
          const wanted = address ?? run.option("admin");
          if (wanted && !made) {
            run.note(`Production has an admin already, so nothing was changed for ${wanted}.`);
          }
          return { is: "done", detail: made };
        }
      }
      address ??= await askForAddress();
      return {
        is: "todo",
        line: `make ${address} the first admin`,
        byHand: `Production has no admin: ${RUNBOOK}.`,
        live: true,
      };
    },

    async do() {
      // The host is compared again right before the one write to production's database.
      const reached = await reachProduction();
      if ("hidden" in reached) return undefined;
      if ("owner" in reached) return reached.owner;
      const { env } = reached;
      if (!address) {
        const found = await hasAdmin(env);
        if (typeof found !== "boolean") return found;
        if (found) return undefined;
        address = await askForAddress();
      }
      const args = [...FIRST_ADMIN, address];
      const command = `pnpm ${args.join(" ")}`;
      const { stdout, code } = await run.exec("pnpm", args, { env });
      if (code !== 0) throw new Error(`${command} failed (exit ${code}): what it said is above.`);
      const answer = lastLine(stdout);
      if (answer === madeFirstAdmin(address)) made = address;
      // Someone else may have become one first.
      else if (answer !== HAS_ADMIN) {
        throw new Error(`${command} gave an answer that was not understood.`);
      }
      return undefined;
    },
  };
}

export async function signInLaunch(run: LaunchRun, config: AuthConfig): Promise<LaunchPart> {
  const google = offersGoogle(run.cwd) ? googleKeys(run) : undefined;
  const variables: LaunchVariable[] = [
    {
      name: "BETTER_AUTH_SECRET" satisfies AuthVariable,
      environments: [production, preview],
      value: "made",
    },
  ];
  if (config.assume.signInWithoutMail.preview === "secret") {
    variables.push({
      name: "PREVIEW_SIGN_IN_SECRET" satisfies AuthVariable,
      environments: [preview],
      readable: true,
      value: "made",
    });
  }
  return {
    variables: [...variables, ...(google?.variables ?? [])],
    steps: [...(google ? [google.step] : []), firstAdmin(run)],
  };
}
