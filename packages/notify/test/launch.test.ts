import { describe, expect, it } from "vitest";
import type { Part, Run } from "../src/launch.ts";
import notify from "../src/stack.ts";

type Target = "production" | "preview";
type Status = "not_started" | "pending" | "verified" | "partially_verified" | "failed";
type DnsRecord = {
  record: string;
  type: string;
  name: string;
  value: string;
  status: string;
  priority?: number;
};
type Domain = { id: string; name: string; status: Status; records?: DnsRecord[] };
/** A variable Vercel has and will not show. */
const SECRET = null;

const DOMAIN = "mail.example.com";
const ADDRESS = `My App <login@${DOMAIN}>`;
const KEYS_LINE = `make two Resend keys that can only send, from ${DOMAIN}`;
const PROBLEM = "write an address, as in My App <login@mail.example.com>";
const RECORDS: DnsRecord[] = [
  {
    record: "DKIM",
    type: "TXT",
    name: "resend._domainkey.mail",
    value: "p=MIGf",
    status: "pending",
  },
  {
    record: "SPF",
    type: "MX",
    name: "send.mail",
    value: "feedback-smtp.us-east-1.amazonses.com",
    status: "not_started",
    priority: 10,
  },
  { record: "SPF", type: "TXT", name: "send.mail", value: "v=spf1 ~all", status: "verified" },
];
const VERIFIED: Domain = { id: "d-1", name: DOMAIN, status: "verified" };
const PENDING: Domain = { id: "d-1", name: DOMAIN, status: "pending", records: RECORDS };

type Options = {
  domains?: Domain[];
  keys?: { id: string; name: string }[];
  /** How many of a list one answer gives. */
  pageSize?: number;
  /** Variables on Vercel, by environment. */
  vercel?: Partial<Record<Target, Record<string, string | null>>>;
  live?: boolean;
  /** What `--mail-from` gives, or what a person types; without either there is no answer. */
  answer?: string;
  /** Answers one call of Resend's in place of the fake. */
  resend?: (args: string[]) => { stdout: string; code: number } | undefined;
};

