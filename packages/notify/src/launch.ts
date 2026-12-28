// Mail's part in `stack launch`: the sender's domain in Resend, a key for each of Production and Preview that can only send, and the variables that hold them on Vercel. The package's `./stack` entry loads it only when `launch` runs. This package imports no stack package, so the shapes of `launch`'s it uses are written out here.
//
// A key's token is held in memory until it is a variable's value: no line, note, error or argument holds one. An answer of Resend's tool that cannot be read is named and never repeated, because it can hold a token.
import type { notifyEnv } from "./env.ts";
import { PREVIEW, PRODUCTION, RESEND_API_KEY } from "./stack.ts";

/** The core's `VercelTarget`. */
type Target = "production" | "preview" | "development";
type Exec = (
  command: string,
  args: string[],
  options?: { quiet?: boolean },
) => Promise<{ stdout: string; code: number }>;

/** The core's `LaunchQuestion`, of one an option answers. */
type Question = {
  question: string;
  option: string;
  suggested?: string;
  problem?(answer: string): string | undefined;
};

/** What this part uses of the core's `LaunchRun`. */
export type Run = {
  app: { name: string; title: string };
  readonly live: boolean;
  has(name: string, environment: Target): boolean;
  read(name: string, environment: Target): Promise<string | undefined>;
  answer(question: Question): Promise<string>;
  note(text: string): void;
  exec: Exec;
};

type Tool = {
  service: string;
  command: string;
  install: string;
  minimum: string;
  signIn: string[];
  account(exec: Exec): Promise<string | undefined>;
};
type Variable = {
  name: string;
  environments: readonly Target[];
  readable?: true;
  value(environment: Target): Promise<string | undefined>;
};
type Owner = { is: "owner"; what: string; where?: string };
type State = { is: "done"; detail?: string } | { is: "todo"; line: string; byHand: string } | Owner;
type Step = {
  name: string;
  when: "before-settings";
  look(): Promise<State>;
  do(): Promise<Owner | undefined>;
};
/** The core's `LaunchPart`. */
export type Part = { tools: Tool[]; variables: Variable[]; steps: Step[] };

const EMAIL_FROM = "EMAIL_FROM" satisfies keyof (typeof notifyEnv)["schema"];
const ENVIRONMENTS = [PRODUCTION, PREVIEW] as const;
const TITLES = { [PRODUCTION]: "Production", [PREVIEW]: "Preview" };

const MAILBOX = String.raw`[^\s<>@,]+@((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*)`;
/** An address, bare or in angle brackets after a name. */
const ADDRESS = new RegExp(String.raw`^(?:[^<>@\r\n]*<${MAILBOX}>|${MAILBOX})$`, "i");

/** The domain mail from `address` is sent from; undefined when it is no address. */
function domainOf(address: string): string | undefined {
  const found = address.match(ADDRESS);
  return (found?.[1] ?? found?.[2])?.toLowerCase();
}

const unreadable = (command: string) => new Error(`${command} gave an answer that cannot be read.`);
const failed = (command: string, code: number) =>
  new Error(`${command} failed (exit ${code}): what it said is above.`);

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);
const fields = (value: unknown) => (value ?? {}) as Record<string, unknown>;

/** The fields of a command's JSON answer. The parser's own error quotes what it was given, so it gets out of no call. */
function parsed(command: string, stdout: string): Record<string, unknown> {
  try {
    return fields(JSON.parse(stdout));
  } catch {
    throw unreadable(command);
  }
}

/** Runs a `resend` command, which says on the screen why it failed. */
async function resend(run: Run, args: string[]) {
  const command = `resend ${args[0]} ${args[1]}`;
  const { stdout, code } = await run.exec("resend", [...args, "--json"]);
  if (code !== 0) throw failed(command, code);
  return { command, answer: parsed(command, stdout) };
}

/** Every page of a list. One that cannot be read must not pass for an empty one. */
async function readList(run: Run, resource: "domains" | "api-keys") {
  const found: { id: string; name: string; status?: string }[] = [];
  let after: string | undefined;
  for (;;) {
    const page = after ? ["--after", after] : [];
    const { command, answer } = await resend(run, [resource, "list", "--limit", "100", ...page]);
    if (!Array.isArray(answer.data)) throw unreadable(command);
    for (const entry of answer.data) {
      const [id, name, status] = [fields(entry).id, fields(entry).name, fields(entry).status];
      if (!text(id) || !text(name)) throw unreadable(command);
      found.push({ id: String(id), name: String(name), status: text(status) });
    }
    if (answer.has_more !== true) return found;
    const last = found.at(-1)?.id;
    if (!last || last === after) throw unreadable(command);
    after = last;
  }
}

type Domain = { id: string; status: string };
/** A DNS record Resend wants; `record` is what it is for. */
type DnsRecord = {
  record?: string;
  type: string;
  name: string;
  value: string;
  priority?: number;
  status?: string;
};

function domainFrom(command: string, found: { id?: unknown; status?: unknown }): Domain {
  const [id, status] = [text(found.id), text(found.status)];
  if (!id || !status) throw unreadable(command);
  return { id, status };
}

