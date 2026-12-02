// `stack user:create <email> [--admin]` — adds a real user to sign in as, through the app's own auth (`src/lib/auth.ts`, imported from the working directory with Node's type stripping, so it must use relative `.ts` imports). Sign-in never creates users; this is how the first admin exists. A duplicate email is an error, not a silent no-op.
//
// `stack user:role <email> <admin|user>` — changes an existing user's role the same way.
//
// Where: like `stack with-neon`, your Neon dev branch unless DATABASE_URL or ENV_FILE says otherwise. Production is a deliberate `ENV_FILE=<production env file>` (docs/runbook.md). `--preview` is the shared `preview` branch, where a developer adds only their own email so they can sign in on a preview deployment; `stack neon reset-preview` drops it.
import type { AppUser, AuthProvider, Role } from "../auth/types.ts";
import { type Cli, CliError, importApp, loadAppEnv } from "./context.ts";
import { devBranchEnv, PREVIEW, previewBranchEnv } from "./neon.ts";

type Users = Pick<AuthProvider["users"], "add" | "setRole" | "list">;

const PREVIEW_FLAG = "--preview";

/**
 * The app's `auth.users`, with the database every command here uses: the dev branch's connection (when nothing else names a database), or the `preview` branch's with `--preview`, wins over `.env`, which fills in only what is still unset. The app's modules read process.env, so this sets it before importing them.
 */
async function appUsers(cli: Cli, preview: boolean): Promise<Partial<Users>> {
  Object.assign(cli.env, preview ? await previewBranchEnv(cli) : await devBranchEnv(cli));
  loadAppEnv(cli);
  const auth = (await importApp(cli, "src/lib/auth.ts")).auth as
    | { users?: Partial<Users> }
    | undefined;
  if (!auth?.users) throw new CliError("src/lib/auth.ts must export `auth` (a StackAuth).");
  return auth.users;
}

export async function userCreate(cli: Cli, args: string[]): Promise<number> {
  const admin = args.includes("--admin");
  const preview = args.includes(PREVIEW_FLAG);
  const [email, ...rest] = args.filter((arg) => arg !== "--admin" && arg !== PREVIEW_FLAG);
  if (!email || rest.length > 0) {
    cli.error("usage: stack user:create <email> [--admin] [--preview]");
    return 2;
  }

  const users = await appUsers(cli, preview);
  if (!users.add) throw new CliError("src/lib/auth.ts must export `auth` (a StackAuth).");
  try {
    const user = await users.add(email, admin ? "admin" : "user");
    cli.log(
      preview
        ? `created ${user.email}${admin ? " as an admin" : ""} on ${PREVIEW}: sign in on a preview with a magic link. \`stack neon reset-preview\` drops it.`
        : `created ${user.email}${admin ? " as an admin" : ""}. They sign in with a magic link or Google.`,
    );
    return 0;
  } catch (error) {
    if (error instanceof Error && error.name === "DuplicateUserError") {
      throw new CliError(`${error.message}. Nothing changed.`);
    }
    throw error;
  }
}

const ROLES: readonly Role[] = ["admin", "user"];
const isRole = (value: string | undefined): value is Role => ROLES.includes(value as Role);

/**
 * `stack user:role <email> <admin|user>`. The email is matched as it is stored (trimmed, lower-cased). The rule that the app always keeps an admin is `setRole`'s, enforced in its own transaction: its refusal is reported as is, and nothing changes.
 */
export async function userRole(cli: Cli, args: string[]): Promise<number> {
  const preview = args.includes(PREVIEW_FLAG);
  const [email, role, ...rest] = args.filter((arg) => arg !== PREVIEW_FLAG);
  if (!email || !isRole(role) || rest.length > 0) {
    cli.error("usage: stack user:role <email> <admin|user> [--preview]");
    return 2;
  }

  const users = await appUsers(cli, preview);
  if (!users.list || !users.setRole) {
    throw new CliError("src/lib/auth.ts must export `auth` (a StackAuth).");
  }
  const wanted = email.trim().toLowerCase();
  const user = (await users.list()).find((u: AppUser) => u.email === wanted);
  if (!user) {
    throw new CliError(
      `no user with the email ${wanted}; add them with \`stack user:create\`. Nothing changed.`,
    );
  }
  const as = role === "admin" ? "an admin" : "a user";
  if (user.role === role) {
    cli.log(`${user.email} is already ${as}. Nothing changed.`);
    return 0;
  }
  try {
    await users.setRole(user.id, role);
  } catch (error) {
    if (error instanceof Error && error.name === "LastAdminError") {
      throw new CliError(
        `${error.message}: ${user.email} is the only admin. Make someone else an admin first. Nothing changed.`,
      );
    }
    throw error;
  }
  cli.log(`${user.email} is now ${as}.`);
  return 0;
}
