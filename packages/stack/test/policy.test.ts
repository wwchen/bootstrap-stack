import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtinPackage } from "../src/cli/builtin.ts";
import { policyCheck } from "../src/cli/policy.ts";
import { type CommandContext, GENERATED, type StackPackage } from "../src/stack/contracts.ts";
import { POLICY_ADVICE } from "../src/stack/core-settings.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "policy-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Writes `files` in the app and runs the check, with the core and `packages` composed: the message it throws, or null. */
async function check(files: Record<string, string>, packages: StackPackage[] = []) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const ctx: CommandContext = {
    cwd: dir,
    env: {},
    exec: async () => ({ stdout: "", code: 0 }),
    log: () => {},
    error: () => {},
    ask: async () => undefined,
    importApp: async () => ({}),
    packages: [builtinPackage(), ...packages],
  };
  try {
    await policyCheck.run(ctx);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

const SETS =
  'export const GET = () => new Response("", { headers: { "content-security-policy": "x" } });\n';

/** A `vercel.json` with one rule that sets `key`. */
const vercel = (key: string) =>
  JSON.stringify({ headers: [{ source: "/(.*)", headers: [{ key, value: "x" }] }] });

describe("policyCheck", () => {
  it("is the core's first check, under the same name", () => {
    expect(policyCheck.name).toBe("policy");
    expect(builtinPackage().checks?.[0]?.name).toBe(policyCheck.name);
  });

  it("names every file that sets the header", async () => {
    expect(
      await check({
        "vercel.json": vercel("Content-Security-Policy"),
        "src/middleware.ts": "res.headers.set('Content-Security-Policy', v);\n",
        "src/app/files/route.ts": SETS,
        "src/lib/quiet.ts": "export {};\n",
      }),
    ).toBe(`vercel.json, src/app/files/route.ts, src/middleware.ts: ${POLICY_ADVICE}`);
  });

  it.each(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"])(
    "reads a .%s file",
    async (ext) => {
      expect(await check({ [`src/a.${ext}`]: SETS })).toBe(`src/a.${ext}: ${POLICY_ADVICE}`);
    },
  );

  it("finds the name written between backticks", async () => {
    expect(await check({ "src/a.ts": "h.set(`Content-Security-Policy`, v);\n" })).toBe(
      `src/a.ts: ${POLICY_ADVICE}`,
    );
  });

  it("finds the name after a URL string on the same line", async () => {
    const source = 'const u = "https://a.example"; h.set("Content-Security-Policy", v);\n';
    expect(await check({ "src/a.ts": source })).toBe(`src/a.ts: ${POLICY_ADVICE}`);
  });

  it("finds the name on the line after an apostrophe in markup", async () => {
    const source = "<p>don't</p>\nh.set('Content-Security-Policy', v);\n";
    expect(await check({ "src/a.tsx": source })).toBe(`src/a.tsx: ${POLICY_ADVICE}`);
  });

  it("finds the name after a template that opens with a backslash and a newline", async () => {
    const source =
      "const PAGE = `\\\n<!doctype html>`;\nh.set(\"Content-Security-Policy\", `default-src 'self'`);\n";
    expect(await check({ "src/a.ts": source })).toBe(`src/a.ts: ${POLICY_ADVICE}`);
  });

  it("leaves a mention in a template that opens with a backslash and a newline", async () => {
    const source = 'const HELP = `\\\nThe "Content-Security-Policy" header is the stack\'s.\n`;\n';
    expect(await check({ "src/a.ts": source })).toBeNull();
  });

  it("leaves a comment that names the header", async () => {
    expect(
      await check({
        "src/a.ts":
          '// The `Content-Security-Policy` is the stack\'s.\n/** "Content-Security-Policy" */\nexport {};\n',
        "src/b.ts": 'export const why = "the Content-Security-Policy header refuses it";\n',
      }),
    ).toBeNull();
  });

  it("leaves the report-only header, files the stack owns and files outside src", async () => {
    const owner: StackPackage = {
      name: "@test/a",
      files: [{ path: "src/owned.ts", source: new URL("file:///unused") }],
    };
    expect(
      await check(
        {
          "vercel.json": vercel("Content-Security-Policy-Report-Only"),
          "src/a.ts": SETS.replace("policy", "policy-report-only"),
          "src/owned.ts": SETS,
          [GENERATED.settings]: SETS,
          "tests/unit/csp.test.ts": SETS,
          "src/notes.md": '"Content-Security-Policy"\n',
        },
        [owner],
      ),
    ).toBeNull();
  });

  it("passes an app with no vercel.json and no src", async () =>
    expect(await check({})).toBeNull());

  it("passes a vercel.json with no header rules", async () => {
    for (const text of ["null", "{}", '{ "headers": {} }', '{ "headers": [null, {}] }']) {
      expect(await check({ "vercel.json": text })).toBeNull();
    }
  });

  it("says when vercel.json is not JSON", async () => {
    expect(await check({ "vercel.json": "{ // no\n}" })).toMatch(/^vercel\.json: is not JSON: ./);
  });
});
