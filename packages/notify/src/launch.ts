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
) => Promise<{ stdout: string; code: number; stderr?: string }>;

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
  option(name: string): string | undefined;
  answer(question: Question): Promise<string>;
  note(text: string): void;
  error(message: string): void;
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
type Owner = { is: "owner"; what: string };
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
/** The kinds of record a domain needs verified to send. */
const SENDING_RECORDS = ["SPF", "DKIM"];
/** The statuses of a domain of which only some records are verified. */
const PARTLY = ["partially_verified", "partially_failed"];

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

type Listed = { id: string; name: string; status?: string; sendingOff: boolean };

/** Every page of a list. One that cannot be read must not pass for an empty one. */
async function readList(run: Run, resource: "domains" | "api-keys") {
  const found: Listed[] = [];
  let after: string | undefined;
  for (;;) {
    const page = after ? ["--after", after] : [];
    const { command, answer } = await resend(run, [resource, "list", "--limit", "100", ...page]);
    if (!Array.isArray(answer.data)) throw unreadable(command);
    for (const entry of answer.data) {
      const [id, name, status] = [fields(entry).id, fields(entry).name, fields(entry).status];
      if (!text(id) || !text(name)) throw unreadable(command);
      // Only a domain says what it can do; without a word of it, it can send.
      const sendingOff = fields(fields(entry).capabilities).sending === "disabled";
      found.push({ id: String(id), name: String(name), status: text(status), sendingOff });
    }
    if (answer.has_more !== true) return found;
    const last = found.at(-1)?.id;
    if (!last || last === after) throw unreadable(command);
    after = last;
  }
}

type Domain = { id: string; status: string; sendingOff: boolean };
/** A DNS record Resend wants; `record` is what it is for. */
type DnsRecord = {
  record?: string;
  type: string;
  name: string;
  value: string;
  priority?: number;
  status?: string;
};

function domainFrom(
  command: string,
  found: { id?: unknown; status?: unknown },
  sendingOff: boolean,
): Domain {
  const [id, status] = [text(found.id), text(found.status)];
  if (!id || !status) throw unreadable(command);
  return { id, status, sendingOff };
}

async function findDomain(run: Run, name: string): Promise<Domain | undefined> {
  const domains = await readList(run, "domains");
  const found = domains.find((domain) => domain.name.toLowerCase() === name);
  return found && domainFrom("resend domains list", found, found.sendingOff);
}

/** A domain's records of the kinds sending needs. */
async function sendingRecords(run: Run, id: string): Promise<DnsRecord[]> {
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
    .filter(({ record }) => record !== undefined && SENDING_RECORDS.includes(record));
}

/** What the owner is to do about a domain that Resend has not verified, with the records it lacks. */
function verifyIt(name: string, records: DnsRecord[]): string {
  if (records.length === 0) {
    return `wait for Resend to finish checking ${name}, then run this again: it cannot send mail yet.`;
  }
  const width = (of: (record: DnsRecord) => string) =>
    Math.max(...records.map((record) => of(record).length));
  const [types, names] = [width((r) => r.type), width((r) => r.name)];
  const rows = records.map(({ type, name, value, priority }) => {
    const rank = priority === undefined ? "" : `  (priority ${priority})`;
    return `  ${type.padEnd(types)}  ${name.padEnd(names)}  ${value}${rank}`;
  });
  return [
    `add these records where ${name}'s DNS is managed: it cannot send mail yet.`,
    ...rows,
    "Mail starts by itself once Resend has checked them. Run this again to see.",
  ].join("\n");
}

/** Why the domain cannot send, as what its owner is to do; undefined when it can. */
function domainProblem(
  name: string,
  { sendingOff }: Domain,
  { verified, records }: { verified: boolean; records: DnsRecord[] },
): string | undefined {
  if (verified) {
    return sendingOff
      ? `turn on sending for ${name} in Resend: it cannot send mail yet.`
      : undefined;
  }
  const off = sendingOff ? "\nSending is turned off for it in Resend: turn that on too." : "";
  return verifyIt(name, records) + off;
}

