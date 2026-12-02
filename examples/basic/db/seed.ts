// `stack neon seed` runs this against the `seed` branch, the parent of every dev and preview
// branch: fake people and fixture data only, never a real person's. Imported by the CLI with
// Node's type stripping: relative `.ts` imports only.
import { appUser } from "../src/db/schema.ts";
import type { db as appDb } from "../src/lib/db.ts";

export default async function seed(db: typeof appDb): Promise<void> {
  await db
    .insert(appUser)
    .values([
      { name: "Admin", email: "admin@example.com", role: "admin" },
      { name: "Member", email: "member@example.com", role: "user" },
    ])
    .onConflictDoNothing();
}
