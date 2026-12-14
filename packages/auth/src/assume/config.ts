import type { EnvSource } from "@wwchen/stack/env";

/** Where the app runs: Vercel's Production, a Preview deployment, or anything else (a developer's machine, a test run). */
export type Environment = "production" | "preview" | "development";

/** What an admin may do as another user: `see` only reads, `act` also changes. */
export type ImpersonateMode = "see" | "act";

/**
 * The `assume` settings in `stack.config.ts`, each key optional and each environment inside a key optional. `signInWithoutMail` has no `production` key: signing in without mail is never available there.
 */
export type AssumeSettings = {
  /** Whether an admin may view the app as a user: the admin's own account with role `user`, so pages show what a user who is not an admin sees. Nothing is blocked: the admin still reads and writes as themselves. */
  viewAsUser?: Partial<Record<Environment, boolean>>;
  /** Whether an admin may impersonate a user, and whether the impersonation only reads (`see`) or also changes (`act`). */
  impersonate?: Partial<Record<Environment, false | ImpersonateMode>>;
  /** Signing in without mail: in preview `"secret"` (a shared secret is required), `true` (open) or `false`; in development `true` or `false`. */
  signInWithoutMail?: { preview?: false | "secret" | true; development?: boolean };
};

/** `AssumeSettings` with every key and every environment filled in. */
export type AssumeConfig = {
  viewAsUser: Record<Environment, boolean>;
  impersonate: Record<Environment, false | ImpersonateMode>;
  signInWithoutMail: { preview: false | "secret" | true; development: boolean };
};

/** The settings an app gets by writing none. */
export const DEFAULT_ASSUME: AssumeConfig = {
  viewAsUser: { production: true, preview: true, development: true },
  impersonate: { production: "see", preview: "act", development: "act" },
  signInWithoutMail: { preview: "secret", development: true },
};

const ENVIRONMENTS: readonly Environment[] = ["production", "preview", "development"];
const ENVIRONMENTS_WITHOUT_MAIL: readonly Exclude<Environment, "production">[] = [
  "preview",
  "development",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function section(key: string, value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`assume.${key} must be an object`);
  for (const name of Object.keys(value)) {
    if (!allowed.includes(name)) {
      const hint =
        name === "production" && key === "signInWithoutMail"
          ? ": signing in without mail is never available in production"
          : "";
      throw new Error(`assume.${key}.${name} is not a setting${hint}`);
    }
  }
  return value;
}

function pick<T>(
  key: string,
  name: string,
  given: unknown,
  fallback: T,
  valid: (value: unknown) => boolean,
): T {
  if (given === undefined) return fallback;
  if (!valid(given))
    throw new Error(`assume.${key}.${name} has an unsupported value: ${JSON.stringify(given)}`);
  return given as T;
}

/**
 * The effective settings: the defaults, with each key and each environment the app gave laid over them. Throws an `Error` naming the key for an unknown key, an unsupported value, or any `production` key under `signInWithoutMail`.
 */
export function resolveAssume(settings: AssumeSettings = {}): AssumeConfig {
  if (!isRecord(settings)) throw new Error("assume must be an object");
  for (const key of Object.keys(settings)) {
    if (!Object.hasOwn(DEFAULT_ASSUME, key)) throw new Error(`assume.${key} is not a setting`);
  }
  const viewAsUser = section("viewAsUser", settings.viewAsUser, ENVIRONMENTS);
  const impersonate = section("impersonate", settings.impersonate, ENVIRONMENTS);
  const withoutMail = section(
    "signInWithoutMail",
    settings.signInWithoutMail,
    ENVIRONMENTS_WITHOUT_MAIL,
  );
  const environmentwise = <T>(
    key: string,
    given: Record<string, unknown>,
    defaults: Record<Environment, T>,
    valid: (value: unknown) => boolean,
  ) =>
    Object.fromEntries(
      ENVIRONMENTS.map((name) => [name, pick(key, name, given[name], defaults[name], valid)]),
    ) as Record<Environment, T>;
  return {
    viewAsUser: environmentwise(
      "viewAsUser",
      viewAsUser,
      DEFAULT_ASSUME.viewAsUser,
      (v) => typeof v === "boolean",
    ),
    impersonate: environmentwise(
      "impersonate",
      impersonate,
      DEFAULT_ASSUME.impersonate,
      (v) => v === false || v === "see" || v === "act",
    ),
    signInWithoutMail: {
      preview: pick(
        "signInWithoutMail",
        "preview",
        withoutMail.preview,
        DEFAULT_ASSUME.signInWithoutMail.preview,
        (v) => v === false || v === true || v === "secret",
      ),
      development: pick(
        "signInWithoutMail",
        "development",
        withoutMail.development,
        DEFAULT_ASSUME.signInWithoutMail.development,
        (v) => typeof v === "boolean",
      ),
    },
  };
}

/**
 * The environment a process runs in. `VERCEL_ENV` decides where it is set, ignoring case and surrounding space: `preview` and `development` are themselves and any other value, one this code does not know, is production. Without it, `NODE_ENV=production` is production (a self-hosted build) and everything else is development.
 */
export function environmentOf(source: EnvSource): Environment {
  const vercel = source.VERCEL_ENV?.trim().toLowerCase() || undefined;
  if (vercel === "preview") return "preview";
  if (vercel === "development") return "development";
  if (vercel !== undefined) return "production";
  return source.NODE_ENV?.trim().toLowerCase() === "production" ? "production" : "development";
}
