import type { LaunchOwner, LaunchState, LaunchStep } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
import { Unanswered, Undecided } from "../src/launch/run.ts";
import { orderSteps, runSteps } from "../src/launch/steps.ts";
import { fakeRun } from "./helpers/launch.ts";

const GO_AHEAD = "Go ahead? [y/N] ";
const WENT_LIVE =
  "  !    This app went live while this run waited: its settings are left as they are, and this run deploys nothing itself.";
const done: LaunchState = { is: "done" };
const todo = (name: string, more: { live?: true } = {}): LaunchState => ({
  is: "todo",
  line: `make the ${name}`,
  byHand: `There is no ${name}: make one.`,
  ...more,
});
const owner = (what: string, more: Partial<LaunchOwner> = {}): LaunchOwner => ({
  is: "owner",
  what,
  ...more,
});

/** Steps over a table of what each would find: a step's `do` makes its state "done", unless `onDo` does something else. */
async function table(opts: Parameters<typeof fakeRun>[0] & { live?: boolean } = {}) {
  const { live = false, ...rest } = opts;
  const fake = await fakeRun(rest);
  const world = {
    live,
    states: {} as Record<string, LaunchState>,
    did: [] as string[],
    /** What has changed at Vercel since the run last read it. */
    unread: undefined as (() => void) | undefined,
    reads: 0,
  };
  const { run } = fake;
  Object.defineProperty(run, "live", { get: () => world.live });
  run.refresh = async () => {
    world.reads += 1;
    world.unread?.();
    world.unread = undefined;
  };
  /** Has `change` happen at Vercel while the owner is at the question that holds `text`. */
  const during = (text: string, change: () => void) => {
    const { ask } = run;
    run.ask = (question, options) => {
      if (question.includes(text)) world.unread = change;
      return ask(question, options);
    };
  };
  const step = (
    name: string,
    row: {
      state?: LaunchState;
      /** Its `todo` is one a live app may still do. */
      live?: true;
      onDo?: () => LaunchOwner | undefined | Promise<undefined>;
      look?: () => Promise<LaunchState>;
    } = {},
  ): LaunchStep => {
    world.states[name] = row.state ?? todo(name, row.live ? { live: true } : {});
    return {
      name,
      when: "before-settings",
      look: row.look ?? (async () => world.states[name] as LaunchState),
      do: async () => {
        world.did.push(name);
        if (row.onDo) return row.onDo();
        world.states[name] = done;
        return undefined;
      },
    };
  };
  const questions = () => fake.asked.map((a) => a.question.trimStart());
  const printed = () => fake.out.filter((line) => line !== "");
  return { ...fake, world, during, step, questions, printed };
}

describe("orderSteps", () => {
  it("puts the steps in order, those that ask first", () => {
    const step = (name: string, when: LaunchStep["when"], asks?: true): LaunchStep => ({
      name,
      when,
      ...(asks ? { asks } : {}),
      look: async () => done,
      do: async () => undefined,
    });
    const parts = [
      step("database", "before-settings"),
      step("first admin", "after-deploy"),
      step("mail", "before-settings"),
      step("Google's keys", "before-settings", true),
    ];
    const own = {
      repository: step("repository", "after-deploy"),
      deploy: step("deploy", "after-deploy"),
      settings: step("settings", "before-settings"),
      project: step("project", "before-settings"),
    };
    const names = (steps: LaunchStep[]) => steps.map((s) => s.name);
    expect(names(orderSteps(parts, own))).toEqual([
      "project",
      "Google's keys",
      "database",
      "mail",
      "settings",
      "deploy",
      "first admin",
      "repository",
    ]);
    expect(names(orderSteps(parts, {}))).toEqual([
      "Google's keys",
      "database",
      "mail",
      "first admin",
    ]);
  });
});