/** Mail's part over a run and a Resend that keeps its domains and keys. */
async function mail({
  domains = [],
  keys = [],
  pageSize = 100,
  vercel = {},
  live = false,
  answer,
  resend,
}: Options = {}) {
  const state = { domains: structuredClone(domains), keys: structuredClone(keys) };
  const calls: { args: string[]; quiet: boolean }[] = [];
  const questions: Parameters<Run["answer"]>[0][] = [];
  const notes: string[] = [];
  let held: string | undefined;
  let tokens = 0;

  const json = (value: unknown) => ({ stdout: JSON.stringify(value), code: 0 });
  const refused = { stdout: "", code: 1 };
  const option = (args: string[], name: string) => {
    const at = args.indexOf(name);
    return at === -1 ? undefined : args[at + 1];
  };
  const listed = (all: object[], args: string[]) => {
    const after = option(args, "--after");
    const from = after ? all.findIndex((x) => (x as { id: string }).id === after) + 1 : 0;
    const data = all.slice(from, from + pageSize);
    return json({ object: "list", has_more: from + pageSize < all.length, data });
  };

  function fake(args: string[]): { stdout: string; code: number } {
    const [resource, verb, third] = args;
    if (resource === "domains" && verb === "list") {
      return listed(
        state.domains.map(({ id, name, status }) => ({ id, name, status, region: "us-east-1" })),
        args,
      );
    }
    if (resource === "domains" && verb === "create") {
      const name = String(option(args, "--name"));
      const made: Domain = {
        id: `d-${state.domains.length + 1}`,
        name,
        status: "not_started",
        records: RECORDS,
      };
      state.domains.push(made);
      return json(made);
    }
    if (resource === "domains" && (verb === "get" || verb === "verify")) {
      const found = state.domains.find((d) => d.id === third);
      if (!found) return refused;
      return json(verb === "get" ? { records: [], ...found } : { object: "domain", id: found.id });
    }
    if (resource === "api-keys" && verb === "list") return listed(state.keys, args);
    if (resource === "api-keys" && verb === "create") {
      const id = `k-${state.keys.length + 1}`;
      state.keys.push({ id, name: String(option(args, "--name")) });
      tokens += 1;
      return json({ id, token: `re_secret_${tokens}` });
    }
    throw new Error(`no fake answers: resend ${args.join(" ")}`);
  }

  const has = (name: string, environment: Target | "development") =>
    environment !== "development" && name in (vercel[environment] ?? {});
  const run: Run = {
    app: { name: "my-app", title: "My App" },
    live,
    has,
    read: async (name, environment) =>
      (environment !== "development" && vercel[environment]?.[name]) || undefined,
    async answer(question) {
      if (held !== undefined) return held;
      questions.push(question);
      if (answer === undefined) throw new Error(`this run needs --${question.option}`);
      const problem = question.problem?.(answer);
      if (problem) throw new Error(problem);
      held = answer;
      return held;
    },
    note: (text) => {
      if (!notes.includes(text)) notes.push(text);
    },
    async exec(command, args, options) {
      expect(command).toBe("resend");
      calls.push({ args, quiet: options?.quiet === true });
      expect(args.at(-1)).toBe("--json");
      return resend?.(args) ?? fake(args.slice(0, -1));
    },
  };

  const part = (await notify().launch(run)) as Part;
  const [step] = part.steps;
  if (!step) throw new Error("the part has no step");
  const variable = (name: string) => {
    const found = part.variables.find((v) => v.name === name);
    if (!found) throw new Error(`no variable ${name}`);
    return found;
  };
  return {
    run,
    part,
    step,
    state,
    calls,
    questions,
    notes,
    variable,
    value: (name: string, environment: Target) => variable(name).value(environment),
    /** The calls of one of Resend's commands, as their arguments without the `--json`. */
    called: (resource: string, verb: string) =>
      calls
        .filter(({ args }) => args[0] === resource && args[1] === verb)
        .map(({ args }) => args.slice(2, -1)),
    /** A look, the step when it has something to do, and the look after it, as `launch` goes. */
    async launched() {
      const first = await step.look();
      if (first.is !== "todo") return first;
      return (await step.do()) ?? step.look();
    },
  };
}

/** Vercel with every one of mail's settings, the address readable. */
const SET = {
  production: { RESEND_API_KEY: SECRET, EMAIL_FROM: ADDRESS },
  preview: { RESEND_API_KEY: SECRET, EMAIL_FROM: ADDRESS },
};
const BY_HAND = "docs/runbook.md §5";

describe("Resend's tool", () => {
  it("is signed in when it can list domains, and cannot say as whom", async () => {
    const t = await mail();
    const [tool] = t.part.tools;
    expect(tool).toEqual({
      service: "Resend",
      command: "resend",
      install: "npm install --global resend-cli@latest",
      minimum: "2.36.0",
      signIn: ["login"],
      account: expect.any(Function),
    });
    // Nothing runs before the looks.
    expect(t.calls).toEqual([]);
    expect(await tool?.account(t.run.exec)).toBe("");
    expect(t.calls).toEqual([{ args: ["domains", "list", "--limit", "1", "--json"], quiet: true }]);
    expect(await tool?.account(async () => ({ stdout: "", code: 1 }))).toBeUndefined();
  });

  it("stops the run on a list that is not one, and repeats nothing of the answer", async () => {
    for (const stdout of ['{"token":"re_secret_1', '{"data":"re_secret_1"}', "null", "[]"]) {
      const t = await mail({ answer: ADDRESS, resend: () => ({ stdout, code: 0 }) });
      await expect(t.step.look()).rejects.toThrow(
        new Error("resend domains list gave an answer that cannot be read."),
      );
    }
  });

  it("stops the run when it fails", async () => {
    const t = await mail({ answer: ADDRESS, resend: () => ({ stdout: "", code: 1 }) });
    await expect(t.step.look()).rejects.toThrow(
      "resend domains list failed (exit 1): what it said is above.",
    );
  });
});

