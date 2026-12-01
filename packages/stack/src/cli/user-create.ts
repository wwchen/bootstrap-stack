// `stack user:create <email> [--admin]` — adds a real user to sign in as, through the app's own
// auth (`src/lib/auth.ts`, imported from the working directory with Node's type stripping, so it
// must use relative `.ts` imports). Sign-in never creates users; this is how the first admin
// exists. A duplicate email is an error, not a silent no-op.
import { type Cli, CliError, importApp, loadAppEnv } from "./context.ts";

export async function userCreate(cli: Cli, args: string[]): Promise<number> {
  const admin = args.includes("--admin");
  const [email] = args.filter((arg) => arg !== "--admin");
  if (!email) {
    cli.error("usage: stack user:create <email> [--admin]");
    return 2;
  }

  // The app's modules read process.env; its `.env` fills in what the shell did not set.
  loadAppEnv(cli);
  const auth = (await importApp(cli, "src/lib/auth.ts")).auth as
    | { users?: { add(email: string, role: "admin" | "user"): Promise<{ email: string }> } }
    | undefined;
  if (!auth?.users) throw new CliError("src/lib/auth.ts must export `auth` (a StackAuth).");

  try {
    const user = await auth.users.add(email, admin ? "admin" : "user");
    cli.log(
      `created ${user.email}${admin ? " as an admin" : ""}. They sign in with a magic link or Google.`,
    );
    return 0;
  } catch (error) {
    if (error instanceof Error && error.name === "DuplicateUserError") {
      throw new CliError(`${error.message}. Nothing changed.`);
    }
    throw error;
  }
}
