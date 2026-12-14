// Sign-in's share of `stack doctor` for its `assume` settings, which its `./stack` entry loads only when the checks run.
import { type DoctorCheck, SEVERITY, type VariableOf, VERCEL_TARGET } from "@wwchen/stack";
import type { authEnv } from "../env.ts";
import type { AssumeConfig } from "./config.ts";

const PREVIEW_SIGN_IN_SECRET = "PREVIEW_SIGN_IN_SECRET" satisfies VariableOf<typeof authEnv>;

/** `PREVIEW_SIGN_IN_SECRET` targets Production: whatever the settings, production never signs in without mail, so the secret has no business there. */
export const signInSecretNotInProductionCheck: DoctorCheck = async ({ envs }) => {
  const inProduction = envs.some(
    (v) => v.key === PREVIEW_SIGN_IN_SECRET && v.target.includes(VERCEL_TARGET.production),
  );
  if (!inProduction) return [];
  return [
    {
      severity: SEVERITY.error,
      message: `${PREVIEW_SIGN_IN_SECRET} targets Production: remove it there. It signs in as anyone without mail, which production never allows.`,
    },
  ];
};

/**
 * The preview's setting for signing in without mail against Preview's variables: `"secret"` needs `PREVIEW_SIGN_IN_SECRET` on Preview, and without it the mode is off, which fails safe, so its absence is a warning (silent when the API had more pages than were read, where it may be); `true` lets anyone who reaches a preview sign in as anyone.
 */
export function signInSecretForPreviewCheck(config: AssumeConfig): DoctorCheck {
  return async ({ envs, truncated }) => {
    const setting = config.signInWithoutMail.preview;
    if (setting === true) {
      return [
        {
          severity: SEVERITY.warning,
          message:
            "assume.signInWithoutMail.preview is true: anyone who reaches a preview signs in as anyone, without mail or a secret. Only Vercel's Deployment Protection stands in front of it.",
        },
      ];
    }
    if (setting !== "secret" || truncated) return [];
    const inPreview = envs.some(
      (v) => v.key === PREVIEW_SIGN_IN_SECRET && v.target.includes(VERCEL_TARGET.preview),
    );
    if (inPreview) return [];
    return [
      {
        severity: SEVERITY.warning,
        message: `${PREVIEW_SIGN_IN_SECRET} is not set for Preview, and assume.signInWithoutMail.preview is "secret": signing in without mail is off on previews. Set it for Preview (at least 32 characters, e.g. \`openssl rand -base64 32\`) to turn it on, or turn the setting off.`,
      },
    ];
  };
}
