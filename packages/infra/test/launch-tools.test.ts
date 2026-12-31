import type { LaunchTool } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
import { OTHER_APPS_VARIABLES } from "../src/launch/run.ts";
import { checkTools, infraTools } from "../src/launch/tools.ts";
import { fakeRun } from "./helpers/launch.ts";

const neon: LaunchTool = {
  service: "Neon",
  command: "neon",
  install: "npm install --global neonctl@latest",
  minimum: "9.23.0",
  signIn: ["login"],
  account: async (exec) => {
    const { stdout, code } = await exec("neon", ["me"], { quiet: true });
    return code === 0 ? stdout : undefined;
  },
};
const resend: LaunchTool = {
  service: "Resend",
  command: "resend",
  install: "npm install --global resend-cli@latest",
  minimum: "2.36.0",
  signIn: ["login"],
  account: async () => "",
};

const ok = (stdout: string) => ({ stdout, code: 0 });
const missing = (command: string) =>
  Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" });

/** Answers as a `neon` of `version`, signed in once `neon login` has run (from the start with `signedIn`). */
function neonTool({ version = "9.23.0", signedIn = false, login = 0 } = {}) {
  let account = signedIn;
  return (command: string, args: string[]) => {
    if (command !== "neon") return ok("99.0.0");
    if (args[0] === "--version") return ok(`${version}\n`);
    if (args[0] === "login") {
      account = login === 0;
      return { stdout: "", code: login };
    }
    return account ? ok("Mine") : { stdout: "", code: 1 };
  };
}

describe("checkTools", () => {
  it("stops at a missing tool with the line that installs it", async () => {
    const { run, out, calls } = await fakeRun({
      answer: (command) => {
        if (command === "neon") throw missing(command);
        return ok("resend-cli v2.35.9");
      },
    });
    expect(await checkTools(run, [neon, resend])).toBeUndefined();
    expect(out).toEqual([
      "Neon's tool is not installed: npm install --global neonctl@latest",
      "Resend's tool is 2.35.9, older than 2.36.0: npm install --global resend-cli@latest",
    ]);
    // Nothing is asked of any account until every tool is there.
    expect(calls.map((c) => c.args)).toEqual([["--version"], ["--version"]]);
  });

  it.each([
    ["9.22.9", false],
    ["9.23.0", true],
    ["9.100.0", true],
    ["10.0.0", true],
  ])("stops at a tool older than the lowest it knows: %s", async (version, ready) => {
    const { run } = await fakeRun({ answer: neonTool({ version, signedIn: true }) });
    expect(await checkTools(run, [neon])).toEqual(ready ? ["Neon Mine"] : undefined);
  });

  it.each([
    ["gh version 2.89.0 (2026-03-26)\nhttps://github.com/cli/cli/releases/tag/v2.89.0\n", "2.89.0"],
    ["resend-cli v2.36.0\n", "2.36.0"],
  ])("reads the version in %j", async (stdout, version) => {
    const tool = (minimum: string): LaunchTool => ({
      ...resend,
      account: async () => "you",
      minimum,
    });
    const { run, out } = await fakeRun({ answer: () => ok(stdout) });
    expect(await checkTools(run, [tool(version)])).toEqual(["Resend you"]);
    expect(await checkTools(run, [tool("3.0.0")])).toBeUndefined();
    expect(out.join("\n")).toContain(`Resend's tool is ${version}, older than 3.0.0`);
  });

  it("stops at a tool that does not say its version", async () => {
    const { run, out } = await fakeRun({ answer: () => ({ stdout: "", code: 1 }) });
    expect(await checkTools(run, [neon])).toBeUndefined();
    expect(out).toEqual([
      "Neon's tool did not say its version (`neon --version`): npm install --global neonctl@latest",
    ]);
  });

  it("offers to sign in, and carries on once signed in", async () => {
    const { run, calls, asked, out } = await fakeRun({ answer: neonTool(), typed: ["y"] });
    expect(await checkTools(run, [neon])).toEqual(["Neon Mine"]);
    expect(asked).toEqual([{ question: "Neon: not signed in. Sign in now? [Y/n] " }]);
    expect(calls.map((c) => c.args)).toEqual([["--version"], ["me"], ["login"], ["me"]]);
    expect(calls[2]).toMatchObject({ command: "neon", options: { inherit: true } });
    expect(out).toEqual([]);
  });

  it.each([
    ["the owner says no", "n", 0, 0],
    ["signing in fails", "", 1, 1],
  ])("stops when %s", async (_, line, login, logins) => {
    const { run, calls, out } = await fakeRun({ answer: neonTool({ login }), typed: [line] });
    expect(await checkTools(run, [neon])).toBeUndefined();
    expect(calls.filter((c) => c.args[0] === "login")).toHaveLength(logins);
    expect(out).toEqual(["Neon: sign in with `neon login`."]);
  });

  it("with no terminal, says how to sign in and opens nothing", async () => {
    const other = { ...neon, service: "Other", signIn: ["auth", "login"] };
    const { run, calls, out } = await fakeRun({ answer: neonTool() });
    expect(await checkTools(run, [neon, other])).toBeUndefined();
    expect(out).toEqual([
      "Neon: sign in with `neon login`.",
      "Other: sign in with `neon auth login`.",
    ]);
    expect(calls.some((c) => c.args.includes("login"))).toBe(false);
  });

  it("leaves out an account its tool cannot name", async () => {
    const { run } = await fakeRun({ answer: neonTool({ signedIn: true }) });
    expect(await checkTools(run, [neon, resend])).toEqual(["Neon Mine"]);
  });

  it("runs every tool without another app's ids and keys", async () => {
    const others = Object.fromEntries(OTHER_APPS_VARIABLES.map((name) => [name, "other-app"]));
    const env = { PATH: "/bin", ...others };
    const { ctx, run, calls } = await fakeRun({ env, answer: neonTool(), typed: ["y"] });
    await checkTools(run, [neon]);
    await run.exec("pnpm", ["exec", "stack", "neon", "seed"], { env: { ...env, OWN: "1" } });
    await run.exec("gh", ["repo", "create"], { inherit: true });
    expect(calls).toHaveLength(6);
    for (const { options } of calls) {
      expect(options?.env?.PATH).toBe("/bin");
      for (const name of OTHER_APPS_VARIABLES) expect(options?.env).not.toHaveProperty(name);
    }
    const GH_HOST = "github.com";
    expect(calls[4]?.options?.env).toEqual({ PATH: "/bin", OWN: "1", GH_HOST });
    expect(run.env).toEqual({ PATH: "/bin", GH_HOST });
    expect(ctx.env).toEqual(env);
    expect(run.given("NEON_PROJECT_ID")).toBe("other-app");
  });
});

