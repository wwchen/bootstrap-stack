// Owned by @wwchen/stack-auth: `stack sync` writes this file.
//
// An admin's controls for acting: impersonate a user by email, and view the app as a user, each shown only where this environment's `assume` settings allow it. The `(app)` layout places it in the header.
import { Button, TextField } from "@wwchen/stack-fe";
import { auth } from "@/lib/auth";
import { impersonate, viewAsUser } from "./actions";

/** Nothing for anyone who is not an admin, or where the settings allow neither. It judges the real user, so an acting admin can switch to someone else. */
export async function AssumePicker() {
  const options = await auth.assume.options();
  const canView = options.viewAsUser && options.acting?.mode !== "view_as_user";
  if (options.impersonate === false && !canView) return null;
  return (
    <div className="flex items-end gap-2">
      {options.impersonate !== false ? (
        <form action={impersonate} className="flex items-end gap-2">
          <TextField
            label={options.impersonate === "see" ? "Impersonate (see only)" : "Impersonate"}
            name="email"
            type="email"
            placeholder="user@example.com"
            required
          />
          <Button type="submit" variant="tertiary" size="sm">
            Impersonate
          </Button>
        </form>
      ) : null}
      {canView ? (
        <form action={viewAsUser}>
          <Button type="submit" variant="tertiary" size="sm">
            View as a user
          </Button>
        </form>
      ) : null}
    </div>
  );
}