describe("mail's variables", () => {
  it("are the address, readable, and each environment's key", async () => {
    const t = await mail();
    expect(t.part.variables).toEqual([
      {
        name: "RESEND_API_KEY",
        environments: ["production", "preview"],
        value: expect.any(Function),
      },
      {
        name: "EMAIL_FROM",
        environments: ["production", "preview"],
        readable: true,
        value: expect.any(Function),
      },
    ]);
    expect(t.step).toMatchObject({ name: "mail", when: "before-settings" });
    expect(t.step).not.toHaveProperty("asks");
  });
});

describe("the sender's address", () => {
  it("suggests an address on a domain that is verified", async () => {
    const other: Domain = { id: "d-0", name: "other.example.com", status: "pending" };
    const t = await mail({ domains: [other, VERIFIED], answer: ADDRESS });
    await t.step.look();
    expect(t.questions).toEqual([
      expect.objectContaining({
        question: "Send mail from?",
        option: "mail-from",
        suggested: ADDRESS,
      }),
    ]);

    const none = await mail({ domains: [other], answer: ADDRESS });
    await none.step.look();
    expect(none.questions[0]?.suggested).toBeUndefined();
  });

  it("takes an address with a name or without, and no other text", async () => {
    const t = await mail({ answer: ADDRESS });
    await t.step.look();
    const problem = t.questions[0]?.problem;
    for (const good of [ADDRESS, `login@${DOMAIN}`, `<login@${DOMAIN}>`]) {
      expect(problem?.(good), good).toBeUndefined();
    }
    for (const bad of [
      "my-app",
      DOMAIN,
      "login@localhost",
      `login@${DOMAIN} please`,
      `My App login@${DOMAIN}`,
      `My App <login@${DOMAIN}`,
      `login@-${DOMAIN}`,
    ]) {
      expect(problem?.(bad), bad).toBe(PROBLEM);
    }
  });

  it("takes the address from EMAIL_FROM once it is set", async () => {
    const t = await mail({
      domains: [VERIFIED],
      vercel: { production: { EMAIL_FROM: ADDRESS } },
    });
    await t.launched();
    expect(t.questions).toEqual([]);
    expect(await t.value("EMAIL_FROM", "preview")).toBe(ADDRESS);
  });

  it("offers Preview's address for Production when only Preview has one", async () => {
    const preview = `Other <hi@${DOMAIN}>`;
    const t = await mail({
      domains: [VERIFIED],
      vercel: { preview: { EMAIL_FROM: preview } },
      answer: preview,
    });
    await t.step.look();
    expect(t.questions[0]?.suggested).toBe(preview);
    expect(await t.value("EMAIL_FROM", "production")).toBe(preview);
  });

  it("says it did not check the domain when EMAIL_FROM is a secret", async () => {
    const secret = {
      production: { ...SET.production, EMAIL_FROM: SECRET },
      preview: { ...SET.preview, EMAIL_FROM: SECRET },
    };
    for (const live of [false, true]) {
      const t = await mail({ vercel: secret, live });
      expect(await t.step.look()).toEqual({ is: "done" });
      expect(t.questions).toEqual([]);
      expect(t.calls).toEqual([]);
      expect(t.notes).toEqual([
        "Not checked: the mail domain. Vercel does not show Production's EMAIL_FROM.",
      ]);
    }
  });

  it("does not check Preview's domain in place of a secret one of a live app's Production", async () => {
    const t = await mail({
      vercel: { ...SET, production: { EMAIL_FROM: SECRET } },
      live: true,
    });
    expect(await t.step.look()).toMatchObject({ is: "todo" });
    expect(t.calls).toEqual([]);
    expect(t.notes).toEqual([
      "Not checked: the mail domain. Vercel does not show Production's EMAIL_FROM.",
    ]);
  });

  it("checks the domain of Preview's address for a live app whose Production has none", async () => {
    const t = await mail({
      domains: [PENDING],
      vercel: { preview: SET.preview },
      live: true,
    });
    await t.step.look();
    expect(t.called("domains", "verify")).toEqual([["d-1"]]);
  });

  it("says it did not check the domain when EMAIL_FROM holds no address", async () => {
    const t = await mail({
      vercel: { ...SET, production: { RESEND_API_KEY: SECRET, EMAIL_FROM: "my-app" } },
    });
    expect(await t.step.look()).toEqual({ is: "done" });
    expect(t.notes).toEqual([
      "Not checked: the mail domain. Production's EMAIL_FROM holds no address.",
    ]);
  });

  it("asks for the address when EMAIL_FROM is a secret and something is lacking", async () => {
    const t = await mail({
      domains: [VERIFIED],
      vercel: { production: { EMAIL_FROM: SECRET } },
      answer: ADDRESS,
    });
    expect(await t.step.look()).toMatchObject({ is: "todo", line: KEYS_LINE });
    expect(t.questions).toHaveLength(1);
    expect(t.notes).toEqual([]);
  });
});

