import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expectTypeOf, it } from "vitest";
import { authTables } from "../src/better-auth/index.ts";

/** Checked by `tsc` (typecheck), not at run time: the user table's name must stay a literal type. */
describe("authTables types", () => {
  it("keeps the user table's name literal, default or configured", () => {
    const byDefault = authTables().appUser;
    const configured = authTables({ userTable: "user" }).appUser;
    // `_` exists only in the types, so these are type-level checks.
    expectTypeOf<(typeof byDefault)["_"]["name"]>().toEqualTypeOf<"app_user">();
    expectTypeOf<(typeof configured)["_"]["name"]>().toEqualTypeOf<"user">();
  });

  it("so a joined select keys each table's columns by its own name", () => {
    const { appUser, session } = authTables({ userTable: "user" });
    const db = drizzle.mock();
    const query = db.select().from(session).innerJoin(appUser, eq(session.userId, appUser.id));
    type Row = Awaited<typeof query>[number];
    expectTypeOf<keyof Row>().toEqualTypeOf<"session" | "user">();
    expectTypeOf<Row["user"]["email"]>().toEqualTypeOf<string>();
  });

  it("has the acting columns on session and the assume_event table", () => {
    const { session, assumeEvent } = authTables();
    expectTypeOf<(typeof session)["$inferSelect"]["impersonatingUserId"]>().toEqualTypeOf<
      string | null
    >();
    expectTypeOf<(typeof session)["$inferSelect"]["viewAsUser"]>().toEqualTypeOf<boolean>();
    expectTypeOf<(typeof assumeEvent)["_"]["name"]>().toEqualTypeOf<"assume_event">();
  });
});
