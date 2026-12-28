// `stack user:create <email> [--admin] [--preview]` adds a real user to sign in as, through the app's own auth object (the loader `authSettings({ auth })` gives `stack.config.ts`). Sign-in creates a user only where the app opens sign-up, and never an admin; this is how the first admin exists. A duplicate email is an error, not a silent no-op.
//
// `stack user:first-admin <email>` makes someone an admin only while nobody is one, and `--check` says whether anyone is: what `stack launch` runs against production, and safe to run twice.
//
// `stack user:role <email> <admin|user> [--preview]` changes an existing user's role the same way.
//
// `stack user:remove <email> [--preview]` removes a user, with their sessions and linked accounts, the same way.
//
// Where: like `stack with-neon`, your Neon dev branch unless DATABASE_URL or ENV_FILE says otherwise. Production is a deliberate `ENV_FILE=<production env file>` (docs/runbook.md). `--preview` is the shared `preview` branch, where a developer adds only their own email so they can sign in on a preview deployment; `stack neon reset-preview` drops it.
//
// The `stack` CLI loads this module only when one of these commands runs, so it may load the database package's branch helpers.
import type { CommandContext } from "@wwchen/stack";
import { databaseEnv, loadAppEnv } from "@wwchen/stack-db/branches";
import { normaliseEmail } from "../email.ts";
import type { StackAuth } from "../index.ts";
import type { AppUser, Role } from "../types.ts";

/** What the commands use of the app's auth object. */
export type AuthUsers = Pick<StackAuth, "users">;
/** Loads the app's auth object; called only once the command's database is set. */
export type AuthLoader = () => Promise<AuthUsers>;

const PREVIEW_FLAG = "--preview";
const CHECK_FLAG = "--check";
const NOT_AUTH = "stack.config.ts: the `auth` setting must load a StackAuth.";

/**
 * The app's `auth.users`, with the database every command here uses: the dev branch's connection (when nothing else names a database), or the `preview` branch's with `--preview`, wins over `.env` (or the file ENV_FILE names), which fills in only what is still unset. The app's modules read process.env, which is the CLI's `ctx.env`, so this sets it before loading them.
 */
async function appUsers(
  ctx: CommandContext,
  preview: boolean,
  load: AuthLoader,
): Promise<Partial<StackAuth["users"]>> {
  Object.assign(ctx.env, await databaseEnv(ctx, { preview }));
  loadAppEnv(ctx);
  const auth = (await load()) as Partial<AuthUsers> | undefined;
  if (!auth?.users) throw new Error(NOT_AUTH);
  return auth.users;
}

export async function userCreate(
  ctx: CommandContext,
  args: string[],
  load: AuthLoader,
): Promise<number> {
  const admin = args.includes("--admin");
  const preview = args.includes(PREVIEW_FLAG);
  const [email, ...rest] = args.filter((arg) => arg !== "--admin" && arg !== PREVIEW_FLAG);
  if (!email || rest.length > 0) {
    ctx.error("usage: stack user:create <email> [--admin] [--preview]");
    return 2;
  }

  const users = await appUsers(ctx, preview, load);
  if (!users.add) throw new Error(NOT_AUTH);
  try {
    const user = await users.add(email, admin ? "admin" : "user");
    ctx.log(
      preview
        ? `created ${user.email}${admin ? " as an admin" : ""} on preview: sign in on a preview with a magic link. \`stack neon reset-preview\` drops it.`
        : `created ${user.email}${admin ? " as an admin" : ""}. They can sign in now.`,
    );
    return 0;
  } catch (error) {
    if (error instanceof Error && error.name === "DuplicateUserError") {
      throw new Error(`${error.message}. Nothing changed.`);
    }
    throw error;
  }
}

// What `user:first-admin` says last, which `stack launch` reads.
/** It changed nothing. */
export const HAS_ADMIN = "There is an admin already. Nothing changed.";
/** It made `email`, in its one form, an admin. */
export const madeFirstAdmin = (email: string) =>
  `${email} is the first admin. They can sign in now.`;

const isAdmin = ({ role }: AppUser) => role === "admin";

/**
 * `stack user:first-admin <email>`: makes the address an admin when nobody is one, adding the user or changing their role; when someone is, it changes nothing and does not say who. `--check` changes nothing either: its last line is `yes` or `no`, whether there is an admin.
 */
