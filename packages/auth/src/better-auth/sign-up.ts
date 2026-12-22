import { createHmac } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { SignUpLimitTable } from "./tables.ts";

/**
 * The `signUp` option of `betterAuthProvider`: whether anyone may get an account, how many sign-in mails one address may have, and how many sign-in links the app mails in a UTC day before it stops mailing addresses with no account.
 */

/** `{ open: false }` is invite-only, as is leaving the option out. */
export type SignUp =
  | { open: false }
  | {
      open: true;
      /** Mails one address may have per window (the magic-link lifetime). Defaults to 3. */
      linksPerAddress?: number;
      /** How many sign-in links the app mails in a UTC day before it stops mailing addresses with no account; members are mailed past it. Defaults to 50. */
      linksPerDay?: number;
    };

/** The caps of an app with sign-up open. */
export type SignUpCaps = {
  /** Mails one address may have per window. */
  linksPerAddress: number;
  /** How many sign-in links the app mails in a UTC day before it stops mailing addresses with no account; members are mailed past it. */
  linksPerDay: number;
};

const DEFAULT_LINKS_PER_ADDRESS = 3;
const DEFAULT_LINKS_PER_DAY = 50;

function cap(name: "linksPerAddress" | "linksPerDay", value: number | undefined, fallback: number) {
  const resolved = value ?? fallback;
  if (!Number.isInteger(resolved) || resolved < 1) {
    throw new Error(`signUp.${name} must be a positive integer`);
  }
  return resolved;
}

/** The caps, or null when sign-up is closed. Throws when a cap is not a positive integer. */
export function resolveSignUp(signUp: SignUp | undefined): SignUpCaps | null {
  if (!signUp?.open) return null;
  return {
    linksPerAddress: cap("linksPerAddress", signUp.linksPerAddress, DEFAULT_LINKS_PER_ADDRESS),
    linksPerDay: cap("linksPerDay", signUp.linksPerDay, DEFAULT_LINKS_PER_DAY),
  };
}

const DAY_MS = 86_400_000;
const PRUNE_AFTER_DAYS = 2;

/** Counts the mails of an app with sign-up open. Both methods throw when the table cannot be read or written. */
export type LinkLimiter = {
  /** Counts one request for `email` (already normalised) and answers whether its link may be mailed. */
  admit(email: string, hasAccount: boolean): Promise<boolean>;
  /** Whether the day's count has reached `linksPerDay`. */
  paused(): Promise<boolean>;
};

/**
 * An address counts per window, `windowSeconds` long and starting at a multiple of it since the epoch; the app counts per UTC day.
 *
 * Keys hold a keyed hash of the address, so the table names no one.
 *
 * A count stays once written, whatever follows.
 */
export function createLinkLimiter(opts: {
  // biome-ignore lint/suspicious/noExplicitAny: the app's schema type is the app's; these tables are ours.
  db: NodePgDatabase<any>;
  table: SignUpLimitTable;
  secret: string;
  caps: SignUpCaps;
  windowSeconds: number;
  now?: () => Date;
}): LinkLimiter {
  const { db, table, secret, caps, windowSeconds } = opts;
  const now = opts.now ?? (() => new Date());
  const windowMs = windowSeconds * 1000;

  const dayStart = () => new Date(Math.floor(now().getTime() / DAY_MS) * DAY_MS);

  // One statement, so requests arriving together each get their own count.
  async function add(key: string, windowStart: Date): Promise<number> {
    const [row] = await db
      .insert(table)
      .values({ key, windowStart, count: 1 })
      .onConflictDoUpdate({
        target: [table.key, table.windowStart],
        set: { count: sql`${table.count} + 1` },
      })
      .returning({ count: table.count });
    if (!row) throw new Error("sign_up_limit returned no count");
    return row.count;
  }

  return {
    async admit(email, hasAccount) {
      const key = `address:${createHmac("sha256", secret).update(email).digest("hex")}`;
      const window = new Date(Math.floor(now().getTime() / windowMs) * windowMs);
      if ((await add(key, window)) > caps.linksPerAddress) return false;

      const day = dayStart();
      const count = await add("day", day);

      if (count === 1) {
        try {
          // Kept: the last two days, and every address window still running (its length plus a day).
          const keepMs = Math.max(PRUNE_AFTER_DAYS * DAY_MS, windowMs + DAY_MS);
          await db.delete(table).where(lt(table.windowStart, new Date(day.getTime() - keepMs)));
        } catch (error) {
          console.error("sign_up_limit: could not delete old rows", error);
        }
      }

      if (count === caps.linksPerDay) {
        console.warn(
          `Sign-up: the day's cap of ${caps.linksPerDay} sign-in links is reached; addresses with no account get no link until the next UTC day.`,
        );
      }

      return hasAccount || count <= caps.linksPerDay;
    },

    async paused() {
      const [row] = await db
        .select({ count: table.count })
        .from(table)
        .where(and(eq(table.key, "day"), eq(table.windowStart, dayStart())));
      return row !== undefined && row.count >= caps.linksPerDay;
    },
  };
}
