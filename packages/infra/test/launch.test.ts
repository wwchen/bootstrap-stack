import type { LaunchPart, LaunchState, LaunchStep, LaunchTool, StackPackage } from "@wwchen/stack";
import { afterEach, describe, expect, it, vi } from "vitest";
import { launch } from "../src/launch/index.ts";
import type { Run } from "../src/launch/run.ts";
import { fakeContext } from "./helpers/context.ts";
import { appFolder } from "./helpers/launch.ts";

afterEach(() => vi.unstubAllGlobals());

const ok = (stdout: string) => ({ stdout, code: 0 });

/** Every tool, at a version no minimum is above, signed in as `you`. */
const signedIn = (command: string, args: string[]) => {
  if (args[0] === "--version") return ok("99.0.0");
  return command === "vercel" ? ok(JSON.stringify({ user: { username: "acme" } })) : ok("you\n");
};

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
      cwd: appFolder(),
      answer: signedIn,
      packages: [
        { name: "stack" },
        { name: "@wwchen/stack-infra" },
        brings("@wwchen/stack-db", { steps: [step("branches", { is: "done" })] }),
        { name: "@acme/billing" },
      ],
    });
    expect(await launch(ctx, [])).toBe(0);
    expect(out).toEqual([
      "my-app: infra, db, @acme/billing",
      "Signed in: GitHub you, Vercel acme",
      "Everything is in place.",
    ]);
    expect(err).toEqual([]);
  });

  it("ends with each thing left, then each note, and exits 1", async () => {
    const { ctx, out } = fakeContext({
      cwd: appFolder(),
      answer: signedIn,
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
    expect(await launch(ctx, [])).toBe(1);
    expect(out.slice(-3)).toEqual([
      "Still to do:",
      "  add these records:\n    TXT",
      "Preview has no STRIPE_KEY.",
    ]);
  });

  it("does not take a note for something left", async () => {
    const { ctx, out } = fakeContext({
      cwd: appFolder(),
      answer: signedIn,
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
    expect(await launch(ctx, [])).toBe(0);
    expect(out.at(-1)).toBe("Google's keys go in Vercel.");
  });

  it("names what is missing when it stops too", async () => {
    const { ctx, out } = fakeContext({
      cwd: appFolder(),
      answer: signedIn,
      packages: [
        brings("@wwchen/stack-notify", {
          steps: [
            step("mail", { is: "owner", what: "add these records" }),
            step("branches", { is: "todo", line: "make preview", byHand: "" }),
          ],
        }),
      ],
    });
    expect(await launch(ctx, [])).toBe(1);
    expect(out.filter((line) => line !== "").slice(-3)).toEqual([
      "Nothing was made. Run it again with --yes to go ahead.",
      "Still to do:",
      "  add these records",
    ]);
  });

  it("exits 1 when a step stops it", async () => {
    const { ctx, out } = fakeContext({
      cwd: appFolder(),
      answer: signedIn,
      packages: [
        brings("@wwchen/stack-db", {
          steps: [step("branches", { is: "todo", line: "make preview", byHand: "" })],
        }),
      ],
    });
    expect(await launch(ctx, [])).toBe(1);
    expect(out.at(-1)).toBe("Nothing was made. Run it again with --yes to go ahead.");
  });

  it("asks every package for its part before any tool runs, and runs each tool once", async () => {
    const started: string[] = [];
    const { ctx, calls, out } = fakeContext({
      cwd: appFolder(),
      answer: signedIn,
      packages: ["first", "second"].map((name) => ({
        name,
        launch: async () => {
          started.push(`${name} after ${calls.length} calls`);
          return { tools: [neon(name)] };
        },
      })),
    });
    expect(await launch(ctx, [])).toBe(0);
    expect(started).toEqual(["first after 0 calls", "second after 0 calls"]);
    expect(calls.filter((c) => c.args[0] === "--version").map((c) => c.command)).toEqual([
      "gh",
      "vercel",
      "neon",
    ]);
    expect(out[1]).toBe("Signed in: GitHub you, Vercel acme, first Mine");
  });

  it("exits 1 at a tool that is not ready, before any step looks", async () => {
    const look = vi.fn();
    const { ctx, out } = fakeContext({
      cwd: appFolder(),
      answer: () => ok("1.0.0"),
      packages: [brings("db", { steps: [{ ...step("branches", { is: "done" }), look }] })],
    });
    expect(await launch(ctx, [])).toBe(1);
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

  it("fetches and waits with what the process has when it is used", async () => {
    let run: Run | undefined;
    const { ctx } = fakeContext({
      cwd: appFolder(),
      answer: signedIn,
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
