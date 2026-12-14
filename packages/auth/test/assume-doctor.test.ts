import type { DoctorFacts, EnvVarMeta } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
import type { AssumeSettings } from "../src/assume/config.ts";
import auth from "../src/stack.ts";

// Sign-in's share of `stack doctor` (infra's command) for its `assume` settings: where `PREVIEW_SIGN_IN_SECRET` may be, whether a preview has it when its settings need it, and a preview anyone can sign in to.

let nextId = 0;
/** One variable's metadata, as `stack doctor` hands it to a package's checks. */
const meta = (key: string, target: string[]): EnvVarMeta => ({
  id: `env_${nextId++}`,
  key,
  type: "encrypted",
  target,
});

/** Every finding of sign-in's checks for these settings, as `severity: message`. */
const findings = async (
  assume: AssumeSettings | undefined,
  envs: EnvVarMeta[],
  truncated = false,
) => {
  const facts: DoctorFacts = { project: "app", framework: "nextjs", envs, truncated };
  const built = auth({ auth: async () => ({}) as never, ...(assume ? { assume } : {}) });
  const all = await Promise.all(built.doctorChecks.map((check) => check(facts)));
  return all.flat().map((f) => `${f.severity}: ${f.message}`);
};

const IN_PRODUCTION =
  "error: PREVIEW_SIGN_IN_SECRET targets Production: remove it there. It signs in as anyone without mail, which production never allows.";
const NOT_IN_PREVIEW =
  'warning: PREVIEW_SIGN_IN_SECRET is not set for Preview, and assume.signInWithoutMail.preview is "secret": signing in without mail is off on previews. Set it for Preview (at least 32 characters, e.g. `openssl rand -base64 32`) to turn it on, or turn the setting off.';
const OPEN_PREVIEW =
  "warning: assume.signInWithoutMail.preview is true: anyone who reaches a preview signs in as anyone, without mail or a secret. Only Vercel's Deployment Protection stands in front of it.";

const previewSecret = meta("PREVIEW_SIGN_IN_SECRET", ["preview"]);

describe("stack doctor's checks of signing in without mail", () => {
  it("finds nothing for the defaults with the secret on Preview alone", async () => {
    expect(await findings(undefined, [previewSecret])).toEqual([]);
  });

  it("errs when PREVIEW_SIGN_IN_SECRET targets Production, whatever the settings", async () => {
    expect(
      await findings(undefined, [meta("PREVIEW_SIGN_IN_SECRET", ["production", "preview"])]),
    ).toEqual([IN_PRODUCTION]);
    expect(
      await findings({ signInWithoutMail: { preview: false } }, [
        meta("PREVIEW_SIGN_IN_SECRET", ["production"]),
      ]),
    ).toEqual([IN_PRODUCTION]);
  });

  // A warning, not an error: without the secret the mode is off, which fails safe.
  it('warns when the preview setting is "secret" and no PREVIEW_SIGN_IN_SECRET targets Preview', async () => {
    expect(await findings(undefined, [])).toEqual([NOT_IN_PREVIEW]);
    expect(await findings(undefined, [meta("PREVIEW_SIGN_IN_SECRET", ["development"])])).toEqual([
      NOT_IN_PREVIEW,
    ]);
  });

  it("is silent about a missing secret when the API had more pages than were read", async () => {
    expect(await findings(undefined, [], true)).toEqual([]);
  });

  it("needs no secret when the preview setting is off or open", async () => {
    expect(await findings({ signInWithoutMail: { preview: false } }, [])).toEqual([]);
  });

  it("warns when the preview setting is true", async () => {
    expect(await findings({ signInWithoutMail: { preview: true } }, [])).toEqual([OPEN_PREVIEW]);
    expect(await findings({ signInWithoutMail: { preview: true } }, [], true)).toEqual([
      OPEN_PREVIEW,
    ]);
  });
});