describe("the keys", () => {
  it("makes one key for each environment that lacks one, for that domain only", async () => {
    const t = await mail({ domains: [VERIFIED], answer: ADDRESS });
    expect(await t.step.look()).toMatchObject({ is: "todo", line: KEYS_LINE });
    expect(t.called("api-keys", "create")).toEqual([]);

    expect(await t.step.do()).toBeUndefined();
    expect(t.called("api-keys", "create")).toEqual(
      ["my-app production", "my-app preview"].map((name) => [
        "--name",
        name,
        "--permission",
        "sending_access",
        "--domain-id",
        "d-1",
      ]),
    );
    // The settings are not written yet, and the keys the run holds count as there.
    expect(await t.step.look()).toEqual({ is: "done", detail: "2 keys" });
    expect(await t.value("RESEND_API_KEY", "production")).toBe("re_secret_1");
    expect(await t.value("RESEND_API_KEY", "preview")).toBe("re_secret_2");
    expect(await t.value("EMAIL_FROM", "production")).toBe(ADDRESS);
    expect(await t.value("EMAIL_FROM", "preview")).toBe(ADDRESS);
    expect(t.notes).toEqual([]);

    const one = await mail({
      domains: [VERIFIED],
      vercel: { preview: SET.preview },
      answer: ADDRESS,
    });
    expect(await one.step.look()).toMatchObject({
      line: `make a Resend key that can only send, from ${DOMAIN}`,
    });
    await one.step.do();
    expect(one.called("api-keys", "create").map((args) => args[1])).toEqual(["my-app production"]);
    expect(await one.value("RESEND_API_KEY", "preview")).toBeUndefined();
    expect(await one.step.look()).toEqual({ is: "done", detail: "1 key" });
  });

  it("reads every page of domains and of keys", async () => {
    const t = await mail({
      domains: [
        { id: "d-0", name: "other.example.com", status: "verified" },
        { ...VERIFIED, id: "d-9" },
      ],
      keys: [
        { id: "k-a", name: "other-app production" },
        { id: "k-b", name: "my-app preview" },
      ],
      pageSize: 1,
      vercel: { production: { EMAIL_FROM: ADDRESS } },
    });
    await t.launched();
    expect(t.called("domains", "list")).toContainEqual(["--limit", "100", "--after", "d-0"]);
    expect(t.called("domains", "create")).toEqual([]);
    expect(t.called("api-keys", "list")).toEqual([
      ["--limit", "100"],
      ["--limit", "100", "--after", "k-a"],
    ]);
    expect(t.notes).toEqual([
      'delete the older Resend key "my-app preview" (k-b), unless something else uses it',
    ]);
  });

  it("names a key an earlier run left", async () => {
    const t = await mail({
      domains: [VERIFIED],
      keys: [{ id: "k-old", name: "my-app production" }],
      vercel: { preview: SET.preview },
      answer: ADDRESS,
    });
    await t.launched();
    expect(t.state.keys).toHaveLength(2);
    expect(t.notes).toEqual([
      'delete the older Resend key "my-app production" (k-old), unless something else uses it',
    ]);
  });

  it("names the first key when the second cannot be made", async () => {
    let creates = 0;
    const t = await mail({
      domains: [VERIFIED],
      answer: ADDRESS,
      resend: (args) => {
        if (args[0] !== "api-keys" || args[1] !== "create") return undefined;
        creates += 1;
        return creates > 1 ? { stdout: "", code: 1 } : undefined;
      },
    });
    await t.step.look();
    await expect(t.step.do()).rejects.toThrow(
      'resend api-keys create failed (exit 1): what it said is above. Resend keeps the key "my-app production", whose value is lost: running this again makes another.',
    );
  });

  it("makes a key without the limit when Resend refuses one for a domain that is not verified", async () => {
    const refuseLimit = (args: string[]) =>
      args[1] === "create" && args.includes("--domain-id") ? { stdout: "", code: 1 } : undefined;
    const t = await mail({
      domains: [PENDING],
      vercel: { preview: SET.preview },
      answer: ADDRESS,
      resend: refuseLimit,
    });
    await t.step.look();
    await t.step.do();
    const creates = t.calls.filter(({ args }) => args[1] === "create");
    expect(creates.map(({ args }) => args.includes("--domain-id"))).toEqual([true, false]);
    // A refusal that is an answer is not shown.
    expect(creates.map(({ quiet }) => quiet)).toEqual([true, false]);
    expect(await t.value("RESEND_API_KEY", "production")).toBe("re_secret_1");
    expect(t.notes).toEqual([
      `the Resend key "my-app production" can send from every domain of the account: Resend would not limit it to ${DOMAIN}, which is not verified`,
    ]);

    const verified = await mail({ domains: [VERIFIED], answer: ADDRESS, resend: refuseLimit });
    await verified.step.look();
    await expect(verified.step.do()).rejects.toThrow("resend api-keys create failed (exit 1)");
    expect(verified.called("api-keys", "create")).toHaveLength(1);
    expect(verified.calls.at(-1)?.quiet).toBe(false);
  });

  it("never puts a token in an argument, a line or a note", async () => {
    const t = await mail({ domains: [PENDING], answer: ADDRESS });
    const states = [await t.step.look(), await t.step.do(), await t.step.look()];
    const said = JSON.stringify([states, t.notes, t.calls, t.questions]);
    expect(await t.value("RESEND_API_KEY", "preview")).toBe("re_secret_2");
    expect(said).not.toContain("re_secret");

    for (const stdout of ['{"id":"k-1","token":"re_secret_9', '{"token":["re_secret_9"]}']) {
      const unread = await mail({
        domains: [VERIFIED],
        answer: ADDRESS,
        resend: (args) =>
          args[0] === "api-keys" && args[1] === "create" ? { stdout, code: 0 } : undefined,
      });
      await unread.step.look();
      await expect(unread.step.do()).rejects.toThrow(
        new Error("resend api-keys create gave an answer that cannot be read."),
      );
    }
  });
});

