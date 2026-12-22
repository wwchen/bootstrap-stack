import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expectTypeOf, it } from "vitest";
import { authTables, betterAuthProvider, type SignUp } from "../src/better-auth/index.ts";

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

  it("names the counting table sign_up_limit", () => {
    const { signUpLimit } = authTables();
    expectTypeOf<(typeof signUpLimit)["_"]["name"]>().toEqualTypeOf<"sign_up_limit">();
  });

  it("does not take sign-up open without the counting table", () => {
    const { signUpLimit, ...five } = authTables();
    const base = {
      db: drizzle.mock(),
      baseURL: "http://localhost:3000",
      secret: "test-secret-that-is-long-enough-for-better-auth",
      // biome-ignore lint/suspicious/noExplicitAny: a type-level check; the mailer is never called.
      mailer: undefined as any,
    };
    // Never called: this body is only type-checked.
    const unused = () => {
      // @ts-expect-error sign-up open needs `signUpLimit` among the tables.
      betterAuthProvider({ ...base, tables: five, signUp: { open: true } });
      betterAuthProvider({ ...base, tables: { ...five, signUpLimit }, signUp: { open: true } });
    };
    expectTypeOf(unused).toBeFunction();
  });

  it("takes sign-up closed with the five tables, and a sign-up chosen at run time with the six", () => {
    const { signUpLimit, ...five } = authTables();
    const base = {
      db: drizzle.mock(),
      baseURL: "http://localhost:3000",
      secret: "test-secret-that-is-long-enough-for-better-auth",
      // biome-ignore lint/suspicious/noExplicitAny: a type-level check; the mailer is never called.
      mailer: undefined as any,
    };
    // Never called: this body is only type-checked.
    const unused = (signUp: SignUp, flag: boolean) => {
      betterAuthProvider({ ...base, tables: five });
      betterAuthProvider({ ...base, tables: five, signUp: { open: false } });
      betterAuthProvider({ ...base, tables: { ...five, signUpLimit }, signUp });
      betterAuthProvider({
        ...base,
        tables: { ...five, signUpLimit },
        signUp: flag ? { open: true } : { open: false },
      });
    };
    expectTypeOf(unused).toBeFunction();
  });
});