describe("runSteps", () => {
  it("lists what it will do and makes nothing until yes", async () => {
    const t = await table({
      typed: ["y"],
      env: { NEON_PROJECT_ID: "prj", GOOGLE_CLIENT_ID: "id" },
    });
    t.run.given("NEON_PROJECT_ID");
    t.run.given("GOOGLE_CLIENT_ID");
    const steps = [t.step("project"), t.step("database", { state: done }), t.step("mail")];
    const ask = t.run.ask;
    t.run.ask = (question, options) => {
      expect(t.world.did).toEqual([]);
      expect(t.printed().join("\n")).toBe(
        [
          "I will",
          "  1. make the project",
          "  2. make the mail",
          "Taken from your environment: NEON_PROJECT_ID, GOOGLE_CLIENT_ID",
        ].join("\n"),
      );
      return ask(question, options);
    };
    expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
    expect(t.questions()).toEqual([GO_AHEAD]);
    expect(t.world.did).toEqual(["project", "mail"]);
  });

  it.each([
    ["on no", "no", "Nothing was made."],
    ["on Enter", "", "Nothing was made."],
    ["on another word", "yep", "Nothing was made."],
    ["with no terminal", undefined, "Nothing was made. Run it again with --yes to go ahead."],
  ])("makes nothing on no, on Enter, or with no terminal: %s", async (_, line, last) => {
    const t = await table(line === undefined ? {} : { typed: [line] });
    expect(await runSteps(t.run, [t.step("project")])).toEqual({ stopped: true, left: [] });
    expect(t.world.did).toEqual([]);
    expect(t.printed().at(-1)).toBe(last);
  });

  it.each([["y"], ["yes"], [" Y "]])("goes ahead on %j", async (line) => {
    const t = await table({ typed: [line] });
    expect((await runSteps(t.run, [t.step("project")])).stopped).toBe(false);
    expect(t.world.did).toEqual(["project"]);
  });

  it("goes ahead with --yes, and still says what it will do", async () => {
    const t = await table({ args: ["--yes"], typed: [] });
    expect((await runSteps(t.run, [t.step("project")])).stopped).toBe(false);
    expect(t.printed()).toEqual(["I will", "  1. make the project", "  ✓ 1  project"]);
  });

  it("names every answer it still needs, and makes nothing", async () => {
    const t = await table({ args: ["--yes"] });
    const needs = (name: string, option: string) =>
      t.step(name, { look: () => Promise.reject(new Unanswered(option)) });
    const steps = [
      t.step("project"),
      needs("mail", "--mail-from"),
      needs("keys", "--mail-from"),
      needs("first admin", "--admin"),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: true, left: [] });
    expect(t.printed()).toEqual(["This run needs:", "  --mail-from", "  --admin"]);
    expect(t.world.did).toEqual([]);
  });

  it("looks no further than an answer that decides what the rest needs", async () => {
    const t = await table({ args: ["--yes"] });
    const needs = (name: string, error: Error) =>
      t.step(name, { look: () => Promise.reject(error) });
    const steps = [
      needs("tools", new Unanswered("--team")),
      needs("project", new Undecided("--project")),
      needs("mail", new Unanswered("--mail-from")),
      needs("database", new Error("never reached")),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: true, left: [] });
    expect(t.printed()).toEqual(["This run needs:", "  --team", "  --project"]);
  });

  it("stops at a look that fails, naming the step", async () => {
    const t = await table({ args: ["--yes"] });
    const steps = [
      t.step("project"),
      t.step("database", { look: () => Promise.reject(new Error("two hosts")) }),
      t.step("mail", { look: () => Promise.reject(new Error("never reached")) }),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: true, left: [] });
    expect(t.printed()).toEqual(["database: two hosts"]);
    expect(t.world.did).toEqual([]);
  });

  // The step that was passed over may be why the later look failed.
  it("names the answers it still needs when another look fails", async () => {
    const t = await table({ args: ["--yes"] });
    const fails = (name: string, error: Error) =>
      t.step(name, { look: () => Promise.reject(error) });
    const steps = [
      fails("project", new Unanswered("--team")),
      fails("mail", new Unanswered("--mail-from")),
      fails("database", new Error("no project to read")),
      fails("first admin", new Unanswered("--admin")),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: true, left: [] });
    expect(t.printed()).toEqual([
      "This run needs:",
      "  --team",
      "  --mail-from",
      "database: no project to read",
    ]);
  });

  it.each([
    ["with no terminal", {}],
    ["on no", { typed: ["n"] }],
  ])("names what a live app lacks when nobody says yes: %s", async (_, opts) => {
    const t = await table({ live: true, ...opts });
    const steps = [
      t.step("project", { state: done }),
      t.step("settings"),
      t.step("mail", { state: owner("add these records.", { pause: true }) }),
      t.step("repository", { live: true }),
    ];
    expect(await runSteps(t.run, steps)).toEqual({
      stopped: true,
      left: ["There is no settings: make one.", "add these records."],
    });
    expect(t.world.did).toEqual([]);
    expect(t.printed().slice(0, 2)).toEqual(["I will", "  1. make the repository"]);
  });

  it("does the steps in order and ticks each once it is there", async () => {
    const t = await table({ typed: ["y"] });
    const steps = [
      t.step("project", {
        onDo: () => {
          t.world.states.project = { is: "done", detail: "my-app" };
        },
      }),
      t.step("database", {
        onDo: () => {
          expect(t.printed().at(-1)).toBe("  ✓ 1  my-app");
          t.world.states.database = done;
        },
      }),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
    expect(t.printed().slice(-2)).toEqual(["  ✓ 1  my-app", "  ✓ 2  database"]);
    expect(t.printed()).not.toContain("Everything is in place.");
  });

  it("looks again at a step an earlier one may have changed", async () => {
    const t = await table({ typed: ["y"] });
    const steps = [
      t.step("project", {
        onDo: () => {
          t.world.states = { ...t.world.states, project: done, settings: todo("settings") };
          t.world.states.mail = { is: "done", detail: "came with the project" };
        },
      }),
      t.step("settings", { state: done }),
      t.step("mail"),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
    expect(t.world.did).toEqual(["project", "settings"]);
    // The step that was not on the list has no number, and is named before it is done.
    expect(t.printed().slice(-4)).toEqual([
      "  ✓ 1  project",
      "  +    I will also make the settings",
      "  ✓    settings",
      "  ✓ 2  came with the project",
    ]);
  });

  it("stops at the step that fails, and does none after it", async () => {
    const t = await table({ typed: ["y"] });
    const steps = [
      t.step("project"),
      t.step("database", {
        onDo: () => {
          throw new Error("neon projects create failed (exit 1).");
        },
      }),
      t.step("mail"),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: true, left: [] });
    expect(t.world.did).toEqual(["project", "database"]);
    expect(t.printed().slice(-2)).toEqual([
      "  ✗ 2  database: neon projects create failed (exit 1).",
      "Run this again to carry on from here.",
    ]);
  });

  it.each([
    [
      "it fails",
      () => {
        throw new Error("exit 1");
      },
    ],
    ["it changed nothing", () => undefined],
  ])("names once each what is missing around the step that stops it: %s", async (_, onDo) => {
    const t = await table({ live: true, typed: ["y"] });
    const steps = [
      t.step("settings"),
      t.step("first admin", { live: true, onDo }),
      t.step("project", { state: done }),
      t.step("mail", { state: owner("add these records.") }),
      t.step("keys", { state: owner("add these records.") }),
      t.step("branches"),
      // On the list, so running again does it.
      t.step("repository", { live: true }),
    ];
    expect(await runSteps(t.run, steps)).toEqual({
      stopped: true,
      left: [
        "There is no settings: make one.",
        "add these records.",
        "There is no branches: make one.",
      ],
    });
    expect(t.world.did).toEqual(["first admin"]);
  });

  it("names the answer a step turned out to need", async () => {
    const t = await table({ args: ["--yes"] });
    const admin = t.step("first admin", {
      onDo: () => {
        throw new Unanswered("--admin");
      },
    });
    expect((await runSteps(t.run, [admin])).stopped).toBe(true);
    expect(t.printed().at(-2)).toBe("  ✗ 1  first admin: this run needs --admin");
  });

  it("stops when a step ran and changed nothing", async () => {
    const t = await table({ typed: ["y"] });
    const steps = [t.step("project", { onDo: () => undefined }), t.step("mail")];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: true, left: [] });
    expect(t.world.did).toEqual(["project"]);
    expect(t.printed().at(-1)).toBe(
      '  ✗ 1  project: it ran, and "make the project" is still to do.',
    );
  });

  it("waits for the owner, looks again, and does the step again", async () => {
    const t = await table({ typed: ["y", "", ""] });
    const steps = [
      t.step("project"),
      t.step("repository", {
        onDo: () => {
          // Vercel sees the repository from the third try on.
          if (t.world.did.length < 4) {
            return owner("let Vercel see\nthe repository.", { where: "https://…", pause: true });
          }
          t.world.states.repository = { is: "done", detail: "you/my-app" };
        },
      }),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
    expect(t.world.did).toEqual(["project", "repository", "repository", "repository"]);
    const waiting = "  ! 2  Only you can: let Vercel see\n       the repository.\n       https://…";
    expect(t.printed().slice(-3)).toEqual([waiting, waiting, "  ✓ 2  you/my-app"]);
    expect(t.asked.at(-1)?.question).toBe("       Press Enter when it's done, or s to skip. ");
  });

  it("handles in its place in the order what only the owner can do from the start", async () => {
    const t = await table({ typed: ["y", ""] });
    const printedBefore: string[] = [];
    const preview = owner("remove the preview branch.", { pause: true });
    const steps = [
      t.step("project"),
      t.step("branches", {
        state: preview,
        onDo: () => {
          printedBefore.push(...t.printed());
          t.world.states.branches = done;
        },
      }),
      t.step("mail", {
        onDo: () => {
          t.world.states.mail = done;
        },
      }),
    ];
    const ask = t.run.ask;
    t.run.ask = async (question, options) => {
      if (question.includes("Press Enter")) {
        expect(t.world.did).toEqual(["project"]);
        t.world.states.branches = todo("branches");
      }
      return ask(question, options);
    };
    expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
    expect(printedBefore.at(-1)).toBe("  +    I will also make the branches");
    expect(t.printed()).toEqual([
      "I will",
      "  1. make the project",
      "  2. make the mail",
      "  ✓ 1  project",
      "  !    Only you can: remove the preview branch.",
      "  +    I will also make the branches",
      "  ✓    branches",
      "  ✓ 2  mail",
    ]);
  });

  // The one yes covers what was listed; with nothing on the list, nobody has said it yet.
  it("asks for the yes before it makes what the owner made possible, when nobody was asked", async () => {
    const t = await table({ typed: ["", "n"] });
    const branches = t.step("branches", { state: owner("remove it.", { pause: true }) });
    branches.look = async () =>
      t.asked.length === 0 ? owner("remove it.", { pause: true }) : todo("branches");
    const mail = t.step("mail", { state: owner("add these records.") });
    expect(await runSteps(t.run, [branches, mail])).toEqual({
      stopped: true,
      left: ["add these records."],
    });
    expect(t.questions()).toEqual([expect.stringMatching(/^Press Enter/), GO_AHEAD]);
    expect(t.world.did).toEqual([]);
    expect(t.printed().at(-1)).toBe("Nothing was made.");
  });

  it("lists once what that yes was given for", async () => {
    const t = await table({ typed: ["", "y"] });
    const branches = t.step("branches", { state: owner("remove it.", { pause: true }) });
    const ask = t.run.ask;
    t.run.ask = async (question, options) => {
      if (question.includes("Press Enter")) t.world.states.branches = todo("branches");
      return ask(question, options);
    };
    expect(await runSteps(t.run, [branches])).toEqual({ stopped: false, left: [] });
    expect(t.printed()).toEqual([
      "  !    Only you can: remove it.",
      "I will",
      "  1. make the branches",
      "  ✓    branches",
    ]);
  });

  it("names a step that was not on the list once, however often it does it", async () => {
    const t = await table({ typed: ["y", ""] });
    const steps = [
      t.step("project", {
        onDo: () => {
          t.world.states.project = done;
          t.world.states.repository = todo("repository");
        },
      }),
      t.step("repository", {
        state: done,
        onDo: () => {
          if (t.world.did.length === 2) return owner("let Vercel see it.", { pause: true });
          t.world.states.repository = done;
        },
      }),
    ];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
    expect(t.world.did).toEqual(["project", "repository", "repository"]);
    expect(t.printed().slice(-4)).toEqual([
      "  ✓ 1  project",
      "  +    I will also make the repository",
      "  !    Only you can: let Vercel see it.",
      "  ✓    repository",
    ]);
  });

  it("does not name what the owner has done when a later step stops it", async () => {
    const t = await table({ typed: ["y", ""] });
    const steps = [
      t.step("branches", { state: owner("remove preview.", { pause: true }) }),
      t.step("mail", {
        onDo: () => {
          throw new Error("exit 1");
        },
      }),
    ];
    const ask = t.run.ask;
    t.run.ask = async (question, options) => {
      if (question.includes("Press Enter")) t.world.states.branches = done;
      return ask(question, options);
    };
    expect(await runSteps(t.run, steps)).toEqual({ stopped: true, left: [] });
    expect(t.world.did).toEqual(["mail"]);
  });

  it("goes on when the owner skips", async () => {
    const t = await table({ typed: ["y", "s"] });
    const steps = [
      t.step("repository", {
        onDo: () => owner("let Vercel see the repository.", { pause: true }),
      }),
      t.step("mail"),
    ];
    expect(await runSteps(t.run, steps)).toEqual({
      stopped: false,
      left: ["let Vercel see the repository."],
    });
    expect(t.world.did).toEqual(["repository", "mail"]);
  });

  it.each([
    ["without a pause", { typed: ["y"] }, {}],
    ["with no terminal", { args: ["--yes"] }, { pause: true as const }],
  ])("leaves at once what only the owner can do, and goes on: %s", async (_, opts, more) => {
    const t = await table(opts);
    const steps = [
      t.step("domain", { onDo: () => owner("add these records.", more) }),
      t.step("branches", { state: owner("remove preview.", more) }),
      t.step("mail"),
    ];
    expect(await runSteps(t.run, steps)).toEqual({
      stopped: false,
      left: ["add these records.", "remove preview."],
    });
    expect(t.world.did).toEqual(["domain", "mail"]);
    expect(t.asked.filter((a) => a.question.includes("Press Enter"))).toEqual([]);
  });

  it("on a live app does only what is still allowed, and names the rest", async () => {
    const t = await table({ live: true, typed: ["y"] });
    const steps = [
      t.step("project", { state: done }),
      t.step("branches", { state: owner("remove preview.", { where: "Neon", pause: true }) }),
      t.step("settings"),
      t.step("repository", { live: true }),
    ];
    expect(await runSteps(t.run, steps)).toEqual({
      stopped: false,
      left: ["remove preview.", "There is no settings: make one."],
    });
    expect(t.world.did).toEqual(["repository"]);
    expect(t.questions()).toEqual([GO_AHEAD]);
    expect(t.printed()).toEqual([
      "I will",
      "  1. make the repository",
      "  !    Only you can: remove preview.\n       Neon",
      "  ✓ 1  repository",
    ]);
  });

  it("on a live app waits for the owner in a step it is doing", async () => {
    const t = await table({ live: true, typed: ["y", ""] });
    const repository = t.step("repository", {
      live: true,
      onDo: () => {
        if (t.world.did.length > 1) t.world.states.repository = done;
        else return owner("let Vercel see it.", { pause: true });
      },
    });
    expect(await runSteps(t.run, [repository])).toEqual({ stopped: false, left: [] });
    expect(t.world.did).toEqual(["repository", "repository"]);
  });

  it("on a live app with nothing it may do, asks nothing", async () => {
    const t = await table({ live: true, typed: [] });
    expect(await runSteps(t.run, [t.step("settings"), t.step("mail")])).toEqual({
      stopped: false,
      left: ["There is no settings: make one.", "There is no mail: make one."],
    });
    expect(t.world.did).toEqual([]);
    expect(t.printed()).toEqual([]);
  });

  it("does no step that a live app may not once production has run, though it was listed", async () => {
    const t = await table({ typed: ["y", ""] });
    const steps = [
      t.step("deploy", {
        onDo: () => {
          t.world.live = true;
          t.world.states.deploy = done;
        },
      }),
      t.step("settings"),
      t.step("repository", {
        live: true,
        onDo: () => {
          if (t.world.did.length > 2) t.world.states.repository = done;
          else return owner("let Vercel see it.", { pause: true });
        },
      }),
    ];
    expect(await runSteps(t.run, steps)).toEqual({
      stopped: false,
      left: ["There is no settings: make one."],
    });
    expect(t.world.did).toEqual(["deploy", "repository", "repository"]);
  });

  it("still waits for the owner of an app this run took live", async () => {
    const t = await table({ typed: ["y", ""] });
    const steps = [
      t.step("deploy", {
        onDo: () => {
          t.world.live = true;
          t.world.states.deploy = done;
        },
      }),
      t.step("repository", { state: owner("let Vercel see it.", { pause: true }) }),
    ];
    const ask = t.run.ask;
    t.run.ask = async (question, options) => {
      if (question.includes("Press Enter")) t.world.states.repository = done;
      return ask(question, options);
    };
    expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
    expect(t.questions()).toEqual([GO_AHEAD, expect.stringMatching(/^Press Enter/)]);
    expect(t.printed()).not.toContain(WENT_LIVE);
    expect(t.printed().at(-1)).toBe("  ✓    repository");
  });

  describe("after a wait, which can take an hour", () => {
    it("does for an app that went live during the yes only what a live app may have done", async () => {
      const t = await table({ typed: ["y"] });
      const steps = [
        t.step("project", { state: done }),
        t.step("database"),
        t.step("mail"),
        t.step("repository", { live: true }),
      ];
      t.during("Go ahead?", () => {
        t.world.live = true;
      });
      expect(await runSteps(t.run, steps)).toEqual({
        stopped: false,
        left: ["There is no database: make one.", "There is no mail: make one."],
      });
      expect(t.world.did).toEqual(["repository"]);
      expect(t.questions()).toEqual([GO_AHEAD]);
      expect(t.world.reads).toBe(1);
      expect(t.printed().slice(-2)).toEqual([WENT_LIVE, "  ✓ 3  repository"]);
    });

    it("does nothing that was done during the yes", async () => {
      const t = await table({ typed: ["y"] });
      const steps = [t.step("database"), t.step("mail")];
      t.during("Go ahead?", () => {
        t.world.states.database = { is: "done", detail: "another hand's" };
      });
      expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
      expect(t.world.did).toEqual(["mail"]);
      expect(t.printed().slice(-2)).toEqual(["  ✓ 1  another hand's", "  ✓ 2  mail"]);
    });

    it.each([
      ["when it is done", "", []],
      ["when it is skipped", "s", ["remove preview."]],
    ])(
      "makes nothing for an app that went live while its owner was waited for: %s",
      async (_, typed, skipped) => {
        const t = await table({ typed: ["y", typed] });
        const steps = [
          t.step("project"),
          t.step("branches", { state: owner("remove preview.", { pause: true }) }),
          t.step("mail"),
        ];
        t.during("Press Enter", () => {
          t.world.live = true;
          t.world.states.branches = done;
        });
        expect(await runSteps(t.run, steps)).toEqual({
          stopped: false,
          left: [...skipped, "There is no mail: make one."],
        });
        expect(t.world.did).toEqual(["project"]);
        // Once after the yes, and once after the wait.
        expect(t.world.reads).toBe(2);
      },
    );

    it("makes nothing for an app that went live during a yes that was asked for later", async () => {
      const t = await table({ typed: ["", "y"] });
      const steps = [
        t.step("branches", { state: owner("remove preview.", { pause: true }) }),
        t.step("mail", { state: done }),
      ];
      t.during("Press Enter", () => {
        t.world.states.branches = todo("branches");
      });
      t.during("Go ahead?", () => {
        t.world.live = true;
      });
      expect(await runSteps(t.run, steps)).toEqual({
        stopped: false,
        left: ["There is no branches: make one."],
      });
      expect(t.world.did).toEqual([]);
    });

    it("makes nothing for an app that went live while its owner answered a step", async () => {
      const t = await table({ typed: ["y", "an id"] });
      const keys = t.step("keys", {
        onDo: async () => {
          await t.run.answer({ question: "Its client ID:", option: "client-id" });
          t.world.states.keys = done;
          return undefined;
        },
      });
      t.during("Its client ID", () => {
        t.world.live = true;
      });
      expect(await runSteps(t.run, [keys, t.step("database")])).toEqual({
        stopped: false,
        left: ["There is no database: make one."],
      });
      expect(t.world.did).toEqual(["keys"]);
    });

    it.each([
      ["itself", {}, ["project"], ["There is no database: make one."]],
      [
        "and it is one a live app may still do",
        { live: true as const },
        ["project", "database"],
        [],
      ],
    ])(
      "makes nothing for an app that went live while a look asked its owner something: %s",
      async (_, more, did, left) => {
        const t = await table({ typed: ["y", "p-1"] });
        const steps = [
          t.step("project"),
          t.step("database", {
            look: async () => {
              if (t.world.did.length > 0) {
                await t.run.answer({
                  question: "Which Neon project is it?",
                  option: "neon-project",
                });
              }
              return t.world.states.database === done ? done : todo("database", more);
            },
          }),
          t.step("mail"),
        ];
        t.during("Which Neon project is it?", () => {
          t.world.live = true;
        });
        expect(await runSteps(t.run, steps)).toEqual({
          stopped: false,
          left: [...left, "There is no mail: make one."],
        });
        expect(t.world.did).toEqual(did);
        expect(t.printed().filter((line) => line === WENT_LIVE)).toHaveLength(1);
      },
    );

    it("reads Vercel again only when its owner was asked something", async () => {
      const t = await table({ args: ["--yes"], typed: [] });
      expect(await runSteps(t.run, [t.step("project")])).toEqual({ stopped: false, left: [] });
      expect(t.world.reads).toBe(0);
      const asked = await table({ args: ["--yes"], typed: ["a@example.com"] });
      const mail = asked.step("mail");
      const { look } = mail;
      mail.look = async () => {
        await asked.run.answer({ question: "Send mail from?", option: "mail-from" });
        return look();
      };
      expect(await runSteps(asked.run, [mail])).toEqual({ stopped: false, left: [] });
      expect(asked.world.reads).toBe(1);
    });

    it("shows what a listed step has become before it does it, and asks for no other yes", async () => {
      const t = await table({ typed: ["y"] });
      const steps = [
        t.step("database", {
          onDo: () => {
            expect(t.printed().at(-1)).toBe("  + 1  I will now link the other database");
            t.world.states.database = done;
          },
        }),
        t.step("mail"),
      ];
      t.during("Go ahead?", () => {
        t.world.states.database = { is: "todo", line: "link the other database", byHand: "" };
      });
      expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
      expect(t.questions()).toEqual([GO_AHEAD]);
      expect(t.printed().slice(-3)).toEqual([
        "  + 1  I will now link the other database",
        "  ✓ 1  database",
        "  ✓ 2  mail",
      ]);
    });

    it("takes an app that a look finds linked to a live project for one that went live", async () => {
      const t = await table({ typed: ["y"] });
      const steps = [
        t.step("project", {
          look: async () => {
            if (t.asked.length === 0) return todo("project");
            t.world.live = true;
            return done;
          },
        }),
        t.step("branches", { state: owner("remove preview.", { pause: true }) }),
      ];
      expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: ["remove preview."] });
      expect(t.questions()).toEqual([GO_AHEAD]);
      expect(t.printed().slice(-3)).toEqual([
        WENT_LIVE,
        "  ✓ 1  project",
        "  !    Only you can: remove preview.",
      ]);
    });

    it("does not wait for the owner of an app that went live during the yes", async () => {
      const t = await table({ typed: ["y"] });
      const steps = [
        t.step("project"),
        t.step("branches", { state: owner("remove preview.", { pause: true }) }),
      ];
      t.during("Go ahead?", () => {
        t.world.live = true;
      });
      expect(await runSteps(t.run, steps)).toEqual({
        stopped: false,
        left: ["There is no project: make one.", "remove preview."],
      });
      expect(t.questions()).toEqual([GO_AHEAD]);
    });

    it("stops when Vercel cannot be read again", async () => {
      const t = await table({ typed: ["y"] });
      t.during("Go ahead?", () => {
        throw new Error("vercel api /v9/projects/prj_1 failed (exit 1).");
      });
      expect(await runSteps(t.run, [t.step("database")])).toEqual({ stopped: true, left: [] });
      expect(t.world.did).toEqual([]);
      expect(t.printed().slice(-2)).toEqual([
        "  ✗ 1  database: vercel api /v9/projects/prj_1 failed (exit 1).",
        "Run this again to carry on from here.",
      ]);
    });
  });

  it("says everything is in place when nothing is left", async () => {
    const t = await table({ typed: [] });
    const steps = [t.step("project", { state: done }), t.step("mail", { state: done })];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: false, left: [] });
    expect(t.printed()).toEqual(["Everything is in place."]);
    expect(t.world.reads).toBe(0);
  });

  it.each([
    ["at the yes", 0, []],
    ["while it waits", 1, ["repository"]],
  ])("stops with one line when the owner ends a question: %s", async (_, answered, did) => {
    const t = await table();
    let questions = 0;
    t.ctx.ask = async () => {
      questions += 1;
      if (questions > answered) throw new Error("Stopped: nothing more was done.");
      return "y";
    };
    const steps = [t.step("repository", { onDo: () => owner("look.", { pause: true }) })];
    expect(await runSteps(t.run, steps)).toEqual({ stopped: true, left: [] });
    expect(t.world.did).toEqual(did);
    expect(t.printed().at(-1)).toBe("Stopped: nothing more was done.");
    expect(t.printed().join("\n")).not.toContain("✗");
  });

  it("stops with one line when the owner ends a question a step asks", async () => {
    const t = await table();
    t.ctx.ask = async () => {
      throw new Error("Stopped: nothing more was done.");
    };
    const mail = t.step("mail", {
      look: async () => {
        await t.run.answer({ question: "Send mail from?", option: "mail-from" });
        return done;
      },
    });
    expect(await runSteps(t.run, [mail])).toEqual({ stopped: true, left: [] });
    expect(t.printed()).toEqual(["Stopped: nothing more was done."]);
  });
});
