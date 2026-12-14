// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// Signing in as an existing user without mail, for a lower environment: an email, and on a preview whose settings need it, the secret. The sign-in page places it. It posts natively to `/api/auth/without-mail`, never through a server action: Next fetches a same-host redirect from a server action itself, which would spend the single-use sign-in link and keep its cookie from the browser.
import { Button, TextField } from "@wwchen/stack-fe";
import { auth } from "@/lib/auth";

/** Nothing wherever signing in without mail is off, which is always in production. `next` is where the sign-in lands, already made safe. */
export function SignInWithoutMail({ next }: { next: string }) {
  const mode = auth.withoutMail();
  if (mode === false) return null;
  return (
    <form method="post" action="/api/auth/without-mail" className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <TextField label="Email (without mail)" name="email" type="email" required />
      {mode === "secret" ? (
        <TextField
          label="Preview sign-in secret"
          name="secret"
          type="password"
          autoComplete="off"
          required
        />
      ) : null}
      <Button type="submit" variant="secondary">
        Sign in without mail
      </Button>
    </form>
  );
}
