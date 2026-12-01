import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli/index.ts";
import { fakeCli } from "./helpers/fake-cli.ts";

function withAuth(add: (email: string, role?: string) => Promise<unknown>) {
  const t = fakeCli();
  const imported: string[] = [];
  t.deps.importModule = async (specifier) => {
    imported.push(specifier);
    return { auth: { users: { add } } };
  };
  return { ...t, imported };
}

describe("stack user:create", () => {
  it("adds a user through the app's auth module", async () => {
    const added: unknown[][] = [];
    const t = withAuth(async (...args) => {
      added.push(args);
      return { email: "a@b.co", role: "user" };
    });
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(0);
    expect(added).toEqual([["a@b.co", "user"]]);
    expect(t.imported).toEqual(["file:///app/src/lib/auth.ts"]);
    expect(t.out.join("\n")).toContain("a@b.co");
  });

  it("--admin adds an admin, wherever it appears", async () => {
    const added: unknown[][] = [];
    const t = withAuth(async (...args) => {
      added.push(args);
      return { email: "a@b.co", role: "admin" };
    });
    expect(await runCli(["user:create", "--admin", "a@b.co"], t.deps)).toBe(0);
    expect(added).toEqual([["a@b.co", "admin"]]);
  });

  it("reports a duplicate as a clear failure", async () => {
    const t = withAuth(async () => {
      throw Object.assign(new Error("A user with the email a@b.co already exists"), {
        name: "DuplicateUserError",
      });
    });
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("already exists");
  });

  it("needs an email", async () => {
    const t = withAuth(async () => ({}));
    expect(await runCli(["user:create", "--admin"], t.deps)).toBe(2);
    expect(t.err.join("\n")).toContain("usage");
    expect(t.imported).toEqual([]);
  });

  it("fails clearly when the app has no auth export", async () => {
    const t = fakeCli();
    t.deps.importModule = async () => ({});
    expect(await runCli(["user:create", "a@b.co"], t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("src/lib/auth.ts");
  });
});
