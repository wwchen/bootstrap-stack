// The core's own settings in `stack.config.ts`, and the config they resolve to for the running app. The package's root exports the helper, so this module imports the contracts alone and stays as light as they are.
import { CORE_PACKAGE, type PackageSettings, STACK_CONFIG_FILE } from "./contracts.ts";

/**
 * The other origins an app's pages may load from, by kind, each added after what the Content-Security-Policy already allows. An entry is `https://`, a host in lower case and a port only where it is not 443: no path, no trailing slash and no wildcard.
 */
export type AllowedOrigins = {
  /** `<img>`, CSS images and favicons. */
  images?: readonly string[];
  /** `<script src>`. Any script from the origin runs with the page's own rights, so list only an origin whose every script you trust: a public package CDN serves anyone's. */
  scripts?: readonly string[];
  /** Stylesheets. */
  styles?: readonly string[];
  /** Font files. */
  fonts?: readonly string[];
  /** `<iframe>`. */
  frames?: readonly string[];
  /** `<video>` and `<audio>`. */
  media?: readonly string[];
  /** `fetch`, `EventSource` and `WebSocket`; an entry may be `wss://` too. */
  connect?: readonly string[];
  /** Where a form posts, and where the answer to a form redirects. */
  forms?: readonly string[];
};

/** What `stack.config.ts` gives the core, all of it optional. */
export type CoreSettings = { allowedOrigins?: AllowedOrigins };

/** `CoreSettings` resolved, which `stack sync` writes into the app's `src/stack/settings.ts`: only the kinds that have an origin. */
export type CoreConfig = { allowedOrigins: AllowedOrigins };

/** The core's settings for `defineStack({ settings })`. */
export function coreSettings(settings: CoreSettings): PackageSettings<CoreSettings> {
  return { package: CORE_PACKAGE, settings };
}

/** Each kind's directive, in the order the policy has them. */
export const ORIGIN_DIRECTIVES = {
  images: "img-src",
  scripts: "script-src",
  styles: "style-src",
  fonts: "font-src",
  frames: "frame-src",
  media: "media-src",
  connect: "connect-src",
  forms: "form-action",
} as const satisfies Record<keyof AllowedOrigins, string>;

/** The header the policy is. `Content-Security-Policy-Report-Only` refuses nothing, and is the app's to use. */
export const POLICY_HEADER = "Content-Security-Policy";

/** Whether `name` is the policy's header; header names have no case. */
export const isPolicyHeader = (name: string): boolean =>
  name.toLowerCase() === POLICY_HEADER.toLowerCase();

/** The end of every message about a policy of the app's own, after the file it was found in: whose the header is, and what to do instead. */
export const POLICY_ADVICE = `${POLICY_HEADER} is the stack's to set. List the origins the app needs in coreSettings({ allowedOrigins }) in ${STACK_CONFIG_FILE}, and delete the header here.`;

type Kind = keyof typeof ORIGIN_DIRECTIVES;
const KINDS = Object.keys(ORIGIN_DIRECTIVES) as Kind[];
const THE_KINDS = `the kinds are ${KINDS.slice(0, -1).join(", ")} and ${KINDS.at(-1)}.`;

// A host is labels joined by single dots. A browser ignores a source with an empty label inside its host, and says so only in its console. It honours a trailing dot, which is refused so that an origin has one written form.
const HTTPS_ORIGIN = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::[0-9]+)?$/;
const CONNECT_ORIGIN = /^(?:https|wss):\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::[0-9]+)?$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `entry`'s origin as the URL parser reads it; undefined when it is not a URL. */
function parsedOrigin(entry: unknown): string | undefined {
  try {
    return new URL(String(entry)).origin;
  } catch {
    return undefined;
  }
}

/**
 * Whether `entry` is an origin a kind may list. The expression and the parser each refuse what the other accepts: the parser takes a `;` in a host, which would start a directive of its own, and the expression takes a default port.
 */
const isOrigin = (kind: Kind, entry: unknown): entry is string =>
  typeof entry === "string" &&
  (kind === "connect" ? CONNECT_ORIGIN : HTTPS_ORIGIN).test(entry) &&
  parsedOrigin(entry) === entry;

/** What to write in place of `entry`: its plain form where it has one, or else what an origin is. */
function originAdvice(kind: Kind, entry: unknown): string {
  const plain = parsedOrigin(entry);
  if (isOrigin(kind, plain)) return `write ${JSON.stringify(plain)}.`;
  const schemes = kind === "connect" ? "https:// or wss://" : "https://";
  return `write ${schemes} and a host in lower case, with a port only where it is not 443.`;
}

/**
 * The core's settings as the running app reads them: each kind that has an origin, in the policy's order, with each origin once. Throws one line per problem, naming the setting and what is wrong with it.
 */
export function resolveCore(settings: CoreSettings | undefined): CoreConfig {
  const problems: string[] = [];
  const refuse = (problem: string) =>
    problems.push(`${STACK_CONFIG_FILE}: coreSettings ${problem}`);
  const record = (value: unknown, name: string, shape: string): Record<string, unknown> => {
    if (isRecord(value)) return value;
    if (value !== undefined) refuse(`${name}${JSON.stringify(value)} is not ${shape}`);
    return {};
  };

  const { allowedOrigins, ...others } = record(settings, "", "an object: it takes allowedOrigins.");
  for (const key of Object.keys(others)) {
    refuse(`${key} is not a setting: it takes allowedOrigins.`);
  }
  const lists = record(allowedOrigins, "allowedOrigins ", `an object of lists: ${THE_KINDS}`);
  for (const key of Object.keys(lists)) {
    if (!(KINDS as string[]).includes(key)) {
      refuse(`allowedOrigins.${key} is not a setting: ${THE_KINDS}`);
    }
  }

  const resolved: AllowedOrigins = {};
  for (const kind of KINDS) {
    const entries = lists[kind];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) {
      refuse(`allowedOrigins.${kind} ${JSON.stringify(entries)} is not a list of origins.`);
      continue;
    }
    for (const entry of entries as unknown[]) {
      if (!isOrigin(kind, entry)) {
        refuse(
          `allowedOrigins.${kind} ${JSON.stringify(entry)} is not an origin: ${originAdvice(kind, entry)}`,
        );
      }
    }
    if (entries.length > 0) resolved[kind] = [...new Set<string>(entries)];
  }
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return { allowedOrigins: resolved };
}
