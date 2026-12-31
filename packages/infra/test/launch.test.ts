import type { LaunchPart, LaunchState, LaunchStep, LaunchTool, StackPackage } from "@wwchen/stack";
import { afterEach, describe, expect, it, vi } from "vitest";
import { launch } from "../src/launch/index.ts";
import type { Run } from "../src/launch/run.ts";
import { fakeContext } from "./helpers/context.ts";
import {
  appFolder,
  liveEnding,
  RUNBOOK_AT,
  readyApp,
  siteUp,
  writeFiles,
} from "./helpers/launch.ts";

afterEach(() => vi.unstubAllGlobals());

const ok = (stdout: string) => ({ stdout, code: 0 });

const brings = (name: string, part: LaunchPart): StackPackage => ({
  name,
  launch: async () => part,
});
const step = (name: string, state: LaunchState): LaunchStep => ({
  name,
  when: "before-settings",
  look: async () => state,
  do: async () => undefined,
});
const neon = (service: string): LaunchTool => ({
  service,
  command: "neon",
  install: "npm install --global neonctl@latest",
  minimum: "9.23.0",
  signIn: ["login"],
  account: async () => "Mine",
});

describe("stack launch", () => {
  it("names the app, its packages and the accounts, and exits 0 when nothing is left", async () => {
    const { ctx, out, err } = fakeContext({
      ...readyApp(),
      packages: [
        { name: "stack" },
        { name: "@wwchen/stack-infra" },
        brings("@wwchen/stack-db", { steps: [step("branches", { is: "done" })] }),
        { name: "@acme/billing" },
      ],
    });
    expect(await launch(ctx, [], siteUp())).toBe(0);
    expect(out).toEqual([
      "my-app: infra, db, @acme/billing",
      "Signed in: GitHub you, Vercel acme",
      "Everything is in place.",
      ...liveEnding(),
    ]);
    expect(err).toEqual([]);
  });

  it("ends with each thing left, then each note, and exits 1", async () => {
    const { ctx, out } = fakeContext({
      ...readyApp(),
      packages: [
        {
          name: "@wwchen/stack-notify",
          launch: async (run) => {
            run.note("Preview has no STRIPE_KEY.");
            return { steps: [step("mail", { is: "owner", what: "add these records:\n  TXT" })] };
          },
        },
      ],
    });
    expect(await launch(ctx, [], siteUp())).toBe(1);
    expect(out.slice(-3)).toEqual([
      "Still to do:",
      "  add these records:\n    TXT",
      "Preview has no STRIPE_KEY.",
    ]);
  });

  it("does not take a note for something left", async () => {
    const { ctx, out } = fakeContext({
      ...readyApp(),
      packages: [
        {
          name: "@wwchen/stack-auth",
          launch: async (run) => {
            run.note("Google's keys go in Vercel.");
            return {};
          },
        },
      ],
    });
    expect(await launch(ctx, [], siteUp())).toBe(0);
    expect(out.at(-1)).toBe("Google's keys go in Vercel.");
  });

  it("names what is missing when it stops too", async () => {
    const { ctx, out } = fakeContext({
      ...readyApp({ live: false }),
      packages: [
        brings("@wwchen/stack-notify", {
          steps: [
            step("mail", { is: "owner", what: "add these records" }),
            step("branches", { is: "todo", line: "make preview", byHand: "" }),
          ],
        }),
      ],
    });
    expect(await launch(ctx, [], siteUp())).toBe(1);
    expect(out.filter((line) => line !== "").slice(-3)).toEqual([
      "Nothing was made. Run it again with --yes to go ahead.",
      "Still to do:",
      "  add these records",
    ]);
  });

  it("exits 1 when a step stops it", async () => {
    const { ctx, out } = fakeContext({
      ...readyApp({ live: false }),
      packages: [
        brings("@wwchen/stack-db", {
          steps: [step("branches", { is: "todo", line: "make preview", byHand: "" })],
        }),
      ],
    });
    expect(await launch(ctx, [], siteUp())).toBe(1);
    expect(out.at(-1)).toBe("Nothing was made. Run it again with --yes to go ahead.");
  });

  it("asks every package for its part before any tool runs, and runs each tool once", async () => {
    const started: string[] = [];
    const { ctx, calls, out } = fakeContext({
      ...readyApp(),
      answer: (command) => (command === "neon" ? ok("99.0.0") : undefined),
      packages: ["first", "second"].map((name) => ({
        name,
        launch: async () => {
          started.push(`${name} after ${calls.length} calls`);
          return { tools: [neon(name)] };
        },
      })),
    });
    expect(await launch(ctx, [], siteUp())).toBe(0);
    expect(started).toEqual(["first after 0 calls", "second after 0 calls"]);
    expect(calls.filter((c) => c.args[0] === "--version").map((c) => c.command)).toEqual([
      "gh",
      "vercel",
      "neon",
    ]);
    expect(out[1]).toBe("Signed in: GitHub you, Vercel acme, first Mine");
  });

  it("starts nothing with a variable that a package sets, whatever the shell has in it", async () => {
    const env = { PATH: "/bin", WIDGET_KEY: "another app's", OWN_KEY: "this app's" };
    const app = readyApp();
    writeFiles(app.cwd, { ".env.example": "OWN_KEY=\n" });
    const given: (string | undefined)[] = [];
    const { ctx, calls } = fakeContext({
      ...app,
      env,
      answer: (command) => (command === "pnpm" ? ok("") : undefined),
      packages: [
        {
          name: "first",
          launch: async (run) => ({
            steps: [
              {
                ...step("child", { is: "done" }),
                async look() {
                  given.push(run.given("WIDGET_KEY"));
                  await run.exec("pnpm", ["shell"]);
                  // What a caller puts in a child's environment is its own.
                  await run.exec("pnpm", ["own"], { env: { ...run.env, WIDGET_KEY: "its own" } });
                  return { is: "done" };
                },
              },
            ],
          }),
        },
        // The variable of one package is kept from the children of another.
        brings("second", {
          variables: [
            { name: "WIDGET_KEY", environments: ["production"], optional: true, value: "made" },
          ],
        }),
      ],
    });
    expect(await launch(ctx, [], siteUp())).toBe(0);
    const envOf = (args: string) => calls.find((c) => c.args.join(" ") === args)?.options?.env;
    expect(envOf("shell")).toEqual({
      PATH: "/bin",
      OWN_KEY: "this app's",
      GH_HOST: "github.com",
    });
    expect(envOf("own")).toMatchObject({ WIDGET_KEY: "its own" });
    expect(calls.filter((c) => c.options?.env?.WIDGET_KEY === "another app's")).toEqual([]);
    expect(given).toEqual(["another app's"]);
    expect(ctx.env).toEqual(env);
  });

  it("exits 1 at a tool that is not ready, before any step looks", async () => {
    const look = vi.fn();
    const { ctx, out } = fakeContext({
      cwd: appFolder(),
      answer: () => ok("1.0.0"),
      packages: [brings("db", { steps: [{ ...step("branches", { is: "done" }), look }] })],
    });
    expect(await launch(ctx, [], siteUp())).toBe(1);
    expect(out).toHaveLength(2);
    expect(look).not.toHaveBeenCalled();
  });

  it("ends with the one line when the owner ends the offer to sign in", async () => {
    const { ctx, out } = fakeContext({
      cwd: appFolder(),
      answer: (_, args) => (args[0] === "--version" ? ok("99.0.0") : { stdout: "", code: 1 }),
    });
    ctx.ask = async () => {
      throw new Error("Stopped: nothing more was done.");
    };
    await expect(launch(ctx, [])).rejects.toThrow("Stopped: nothing more was done.");
    expect(out).toEqual([]);
  });

  it("says what it wants of next.config.app.ts when that cannot be loaded", async () => {
    const { ctx, calls } = fakeContext({ cwd: appFolder() });
    ctx.importApp = async () => {
      throw new SyntaxError("Unexpected token '}'");
    };
    await expect(launch(ctx, [], siteUp())).rejects.toThrow(
      /^next\.config\.app\.ts, which `stack launch` reads for basePath, cannot be loaded: Unexpected token '}'$/,
    );
    expect(calls).toEqual([]);
  });

  it("fetches and waits with what the process has when it is used", async () => {
    let run: Run | undefined;
    const { ctx } = fakeContext({
      ...readyApp(),
      packages: [
        {
          name: "db",
          launch: async (given) => {
            run = given as Run;
            return {};
          },
        },
      ],
    });
    vi.stubGlobal("fetch", siteUp().fetch);
    await launch(ctx, []);
    const fetched = vi.fn(async () => new Response("up"));
    vi.stubGlobal("fetch", fetched);
    const waited = vi.fn((done: () => void) => done());
    vi.stubGlobal("setTimeout", waited);
    const init = { redirect: "manual" as const };
    expect(await (await run?.fetch("https://my-app.vercel.app", init))?.text()).toBe("up");
    await run?.wait(5000);
    expect(fetched).toHaveBeenCalledWith("https://my-app.vercel.app", init);
    expect(waited).toHaveBeenCalledWith(expect.any(Function), 5000);
  });
});

