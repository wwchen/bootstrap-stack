import type { DoctorFacts, EnvVarMeta } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
import connections from "../src/stack.ts";

// The package's share of `stack doctor` (infra's command): the key a preview holds its own value of, and the key Production needs for its first connect.

let nextId = 0;
/** One variable's metadata, as `stack doctor` hands it to a package's checks. */
const meta = (key: string, target: string[]): EnvVarMeta => ({
  id: `env_${nextId++}`,
  key,
  type: "encrypted",
  target,
});

/** Every finding of the package's checks, as `severity: message`. */
const findings = async (envs: EnvVarMeta[], truncated = false) => {
  const facts: DoctorFacts = { project: "app", framework: "nextjs", envs, truncated };
  const all = await Promise.all((connections().doctorChecks ?? []).map((check) => check(facts)));
  return all.flat().map((f) => `${f.severity}: ${f.message}`);
};

const SHARED =
  "warning: TOKEN_ENCRYPTION_KEY is one variable for Production and Preview: give Preview its own value, so a preview can never use production's.";
const NO_PRODUCTION =
  "warning: TOKEN_ENCRYPTION_KEY is not set for Production: the first connect there fails. Make one with `openssl rand -base64 32` and keep it forever: a new key makes every stored token unreadable.";

describe("stack doctor's checks of TOKEN_ENCRYPTION_KEY", () => {
  it("warns once, of the shared variable, when one variable serves Production and Preview", async () => {
    expect(await findings([meta("TOKEN_ENCRYPTION_KEY", ["production", "preview"])])).toEqual([
      SHARED,
    ]);
  });

  it("finds nothing when Production and Preview each have their own", async () => {
    expect(
      await findings([
        meta("TOKEN_ENCRYPTION_KEY", ["production"]),
        meta("TOKEN_ENCRYPTION_KEY", ["preview"]),
      ]),
    ).toEqual([]);
  });

  it("warns once, of Production, when only Preview has the key, saying how to make one", async () => {
    const found = await findings([meta("TOKEN_ENCRYPTION_KEY", ["preview"])]);
    expect(found).toEqual([NO_PRODUCTION]);
    expect(found[0]).toContain("TOKEN_ENCRYPTION_KEY");
    expect(found[0]).toContain("openssl rand -base64 32");
  });

  it("finds nothing when no variable was read but the API had more pages", async () => {
    expect(await findings([], true)).toEqual([]);
  });

  it("warns of Production when no variable has the key and every page was read", async () => {
    expect(await findings([], false)).toEqual([NO_PRODUCTION]);
  });
});