describe("infra's tools", () => {
  // `gh` goes to the host GH_HOST names, or else to the only one it is signed in to.
  it("asks github.com, whichever host the shell names", async () => {
    const env = { GH_HOST: "github.example.com" };
    let signedIn = false;
    const { ctx, run, calls } = await fakeRun({
      env,
      typed: ["y"],
      answer: (command, args) => {
        if (args[0] === "--version") return ok("99.0.0");
        if (command !== "gh") return ok(JSON.stringify({ user: { username: "acme" } }));
        if (args[0] === "auth") signedIn = true;
        return signedIn ? ok("you\n") : { stdout: "", code: 1 };
      },
    });
    expect(await checkTools(run, infraTools)).toEqual(["GitHub you", "Vercel acme"]);
    await run.exec("gh", ["repo", "create"], { env: { ...env, OWN: "1" } });
    const asked = calls.filter((c) => c.command === "gh");
    expect(asked.map((c) => c.args[0])).toEqual(["--version", "api", "auth", "api", "repo"]);
    for (const { options } of asked) expect(options?.env?.GH_HOST).toBe("github.com");
    expect(ctx.env).toEqual(env);
  });

  it("asks GitHub and Vercel whose account it is, with nothing of theirs on the screen", async () => {
    const { run, calls } = await fakeRun({
      answer: (command, args) => {
        if (args[0] === "--version") return ok(command === "gh" ? "gh version 2.6.0" : "69.10.0");
        return command === "gh" ? ok("you\n") : ok(JSON.stringify({ user: { username: "acme" } }));
      },
    });
    expect(await checkTools(run, infraTools)).toEqual(["GitHub you", "Vercel acme"]);
    expect(calls.map((c) => [c.command, ...c.args])).toEqual([
      ["gh", "--version"],
      ["vercel", "--version"],
      ["gh", "api", "user", "--jq", ".login"],
      ["vercel", "api", "/v2/user", "--raw"],
    ]);
    expect(calls.every((c) => c.options?.quiet)).toBe(true);
  });

  it("says how to sign in to each, and install it", async () => {
    const signedOut = await fakeRun({
      answer: (_, args) => (args[0] === "--version" ? ok("99.0.0") : { stdout: "", code: 1 }),
    });
    expect(await checkTools(signedOut.run, infraTools)).toBeUndefined();
    expect(signedOut.out).toEqual([
      "GitHub: sign in with `gh auth login --web --git-protocol https --scopes workflow`.",
      "Vercel: sign in with `vercel login`.",
    ]);
    const old = await fakeRun({ answer: (command) => ok(command === "gh" ? "2.5.2" : "69.9.9") });
    expect(await checkTools(old.run, infraTools)).toBeUndefined();
    expect(old.out).toEqual([
      "GitHub's tool is 2.5.2, older than 2.6.0: https://cli.github.com",
      "Vercel's tool is 69.9.9, older than 69.10.0: npm install --global vercel@latest",
    ]);
  });
});