describe("the mail domain", () => {
  const RECORD_LINES = [
    "It cannot send mail yet",
    "TXT  resend._domainkey.mail  p=MIGf",
    "MX   send.mail               feedback-smtp.us-east-1.amazonses.com  (priority 10)",
  ];

  it("adds a domain Resend does not know, and shows its records at the end", async () => {
    const t = await mail({ answer: ADDRESS });
    expect(await t.step.look()).toMatchObject({
      is: "todo",
      line: `add ${DOMAIN} to Resend and make two Resend keys that can only send, from it`,
    });
    expect(t.called("domains", "create")).toEqual([]);

    await t.step.do();
    expect(t.called("domains", "create")).toEqual([["--name", DOMAIN]]);
    const after = await t.step.look();
    expect(after).toMatchObject({ is: "owner", where: `${DOMAIN}'s DNS` });
    expect(after).not.toHaveProperty("pause");
    const { what } = after as { what: string };
    for (const line of RECORD_LINES) expect(what).toContain(line);
    // Resend has verified this one.
    expect(what).not.toContain("v=spf1");
    expect(await t.value("RESEND_API_KEY", "production")).toBe("re_secret_1");
    expect(await t.value("RESEND_API_KEY", "preview")).toBe("re_secret_2");
  });

  it("is to do while a key is lacking, and its owner's once every one is made", async () => {
    const t = await mail({ domains: [PENDING], answer: ADDRESS });
    expect(await t.step.look()).toMatchObject({ is: "todo", line: KEYS_LINE });
    await t.step.do();
    expect(await t.step.look()).toMatchObject({ is: "owner" });
  });

  it("asks Resend to check a domain that is not verified, on every run", async () => {
    for (const status of ["not_started", "pending", "failed"] as const) {
      const t = await mail({ domains: [{ ...PENDING, status }], vercel: SET });
      expect(await t.step.look()).toMatchObject({ is: "owner" });
      await t.step.look();
      expect(t.called("domains", "verify")).toEqual([["d-1"]]);
    }
    const verified = await mail({ domains: [VERIFIED], vercel: SET });
    expect(await verified.step.look()).toEqual({ is: "done", detail: DOMAIN });
    expect(verified.called("domains", "verify")).toEqual([]);

    const live = await mail({ domains: [PENDING], vercel: SET, live: true });
    const state = await live.step.look();
    expect(state).toMatchObject({ is: "owner", where: `${DOMAIN}'s DNS` });
    expect((state as { what: string }).what).toContain(RECORD_LINES[1]);
    expect(live.called("domains", "verify")).toEqual([["d-1"]]);

    // A live app's missing keys and address are its owner's, and nothing is created.
    const lacking = await mail({
      domains: [PENDING],
      vercel: { production: { EMAIL_FROM: ADDRESS } },
      live: true,
    });
    const todo = await lacking.step.look();
    expect(todo).toMatchObject({ is: "todo" });
    expect(todo).not.toHaveProperty("live");
    const { byHand } = todo as { byHand: string };
    for (const line of [
      "Production has no RESEND_API_KEY",
      "Preview has no RESEND_API_KEY",
      "Preview has no EMAIL_FROM",
      BY_HAND,
      ...RECORD_LINES,
    ]) {
      expect(byHand).toContain(line);
    }
    expect(lacking.called("domains", "verify")).toEqual([["d-1"]]);
    expect(lacking.called("domains", "create")).toEqual([]);
    expect(lacking.called("api-keys", "create")).toEqual([]);
  });

  it("asks a live app nothing, and adds no domain for it", async () => {
    const unset = await mail({ live: true });
    const state = await unset.step.look();
    expect(state).toMatchObject({ is: "todo" });
    expect((state as { byHand: string }).byHand).toContain("Production has no EMAIL_FROM");
    expect((state as { byHand: string }).byHand).toContain(BY_HAND);
    expect(unset.questions).toEqual([]);
    expect(unset.calls).toEqual([]);

    const unknown = await mail({ vercel: SET, live: true });
    expect(await unknown.step.look()).toEqual({
      is: "owner",
      what: `It cannot send mail: Resend, as its tool is signed in here, has no domain ${DOMAIN}. ${BY_HAND} has how to add it.`,
    });
    expect(unknown.called("domains", "create")).toEqual([]);
  });

  it("takes a partly verified domain that lacks only records for receiving as one that can send", async () => {
    const receiving = { ...RECORDS[1], record: "Receiving", name: "mail" } as DnsRecord;
    const partly: Domain = {
      ...PENDING,
      status: "partially_verified",
      records: [receiving, RECORDS[2] as DnsRecord],
    };
    const t = await mail({ domains: [partly], vercel: SET });
    expect(await t.step.look()).toEqual({ is: "done", detail: DOMAIN });
    expect(t.called("domains", "verify")).toEqual([]);

    const sending = await mail({
      domains: [{ ...partly, records: [receiving, RECORDS[0] as DnsRecord] }],
      vercel: SET,
    });
    expect(await sending.step.look()).toMatchObject({ is: "owner" });
    expect(sending.called("domains", "verify")).toEqual([["d-1"]]);
  });

  it("says to run again when Resend has every record and has not finished", async () => {
    const t = await mail({ domains: [{ ...PENDING, records: [] }], vercel: SET });
    expect(await t.step.look()).toMatchObject({
      is: "owner",
      what: `It cannot send mail yet: Resend has not finished checking ${DOMAIN}. Run this again to see.`,
    });
  });
});