async function findDomain(run: Run, name: string): Promise<Domain | undefined> {
  const domains = await readList(run, "domains");
  const found = domains.find((domain) => domain.name.toLowerCase() === name);
  return found && domainFrom("resend domains list", found);
}

/** The records of a domain that Resend has not verified. */
async function lackedRecords(run: Run, id: string): Promise<DnsRecord[]> {
  const { command, answer } = await resend(run, ["domains", "get", id]);
  if (!Array.isArray(answer.records)) throw unreadable(command);
  return answer.records
    .map((entry) => {
      const { record, type, name, value, priority, status } = fields(entry);
      if (!text(type) || !text(name) || !text(value)) throw unreadable(command);
      return {
        record: text(record),
        type: String(type),
        name: String(name),
        value: String(value),
        priority: typeof priority === "number" ? priority : undefined,
        status: text(status),
      };
    })
    .filter((record) => record.status !== "verified");
}

/** What the owner is told of a domain that cannot send, with the records it lacks. */
function cannotSend(name: string, records: DnsRecord[]): Owner {
  if (records.length === 0) {
    return {
      is: "owner",
      what: `It cannot send mail yet: Resend has not finished checking ${name}. Run this again to see.`,
    };
  }
  const width = (of: (record: DnsRecord) => string) =>
    Math.max(...records.map((record) => of(record).length));
  const [types, names] = [width((r) => r.type), width((r) => r.name)];
  const rows = records.map(({ type, name, value, priority }) => {
    const rank = priority === undefined ? "" : `  (priority ${priority})`;
    return `  ${type.padEnd(types)}  ${name.padEnd(names)}  ${value}${rank}`;
  });
  return {
    is: "owner",
    what: [
      `It cannot send mail yet. Add these records where ${name}'s DNS is managed.`,
      ...rows,
      "Mail starts by itself once Resend has checked them. Run this again to see.",
    ].join("\n"),
    where: `${name}'s DNS`,
  };
}

/** What the list says will be done for the domain `name`. */
function lineOf(name: string, known: boolean, keys: number): string {
  const made = keys > 1 ? "two Resend keys" : "a Resend key";
  if (known) return `make ${made} that can only send, from ${name}`;
  const add = `add ${name} to Resend`;
  return keys > 0 ? `${add} and make ${made} that can only send, from it` : add;
}

const resendTool: Tool = {
  service: "Resend",
  command: "resend",
  install: "npm install --global resend-cli@latest",
  minimum: "2.36.0",
  signIn: ["login"],
  // The tool cannot say whose it is.
  async account(exec) {
    const args = ["domains", "list", "--limit", "1", "--json"];
    const { code } = await exec("resend", args, { quiet: true });
    return code === 0 ? "" : undefined;
  },
};

