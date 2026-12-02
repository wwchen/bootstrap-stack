import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { safeNext } from "../auth/safe-next.ts";
import { decryptToken, encryptToken, parseEncryptionKey } from "./crypto.ts";
import type { ConnectionProvider } from "./providers.ts";
import type { ConnectionTable } from "./table.ts";

/**
 * Connected accounts: a signed-in person connects an account at another service (ifttt's
 * Foursquare) so the app can work on their behalf. This is deliberately not sign-in — a connection
 * never signs anyone in and never creates a user (see the design's "Everyone signs in by email").
 *
 * The flow, as two route handlers the app mounts:
 * - `start(userId, provider, next)` (GET `/api/connections/<provider>/start`): sets a one-off
 *   cookie holding a random nonce and redirects to the provider with a signed `state` naming the
 *   person, the provider, that nonce, an expiry (10 minutes) and where to go afterwards.
 * - `callback(request, userId)` (GET `/api/connections/<provider>/callback`): accepts the code only
 *   when the state's signature holds, it has not expired, this browser holds its nonce (so nobody
 *   can make someone else finish a flow they started) and the signed-in person is the one who
 *   started it. It then stores the token encrypted and redirects to `next` with
 *   `?connection=<provider>&result=<code>` — a short code, never free text from the URL.
 */

export const CONNECT_COOKIE = "stack_connect";
const STATE_TTL_SECONDS = 10 * 60;

/** What the callback reports in `?result=`. */
export type ConnectResult =
  | "connected"
  | "invalid" // the state is missing, forged or for another provider
  | "expired" // the flow took too long, or this browser did not start it
  | "wrong_user" // signed out, or signed in as someone else, since starting
  | "denied" // the person declined at the provider
  | "exchange" // the provider would not hand over a token
  | "taken"; // that account is already connected to someone else here

export type Connection = {
  provider: string;
  subject: string;
  name: string | null;
  createdAt: Date;
  updatedAt: Date;
};

// biome-ignore lint/suspicious/noExplicitAny: the app's schema type is the app's; this table is ours.
type Database = NodePgDatabase<any>;

export type ConnectionsOptions = {
  db: Database;
  table: ConnectionTable;
  providers: ConnectionProvider[];
  /** Signs the OAuth state. The app's `BETTER_AUTH_SECRET`; a sub-key is derived from it. */
  secret: string;
  /** `TOKEN_ENCRYPTION_KEY`: 32 bytes, base64. Checked on first use, not at construction. */
  encryptionKey: string | undefined;
  /** The app's public origin (`APP_URL`): redirect URIs are built from it, never from a request. */
  baseURL: string;
  /** Where the provider sends people back. Default `/api/connections/<provider>/callback`. */
  callbackPath?: (providerId: string) => string;
  fetch?: typeof fetch;
  now?: () => number;
};

export type Connections = {
  start(userId: string, providerId: string, next?: string): Response;
  callback(request: Request, userId: string | null): Promise<Response>;
  /** The decrypted token, or null when the person has not connected this provider. */
  token(userId: string, providerId: string): Promise<string | null>;
  /** The person's connections, without tokens. */
  list(userId: string): Promise<Connection[]>;
  /** Everyone connected to a provider, without tokens: the people a scheduled job works for. */
  connected(providerId: string): Promise<(Connection & { userId: string })[]>;
  /** Forgets the token. Revoking the app at the provider is the person's to do there. */
  disconnect(userId: string, providerId: string): Promise<boolean>;
  redirectUri(providerId: string): string;
};

type State = { u: string; p: string; n: string; e: number; x: string };