describe("the runbook's address", () => {
  const NAMED = "add a database: docs/runbook.md §2.";
  const throwing = async () => {
    throw new Error(NAMED);
  };
  const make: LaunchState = { is: "todo", line: "make preview", byHand: "", live: true };

  /** A run with one package's part, and what is typed in it; `launch` replaces how the part is made. */
  function run(part: LaunchPart, typed?: string[], launchPart?: StackPackage["launch"]) {
    const { cwd, on } = readyApp({ typed });
    const { ctx, out, err } = fakeContext({
      cwd,
      on,
      packages: [{ ...brings("db", part), ...(launchPart && { launch: launchPart }) }],
    });
    return { out, err, ctx, code: () => launch(ctx, [], siteUp()) };
  }

  it.each<[string, LaunchStep, string[]?]>([
    ["what is left to do", step("db", { is: "owner", what: NAMED })],
    ["a look that stops it before its list", { ...step("db", make), look: throwing }],
    ["a step that fails", { ...step("db", make), do: throwing }, ["y"]],
    ["a list that is not agreed to", step("db", { ...make, line: NAMED }), ["n"]],
  ])("ends the run, once, after %s", async (_, given, typed) => {
    const { out, code } = run(
      { steps: [given, step("again", { is: "owner", what: NAMED })] },
      typed,
    );
    expect(await code()).toBe(1);
    expect(out.join("\n")).toContain(NAMED);
    expect(out.at(-1)).toBe(RUNBOOK_AT);
    expect(out.filter((line) => line.includes(RUNBOOK_AT))).toHaveLength(1);
  });

  it("ends a run that has nothing left, after a note", async () => {
    const { out, code } = run({}, undefined, async (given) => {
      given.note(NAMED);
      return {};
    });
    expect(await code()).toBe(0);
    expect(out.slice(-2)).toEqual([NAMED, RUNBOOK_AT]);
  });

  it("ends a run its owner stops at a question that names it", async () => {
    const { ctx, out, code } = run({}, undefined, async (given) => {
      const look = async (): Promise<LaunchState> => {
        await given.answer({ question: NAMED, option: "region" });
        return { is: "done" };
      };
      return { steps: [{ ...step("db", make), look }] };
    });
    ctx.ask = async () => {
      throw new Error("Stopped: nothing more was done.");
    };
    expect(await code()).toBe(1);
    expect(out.slice(-2)).toEqual(["Stopped: nothing more was done.", RUNBOOK_AT]);
  });

  it("ends the message of an error that ends the run, which the CLI prints", async () => {
    const { out, err, code } = run({}, undefined, throwing);
    await expect(code()).rejects.toThrow(new Error(`${NAMED}\n${RUNBOOK_AT}`));
    expect([...out, ...err]).toEqual([]);
  });

  it("is not in a run that names the runbook nowhere", async () => {
    const { out, code } = run({ steps: [step("db", { is: "owner", what: "add these" })] });
    expect(await code()).toBe(1);
    expect(out.join("\n")).not.toContain("runbook");
  });
});
