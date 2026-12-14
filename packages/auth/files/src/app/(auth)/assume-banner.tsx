// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// The banner an acting admin always sees: whom they impersonate, and whether they may only see, or that they view the app as a user, with the way back. The `(app)` layout places it above the header.
import { Banner, Button } from "@wwchen/stack-fe";
import { auth } from "@/lib/auth";
import { stopActing } from "./actions";

/** Nothing unless the session is acting. It reads the real session, so it renders while an impersonation may only see. */
export async function AssumeBanner() {
  const { acting } = await auth.assume.options();
  if (!acting) return null;
  const text =
    acting.mode === "view_as_user"
      ? "Viewing as a user"
      : `Impersonating ${acting.impersonating.email}${acting.mode === "see" ? " (see only)" : ""}`;
  return (
    <Banner
      status="warning"
      page
      actions={
        <form action={stopActing}>
          <Button type="submit" variant="secondary" size="sm">
            Back to me
          </Button>
        </form>
      }
    >
      {text}
    </Banner>
  );
}