export async function mailLaunch(run: Run): Promise<Part> {
  // The settings step writes what these hold, and a value's function does not see what it has written.
  let address: string | undefined;
  const tokens = new Map<Target, string>();
  // The domains Resend has been asked to check.
  const checked = new Set<string>();

  const lackedKeys = () =>
    ENVIRONMENTS.filter((target) => !run.has(RESEND_API_KEY, target) && !tokens.has(target));

  /** The address an environment has, when Vercel shows it and it is one. */
  async function storedAddress(target: Target): Promise<string | undefined> {
    const stored = await run.read(EMAIL_FROM, target);
    return stored && domainOf(stored) ? stored : undefined;
  }

  async function ask(): Promise<string> {
    let suggested = await storedAddress(PREVIEW);
    if (!suggested) {
      const domains = await readList(run, "domains");
      const verified = domains.find((domain) => domain.status === "verified");
      suggested = verified && `${run.app.title} <login@${verified.name}>`;
    }
    return run.answer({
      question: "Send mail from?",
      option: "mail-from",
      suggested,
      problem: (answer) =>
        domainOf(answer) ? undefined : "write an address, as in My App <login@mail.example.com>",
    });
  }

  /** Production's address, read back; one is asked for only when a setting is lacking and can still be made. */
  async function findAddress(lacking: boolean): Promise<string | undefined> {
    address ??= await storedAddress(PRODUCTION);
    if (run.live) {
      // A live app is asked nothing. With no address for Production, the domain Preview sends from is what can be checked.
      if (!run.has(EMAIL_FROM, PRODUCTION)) address ??= await storedAddress(PREVIEW);
    } else if (lacking) address ??= await ask();
    return address;
  }

  /** Whether the domain can send, and if not the records it lacks, after asking Resend once a run to check it. */
  async function inspect({ id, status }: Domain) {
    if (status === "verified") return { canSend: true, records: [] };
    const records = await lackedRecords(run, id);
    const onlyReceiving =
      status === "partially_verified" &&
      records.length > 0 &&
      records.every(({ record }) => record === "Receiving");
    if (onlyReceiving) return { canSend: true, records: [] };
    if (!checked.has(id)) {
      await resend(run, ["domains", "verify", id]);
      checked.add(id);
    }
    return { canSend: false, records };
  }

  async function createDomain(name: string): Promise<Domain> {
    const { command, answer } = await resend(run, ["domains", "create", "--name", name]);
    return domainFrom(command, answer);
  }

  /** The token of a key that can only send, limited to the domain where Resend will. */
  async function createKey(
    name: string,
    domain: Domain & { name: string },
    canSend: boolean,
  ): Promise<string> {
    const command = "resend api-keys create";
    const create = ["api-keys", "create", "--name", name, "--permission", "sending_access"];
    const args = [...create, "--domain-id", domain.id, "--json"];
    // For a domain that cannot send, a refusal is an answer, and what the tool says of it is not shown.
    const limited = await run.exec("resend", args, { quiet: !canSend });
    let answer: Record<string, unknown>;
    if (limited.code === 0) answer = parsed(command, limited.stdout);
    else if (canSend) throw failed(command, limited.code);
    else answer = (await resend(run, create)).answer;
    const token = text(answer.token);
    if (!token) throw unreadable(command);
    if (limited.code !== 0) {
      run.note(
        `the Resend key "${name}" can send from every domain of the account: Resend would not limit it to ${domain.name}, which is not verified`,
      );
    }
    return token;
  }

  const step: Step = {
    name: "mail",
    when: "before-settings",

    async look(): Promise<State> {
      const keys = lackedKeys();
      const unset = ENVIRONMENTS.filter((target) => !run.has(EMAIL_FROM, target));
      const lacked = [
        ...keys.map((target) => `${TITLES[target]} has no ${RESEND_API_KEY}`),
        ...unset.map((target) => `${TITLES[target]} has no ${EMAIL_FROM}`),
      ];
      const byHand = (problem?: string) =>
        [...lacked, "docs/runbook.md §5 has the mail domain, and §3 how to set them.", problem]
          .filter(Boolean)
          .join("\n");

      const from = await findAddress(lacked.length > 0);
      const name = from && domainOf(from);
      if (!name) {
        if (run.has(EMAIL_FROM, PRODUCTION)) {
          const stored = await run.read(EMAIL_FROM, PRODUCTION);
          const why =
            stored === undefined
              ? `Vercel does not show Production's ${EMAIL_FROM}`
              : `Production's ${EMAIL_FROM} holds no address`;
          run.note(`Not checked: the mail domain. ${why}.`);
        }
        // Only a live app comes here lacking something.
        if (lacked.length === 0) return { is: "done" };
        return { is: "todo", line: "give it mail's settings", byHand: byHand() };
      }

      const domain = await findDomain(run, name);
      const found = domain && (await inspect(domain));
      const problem = found && !found.canSend ? cannotSend(name, found.records) : undefined;
      const done: State = {
        is: "done",
        detail: tokens.size > 0 ? `${tokens.size} key${tokens.size > 1 ? "s" : ""}` : name,
      };

      if (run.live) {
        // Nothing is made for a live app, so what it lacks and why it cannot send are both its owner's.
        const unknown: Owner | undefined = domain
          ? undefined
          : {
              is: "owner",
              what: `It cannot send mail: Resend, as its tool is signed in here, has no domain ${name}. docs/runbook.md §5 has how to add it.`,
            };
        const wrong = problem ?? unknown;
        if (lacked.length > 0) {
          return { is: "todo", line: "give it mail's settings", byHand: byHand(wrong?.what) };
        }
        return wrong ?? done;
      }
      if (!domain || keys.length > 0) {
        const line = lineOf(name, domain !== undefined, keys.length);
        return { is: "todo", line, byHand: byHand(problem?.what) };
      }
      return problem ?? done;
    },

    async do() {
      const name = address && domainOf(address);
      if (!name) return undefined;
      const domain = (await findDomain(run, name)) ?? (await createDomain(name));
      const lacked = lackedKeys();
      if (lacked.length === 0) return undefined;
      const { canSend } = await inspect(domain);
      // Read before any is made: a key by one of these names is from a run whose token never reached Vercel, or is in use somewhere else.
      const older = await readList(run, "api-keys");
      const made: string[] = [];
      for (const target of lacked) {
        const keyName = `${run.app.name} ${target}`;
        try {
          tokens.set(target, await createKey(keyName, { ...domain, name }, canSend));
        } catch (error) {
          if (made.length === 0) throw error;
          throw new Error(
            `${(error as Error).message} Resend keeps the key "${made.join('", "')}", whose value is lost: running this again makes another.`,
          );
        }
        made.push(keyName);
        for (const key of older.filter((k) => k.name === keyName)) {
          run.note(
            `delete the older Resend key "${keyName}" (${key.id}), unless something else uses it`,
          );
        }
      }
      return undefined;
    },
  };

  const variables: Variable[] = [
    {
      name: RESEND_API_KEY,
      environments: ENVIRONMENTS,
      value: async (target) => tokens.get(target),
    },
    {
      name: EMAIL_FROM,
      environments: ENVIRONMENTS,
      readable: true,
      value: async () => address,
    },
  ];

  return { tools: [resendTool], variables, steps: [step] };
}