/** Whether what Resend's tool wrote of a failed request says that Resend refused it: not of a lost connection, too many requests or a failing server, and not when it cannot be read. */
function refused(stderr: string | undefined): boolean {
  try {
    const status = fields(fields(JSON.parse(stderr ?? "")).error).statusCode;
    return typeof status === "number" && status >= 400 && status < 500 && status !== 429;
  } catch {
    return false;
  }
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
    const domains = await readList(run, "domains");
    const off = domains.filter((domain) => domain.sendingOff).map(({ name }) => name.toLowerCase());
    let suggested = await storedAddress(PREVIEW);
    if (!suggested || off.includes(domainOf(suggested) ?? "")) {
      const verified = domains.find(
        ({ status, sendingOff }) => status === "verified" && !sendingOff,
      );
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

  /** The address to go by when Production shows none. One is asked for only when a setting is lacking and can still be made. */
  async function findAddress(lacking: boolean): Promise<string | undefined> {
    if (run.live) {
      // A live app is asked nothing. With no address for Production, the domain Preview sends from is what can be checked.
      if (!run.has(EMAIL_FROM, PRODUCTION)) address ??= await storedAddress(PREVIEW);
    } else if (lacking) address ??= await ask();
    return address;
  }

  /** Whether Resend has verified what the domain needs to send, and if not the records it lacks, after asking Resend once a run to check it. */
  async function inspect({ id, status }: Domain) {
    if (status === "verified") return { verified: true, records: [] };
    const records = await sendingRecords(run, id);
    const lacked = records.filter((record) => record.status !== "verified");
    if (PARTLY.includes(status) && records.length > 0 && lacked.length === 0) {
      return { verified: true, records: [] };
    }
    if (!checked.has(id)) {
      await resend(run, ["domains", "verify", id]);
      checked.add(id);
    }
    return { verified: false, records: lacked };
  }

  async function createDomain(name: string): Promise<Domain> {
    const { command, answer } = await resend(run, ["domains", "create", "--name", name]);
    const sendingOff = fields(answer.capabilities).sending === "disabled";
    return domainFrom(command, answer, sendingOff);
  }

  /** The token of a key that can only send, limited to the domain where Resend will. */
  async function createKey(
    name: string,
    domain: Domain & { name: string },
    verified: boolean,
  ): Promise<string> {
    const command = "resend api-keys create";
    const create = ["api-keys", "create", "--name", name, "--permission", "sending_access"];
    const args = [...create, "--domain-id", domain.id, "--json"];
    // For a domain that is not verified, a refusal of the limit is an answer, and is not shown.
    const limited = await run.exec("resend", args, { quiet: !verified });
    let answer: Record<string, unknown>;
    if (limited.code === 0) answer = parsed(command, limited.stdout);
    else if (!verified && refused(limited.stderr)) answer = (await resend(run, create)).answer;
    else {
      if (!verified && limited.stderr) run.error(limited.stderr.trim());
      throw failed(command, limited.code);
    }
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
      const lacking =
        keys.length > 0 || ENVIRONMENTS.some((target) => !run.has(EMAIL_FROM, target));
      // The settings step names each variable a live app lacks.
      const todo = (line: string, problem?: string): State => ({
        is: "todo",
        line,
        byHand: ["Mail is not set up: docs/runbook.md §5.", problem].filter(Boolean).join("\n"),
      });

      const stored = await run.read(EMAIL_FROM, PRODUCTION);
      const readable = stored !== undefined && domainOf(stored) ? stored : undefined;
      const option = run.option("mail-from");
      if (readable && option !== undefined && option !== readable) {
        throw new Error(
          `--mail-from ${option}: Production's ${EMAIL_FROM} is ${readable}. Run this again without the option to go on with that one.`,
        );
      }
      // An address Production has and Vercel shows is the one checked; any other it has is not.
      let wrong: string | undefined;
      if (readable) address = readable;
      else if (run.has(EMAIL_FROM, PRODUCTION)) {
        const why =
          stored === undefined
            ? `Vercel does not show Production's ${EMAIL_FROM}`
            : `Production's ${EMAIL_FROM} holds no address`;
        run.note(`Not checked: the domain Production sends mail from. ${why}.`);
        if (stored !== undefined) {
          wrong = `correct Production's ${EMAIL_FROM} in Vercel: it holds no address`;
        }
      }
      const from = readable ?? (await findAddress(lacking));
      const name = from && domainOf(from);
      const ownerOf = (what: (string | undefined)[]): Owner | undefined => {
        const said = what.filter(Boolean).join("\n");
        return said ? { is: "owner", what: said } : undefined;
      };
      if (!name) {
        // Only a live app comes here lacking something.
        if (lacking) return todo("give it mail's settings", wrong);
        return ownerOf([wrong]) ?? { is: "done" };
      }

      const domain = await findDomain(run, name);
      const problem = domain && domainProblem(name, domain, await inspect(domain));
      const done: State = {
        is: "done",
        detail: tokens.size > 0 ? `${tokens.size} key${tokens.size > 1 ? "s" : ""}` : name,
      };

      if (run.live) {
        // Nothing is made for a live app, so what is wrong with its mail is its owner's. A domain that is not listed may be another account's.
        const unlisted = domain
          ? undefined
          : `check ${name} in the Resend account it belongs to: it was not checked, because Resend's tool, as it is signed in here, does not list it. If it belongs to this account, docs/runbook.md §5 has how to add it.`;
        const owner = ownerOf([wrong, problem ?? unlisted]);
        if (lacking) return todo("give it mail's settings", owner?.what);
        return owner ?? done;
      }
      const owner = ownerOf([wrong, problem]);
      if (!domain || keys.length > 0) {
        return todo(lineOf(name, domain !== undefined, keys.length), owner?.what);
      }
      return owner ?? done;
    },

    async do() {
      const name = address && domainOf(address);
      if (!name) return undefined;
      const domain = (await findDomain(run, name)) ?? (await createDomain(name));
      const lacked = lackedKeys();
      if (lacked.length === 0) return undefined;
      const { verified } = await inspect(domain);
      // Read before any is made: a key by one of these names is from a run whose token never reached Vercel, or is in use somewhere else.
      const older = await readList(run, "api-keys");
      const made: string[] = [];
      for (const target of lacked) {
        const keyName = `${run.app.name} ${target}`;
        try {
          tokens.set(target, await createKey(keyName, { ...domain, name }, verified));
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

  // The settings step writes them in this order. The address is first, so a run cut short reads it back, and never asks for another beside a key that is limited to its domain.
  const variables: Variable[] = [
    {
      name: EMAIL_FROM,
      environments: ENVIRONMENTS,
      readable: true,
      value: async () => address,
    },
    {
      name: RESEND_API_KEY,
      environments: ENVIRONMENTS,
      value: async (target) => tokens.get(target),
    },
  ];

  return { tools: [resendTool], variables, steps: [step] };
}