export async function userFirstAdmin(
  ctx: CommandContext,
  args: string[],
  load: AuthLoader,
): Promise<number> {
  const check = args.includes(CHECK_FLAG);
  const [email = "", ...rest] = args.filter((arg) => arg !== CHECK_FLAG);
  const wanted = normaliseEmail(email);
  // One that begins with "-" is a mistyped flag.
  if (check ? args.length > 1 : !wanted || wanted.startsWith("-") || rest.length > 0) {
    ctx.error("usage: stack user:first-admin <email> | --check");
    return 2;
  }

  const users = await appUsers(ctx, false, load);
  if (!users.list || !users.add || !users.setRole || !users.remove) throw new Error(NOT_AUTH);
  const before = await users.list();
  const hasAdmin = before.some(isAdmin);
  if (check) {
    ctx.log(hasAdmin ? "yes" : "no");
    return 0;
  }
  if (hasAdmin) {
    ctx.log(HAS_ADMIN);
    return 0;
  }

  const there = before.find((user) => user.email === wanted);
  if (there) await users.setRole(there.id, "admin");
  const { id } = there ?? (await users.add(email, "admin"));

  // Someone else may have become an admin since the list was read: then this one is put back as it was. Of two that find each other here, the app's rule that it keeps its last admin leaves one.
  const others = (await users.list()).some((user) => isAdmin(user) && user.id !== id);
  if (others) {
    try {
      await (there ? users.setRole(id, "user") : users.remove(id));
      ctx.log(HAS_ADMIN);
      return 0;
    } catch (error) {
      if (!(error instanceof Error && error.name === "LastAdminError")) throw error;
    }
  }
  ctx.log(madeFirstAdmin(wanted));
  return 0;
}

const ROLES: readonly Role[] = ["admin", "user"];
const isRole = (value: string | undefined): value is Role => ROLES.includes(value as Role);

/**
 * `stack user:role <email> <admin|user>`. The email is matched as it is stored (trimmed, lower-cased). The rule that the app always keeps an admin is `setRole`'s, enforced in its own transaction: its refusal is reported as is, and nothing changes.
 */
export async function userRole(
  ctx: CommandContext,
  args: string[],
  load: AuthLoader,
): Promise<number> {
  const preview = args.includes(PREVIEW_FLAG);
  const [email, role, ...rest] = args.filter((arg) => arg !== PREVIEW_FLAG);
  if (!email || !isRole(role) || rest.length > 0) {
    ctx.error("usage: stack user:role <email> <admin|user> [--preview]");
    return 2;
  }

  const users = await appUsers(ctx, preview, load);
  if (!users.list || !users.setRole) throw new Error(NOT_AUTH);
  const wanted = email.trim().toLowerCase();
  const user = (await users.list()).find((u: AppUser) => u.email === wanted);
  if (!user) {
    throw new Error(
      `no user with the email ${wanted}; add them with \`stack user:create\`. Nothing changed.`,
    );
  }
  const as = role === "admin" ? "an admin" : "a user";
  if (user.role === role) {
    ctx.log(`${user.email} is already ${as}. Nothing changed.`);
    return 0;
  }
  try {
    await users.setRole(user.id, role);
  } catch (error) {
    if (error instanceof Error && error.name === "LastAdminError") {
      throw new Error(
        `${error.message}: ${user.email} is the only admin. Make someone else an admin first. Nothing changed.`,
      );
    }
    throw error;
  }
  ctx.log(`${user.email} is now ${as}.`);
  return 0;
}

/**
 * `stack user:remove <email>`. The email is matched as it is stored (trimmed, lower-cased). `remove` deletes the user, their sessions and their linked accounts in one transaction and keeps the app's last admin: its refusal is reported as is, as is the database's when a table of the app's own still references the user, and nothing changes.
 */
export async function userRemove(
  ctx: CommandContext,
  args: string[],
  load: AuthLoader,
): Promise<number> {
  const preview = args.includes(PREVIEW_FLAG);
  const [email, ...rest] = args.filter((arg) => arg !== PREVIEW_FLAG);
  if (!email || rest.length > 0) {
    ctx.error("usage: stack user:remove <email> [--preview]");
    return 2;
  }

  const users = await appUsers(ctx, preview, load);
  if (!users.list || !users.remove) throw new Error(NOT_AUTH);
  const wanted = email.trim().toLowerCase();
  const user = (await users.list()).find((u: AppUser) => u.email === wanted);
  if (!user) throw new Error(`no user with the email ${wanted}. Nothing changed.`);
  try {
    await users.remove(user.id);
  } catch (error) {
    if (error instanceof Error && error.name === "LastAdminError") {
      throw new Error(
        `${error.message}: ${user.email} is the only admin. Make someone else an admin first. Nothing changed.`,
      );
    }
    throw error;
  }
  ctx.log(`removed ${user.email}, with their sessions and linked accounts.`);
  return 0;
}
