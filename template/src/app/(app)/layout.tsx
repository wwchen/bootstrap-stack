import { Button } from "@wwchen/stack/ui";
import type { ReactNode } from "react";
import { signOut } from "@/app/(auth)/actions";
import { auth } from "@/lib/auth";

/**
 * Every signed-in page. `requireSession()` is the real check (the proxy only looks for a cookie):
 * anyone without a session goes to sign-in.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user } = await auth.requireSession();

  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-3">
        <span className="text-emphasis">Signed in as {user.email}</span>
        <form action={signOut}>
          <Button type="submit" variant="tertiary" size="sm" iconStart="log-out">
            Sign out
          </Button>
        </form>
      </header>
      <main className="mx-auto w-full max-w-page p-6">{children}</main>
    </>
  );
}
