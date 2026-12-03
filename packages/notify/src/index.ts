import { appendFileSync, existsSync, readFileSync } from "node:fs";

export { notifyEnv } from "./env.ts";

/**
 * The one way an app sends mail: every message goes through `Mailer`, so one switch decides whether it is delivered or only recorded.
 *
 * Production posts to Resend's HTTP API with `fetch` — no SDK, one request. Everywhere else nothing is sent: the first URL in the text is appended, one per line, to the sink file, which is what lets development, the tests and e2e sign in with no mail account and no network. The sink never holds the body or the address.
 */

export type Mail = { to: string; subject: string; text: string };
export type Mailer = { send(m: Mail): Promise<void> };

export type MailerOptions =
  | { mode: "resend"; apiKey: string; from: string; fetch?: typeof fetch }
  | { mode: "sink"; sinkPath: string };

const RESEND_ENDPOINT = "https://api.resend.com/emails";

export function createMailer(opts: MailerOptions): Mailer {
  if (opts.mode === "sink") {
    const { sinkPath } = opts;
    return {
      async send(m) {
        const url = m.text.match(/https?:\/\/\S+/)?.[0];
        if (url) appendFileSync(sinkPath, `${url}\n`, "utf8");
      },
    };
  }

  const { apiKey, from } = opts;
  const doFetch = opts.fetch ?? fetch;
  return {
    async send(m) {
      const response = await doFetch(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from, to: m.to, subject: m.subject, text: m.text }),
        // A hung Resend must not hold the sign-in request open.
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new Error(
          `Resend refused the message: ${response.status}${await refusalReason(response)}`,
        );
      }
    },
  };
}

/**
 * Production sends through Resend; every other environment uses the sink.
 *
 * A production run without `RESEND_API_KEY` or `EMAIL_FROM` gets a mailer that refuses every send, naming the missing variable, rather than a throw here: `next build` evaluates the app's mail module with `NODE_ENV=production` and no secrets (a build skips env validation), and must not fail on it. A booted production app never gets this far without them: `notifyEnv` requires both in production.
 */
export function mailerFromEnv(env: {
  NODE_ENV: string;
  RESEND_API_KEY?: string | undefined;
  EMAIL_FROM?: string | undefined;
  MAGIC_LINK_SINK_PATH: string;
}): Mailer {
  if (env.NODE_ENV !== "production") {
    return createMailer({ mode: "sink", sinkPath: env.MAGIC_LINK_SINK_PATH });
  }
  const { RESEND_API_KEY: apiKey, EMAIL_FROM: from } = env;
  if (!apiKey || !from) {
    const missing = apiKey ? "EMAIL_FROM" : "RESEND_API_KEY";
    return {
      async send() {
        throw new Error(`${missing} is required in production`);
      },
    };
  }
  return createMailer({ mode: "resend", apiKey, from });
}

/**
 * Resend's `{ name, message }` as " name: message", or "" for any other body. The caller logs it, and Resend's message can echo the recipient, so every email address in it is redacted.
 */
async function refusalReason(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null) return "";
    const { name, message } = body as { name?: unknown; message?: unknown };
    if (typeof name !== "string" || typeof message !== "string") return "";
    const redacted = message.replace(/[^\s()<>@,;:"]+@[^\s()<>@,;:"]+/g, "[email]").slice(0, 300);
    return ` ${name}: ${redacted}`;
  } catch {
    return "";
  }
}

function sinkLines(sinkPath: string): string[] {
  if (!existsSync(sinkPath)) return [];
  return readFileSync(sinkPath, "utf8").split("\n").filter(Boolean);
}

/** How many links the sink holds now; take it before the request that should add one. */
export function countSinkLines(sinkPath: string): number {
  return sinkLines(sinkPath).length;
}

/** The first link after line `afterLine` (a count from `countSinkLines`), polling until `timeoutMs`. */
export async function waitForLink(
  sinkPath: string,
  afterLine: number,
  timeoutMs = 10_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const line = sinkLines(sinkPath)[afterLine];
    if (line) return line;
    if (Date.now() >= deadline) throw new Error(`No link reached ${sinkPath}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