const isUniqueViolation = (error: unknown, constraint: string): boolean => {
  const cause = (error as { cause?: unknown })?.cause ?? error;
  const pg = cause as { code?: unknown; constraint?: unknown };
  return pg?.code === "23505" && pg.constraint === constraint;
};

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function sameBytes(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createConnections(opts: ConnectionsOptions): Connections {
  const { db, table } = opts;
  const providers = new Map(opts.providers.map((p) => [p.id, p]));
  const now = opts.now ?? Date.now;
  const fetchImpl = opts.fetch ?? fetch;
  const secure = opts.baseURL.startsWith("https://");
  const stateKey = createHmac("sha256", opts.secret).update("stack-connections-state-v1").digest();
  const key = () => parseEncryptionKey(opts.encryptionKey);

  const sign = (payload: string) =>
    createHmac("sha256", stateKey).update(payload).digest("base64url");

  function readState(raw: string | null): State | null {
    if (!raw) return null;
    const dot = raw.lastIndexOf(".");
    if (dot <= 0) return null;
    const payload = raw.slice(0, dot);
    if (!sameBytes(raw.slice(dot + 1), sign(payload))) return null;
    try {
      const state = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as State;
      const fields = [state.u, state.p, state.n, state.x];
      if (!fields.every((f) => typeof f === "string") || typeof state.e !== "number") return null;
      return state;
    } catch {
      return null;
    }
  }

  const cookie = (value: string, maxAge: number) =>
    [
      `${CONNECT_COOKIE}=${value}`,
      "Path=/",
      `Max-Age=${maxAge}`,
      "HttpOnly",
      "SameSite=Lax",
      ...(secure ? ["Secure"] : []),
    ].join("; ");

  function redirect(location: string, setCookie?: string): Response {
    const headers = new Headers({ location, "cache-control": "no-store" });
    if (setCookie) headers.append("set-cookie", setCookie);
    return new Response(null, { status: 302, headers });
  }

  /** `next` with `connection` and `result` added; `next` is already a safe same-origin path. */
  function landing(next: string, providerId: string, result: ConnectResult): string {
    const url = new URL(next, "http://app.invalid");
    url.searchParams.set("connection", providerId);
    url.searchParams.set("result", result);
    return `${url.pathname}${url.search}${url.hash}`;
  }

  const redirectUri = (providerId: string) =>
    new URL(
      opts.callbackPath?.(providerId) ?? `/api/connections/${providerId}/callback`,
      opts.baseURL,
    ).toString();

  const publicColumns = {
    provider: table.provider,
    subject: table.subject,
    name: table.name,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  };

  return {
    redirectUri,

    start(userId, providerId, next = "/") {
      const provider = providers.get(providerId);
      if (!provider) {
        return Response.json(
          { error: { code: "not_found", message: "Unknown provider." } },
          { status: 404 },
        );
      }
      // Checked here so a missing key fails before anyone approves anything at the provider.
      key();
      const nonce = randomBytes(16).toString("base64url");
      const state: State = {
        u: userId,
        p: providerId,
        n: nonce,
        e: Math.floor(now() / 1000) + STATE_TTL_SECONDS,
        x: safeNext(next),
      };
      const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
      const url = provider.authorizeUrl({
        redirectUri: redirectUri(providerId),
        state: `${payload}.${sign(payload)}`,
      });
      return redirect(url, cookie(nonce, STATE_TTL_SECONDS));
    },

    async callback(request, userId) {
      const params = new URL(request.url).searchParams;
      const clear = cookie("", 0);
      const state = readState(params.get("state"));
      const provider = state ? providers.get(state.p) : undefined;
      if (!state || !provider) return redirect(landing("/", "unknown", "invalid"), clear);
      const done = (result: ConnectResult) => redirect(landing(state.x, state.p, result), clear);

      const nonce = readCookie(request, CONNECT_COOKIE);
      if (state.e <= now() / 1000 || !nonce || !sameBytes(nonce, state.n)) return done("expired");
      if (!userId || userId !== state.u) return done("wrong_user");
      const code = params.get("code");
      if (!code) return done("denied");

      let account: Awaited<ReturnType<ConnectionProvider["exchange"]>>;
      try {
        account = await provider.exchange({
          code,
          redirectUri: redirectUri(provider.id),
          fetch: fetchImpl,
        });
      } catch (error) {
        console.error(`[connections] ${provider.id} exchange failed: ${(error as Error).message}`);
        return done("exchange");
      }

      const [holder] = await db
        .select({ userId: table.userId })
        .from(table)
        .where(and(eq(table.provider, provider.id), eq(table.subject, account.subject)));
      if (holder && holder.userId !== userId) return done("taken");

      const token = encryptToken(account.token, key());
      try {
        await db
          .insert(table)
          .values({
            userId,
            provider: provider.id,
            subject: account.subject,
            name: account.name,
            token,
          })
          .onConflictDoUpdate({
            target: [table.userId, table.provider],
            set: { subject: account.subject, name: account.name, token, updatedAt: new Date() },
          });
      } catch (error) {
        // Someone else connected the same account between the check and the write.
        if (isUniqueViolation(error, "connection_provider_subject")) return done("taken");
        throw error;
      }
      return done("connected");
    },

    async token(userId, providerId) {
      const [row] = await db
        .select({ token: table.token })
        .from(table)
        .where(and(eq(table.userId, userId), eq(table.provider, providerId)));
      return row ? decryptToken(row.token, key()) : null;
    },

    async list(userId) {
      return db
        .select(publicColumns)
        .from(table)
        .where(eq(table.userId, userId))
        .orderBy(asc(table.provider));
    },

    async connected(providerId) {
      return db
        .select({ ...publicColumns, userId: table.userId })
        .from(table)
        .where(eq(table.provider, providerId))
        .orderBy(asc(table.createdAt));
    },

    async disconnect(userId, providerId) {
      const removed = await db
        .delete(table)
        .where(and(eq(table.userId, userId), eq(table.provider, providerId)))
        .returning({ id: table.id });
      return removed.length > 0;
    },
  };
}

export { decryptToken, encryptToken, parseEncryptionKey, TokenKeyError } from "./crypto.ts";
export { type ConnectionProvider, FOURSQUARE_API_VERSION, foursquare } from "./providers.ts";
export { type ConnectionTable, connectionTable } from "./table.ts";
