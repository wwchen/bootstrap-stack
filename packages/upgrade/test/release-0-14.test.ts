import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  appFrom,
  changed,
  expectedText,
  filesIn,
  read,
  snapshot,
  stackVersion,
  tempDir,
  templateConfig,
  upgrade,
} from "./helpers/app.ts";

const fixtures = fileURLToPath(new URL("./fixtures/release-0-14/", import.meta.url));

/** A fixture app on 0.13, with `extra` files over it. */
const app = (fixture: string, extra: Record<string, string> = {}) =>
  appFrom(join(fixtures, fixture), { extra });
/** An app of only `files`, with the template's stack.config.ts unless they hold one. */
const bare = (files: Record<string, string>) =>
  appFrom(tempDir(), { extra: { "stack.config.ts": templateConfig("minimal"), ...files } });
/** A package.json on 0.13's packages, sign-in's among them when `signIn`. */
const pkg = (signIn: boolean) =>
  `${JSON.stringify(
    {
      name: "bare",
      private: true,
      type: "module",
      dependencies: Object.fromEntries(
        [
          "@wwchen/stack",
          ...(signIn ? ["@wwchen/stack-auth"] : []),
          "@wwchen/stack-db",
          "@wwchen/stack-fe",
          "@wwchen/stack-infra",
          ...(signIn ? ["@wwchen/stack-notify"] : []),
        ].map((name) => [name, "0.13.0"]),
      ),
    },
    null,
    2,
  )}\n`;

const SCHEMA = "src/db/schema.ts";
const AUTH = "src/lib/auth.ts";
const template = (path: string) => read(join(fixtures, "template-0-13"), path);

describe("0.14's step", () => {
  it("adds assumeEvent, and the config createAuth takes", async () => {
    const root = app("template-0-13");
    const before = snapshot(root);
    const { code, out, err } = await upgrade(root);
    expect(err).toBe("");
    expect(code).toBe(0);
    const expected = join(fixtures, "expected", "template-0-13");
    const edited = changed(before, snapshot(root));
    expect(edited).toEqual(filesIn(expected));
    for (const path of edited) expect(read(root, path), path).toBe(expectedText(expected, path));
    expect(out).toBe(
      [
        `stack-upgrade: rewritten for @wwchen/stack ${stackVersion} in 2 files:`,
        `  ${SCHEMA}`,
        `  ${AUTH}`,
      ].join("\n"),
    );
  });

  it("changes nothing on a second run", async () => {
    const root = app("template-0-13");
    await upgrade(root);
    const once = snapshot(root);
    const second = await upgrade(root);
    expect(second.code).toBe(0);
    expect(snapshot(root)).toEqual(once);
    expect(second.out).toBe("stack-upgrade: nothing to change");
    expect(second.pnpm).toEqual([]);
  });

  it("imports the config relative to the file, and the table under the name the file gives the others", async () => {
    const auth = [
      'import { createAuth } from "@wwchen/stack-auth";',
      'import { betterAuthProvider } from "@wwchen/stack-auth/better-auth";',
      'import { account, session, user, verification } from "../db/schema.ts";',
      'import { db } from "./db.ts";',
      "",
      "export const auth = createAuth({",
      "  provider: betterAuthProvider({",
      "    db,",
      "    tables: { appUser: user, session, account, verification },",
      '    baseURL: "http://localhost:3000",',
      '    secret: "secret",',
      "  }),",
      "});",
      "",
    ].join("\n");
    const schema = [
      'import { authTables } from "@wwchen/stack-auth/better-auth";',
      "",
      'export const { appUser: user, session, account, verification } = authTables({ userTable: "user" });',
      "",
    ].join("\n");
    const root = bare({
      "package.json": pkg(true),
      "stack.config.ts": template("stack.config.ts"),
      "src/server/auth.ts": auth,
      [SCHEMA]: schema,
    });
    const { code, err } = await upgrade(root);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(read(root, SCHEMA)).toContain(
      "export const { appUser: user, session, account, verification, assumeEvent } = authTables(",
    );
    const after = read(root, "src/server/auth.ts");
    expect(after).toContain(
      'import { account, assumeEvent, session, user, verification } from "../db/schema.ts";\nimport { authConfig } from "../stack/settings.ts";\nimport { db } from "./db.ts";',
    );
    expect(after).toContain(
      "    tables: { appUser: user, session, account, verification, assumeEvent },",
    );
    expect(after).toContain("  }),\n  // `stack.config.ts`'s settings for sign-in");
    expect(after).toContain("\n  config: authConfig,\n});");
  });

  it("adds the table on a line of its own where the schema names one table a line", async () => {
    const schema = [
      'import { authTables } from "@wwchen/stack-auth/better-auth";',
      "",
      "export const {",
      "  appUser,",
      "  session,",
      "  account,",
      "  verification,",
      "} = authTables();",
      "",
    ].join("\n");
    const root = bare({
      "package.json": pkg(true),
      "stack.config.ts": template("stack.config.ts"),
      [SCHEMA]: schema,
    });
    expect((await upgrade(root)).code).toBe(0);
    expect(read(root, SCHEMA)).toBe(
      schema.replace("  verification,\n", "  verification,\n  assumeEvent,\n"),
    );
  });

  it("says what to do with a tables object it cannot read", async () => {
    const auth = template(AUTH).replace(
      "tables: { appUser, session, account, verification },",
      "tables: { ...rest },",
    );
    const root = bare({
      "package.json": pkg(true),
      "stack.config.ts": template("stack.config.ts"),
      [AUTH]: auth.replace(
        'import { mailer } from "./mail.ts";',
        'import { mailer } from "./mail.ts";\nimport { rest } from "./tables.ts";',
      ),
      [SCHEMA]: template(SCHEMA),
    });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    const said = out.split("\n").filter((line) => line.includes(`${AUTH}:`));
    expect(said).toEqual([
      `stack-upgrade: ${AUTH}:14: betterAuthProvider's tables is not an object the upgrade can read; add sign-in's assumeEvent table to it, which the app's schema exports with the others from authTables()`,
    ]);
    // `config` is added all the same.
    expect(read(root, AUTH)).toContain("\n  config: authConfig,\n});");
    expect(read(root, AUTH)).toContain('import { authConfig } from "../stack/settings.ts";');
  });

  it("says what to do with createAuth's options it cannot read", async () => {
    const auth = [
      'import { createAuth, type CreateAuthOptions } from "@wwchen/stack-auth";',
      "",
      "declare const options: CreateAuthOptions;",
      "export const auth = createAuth({ ...options });",
      "",
    ].join("\n");
    const root = bare({
      "package.json": pkg(true),
      "stack.config.ts": template("stack.config.ts"),
      [AUTH]: auth,
    });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(out.split("\n").filter((line) => line.includes(`${AUTH}:`))).toEqual([
      `stack-upgrade: ${AUTH}:4: createAuth's options are not an object the upgrade can read: move an \`assume\` in them to authSettings({ assume }) in stack.config.ts, and pass createAuth \`config: authConfig\`, imported from "../stack/settings.ts"`,
    ]);
    expect(read(root, AUTH)).toBe(auth);
  });

  it("leaves an app without sign-in alone", async () => {
    const schema = [
      'import { pgTable, text } from "drizzle-orm/pg-core";',
      "",
      'export const widgets = pgTable("widgets", { id: text("id").primaryKey() });',
      "",
    ].join("\n");
    const root = bare({ "package.json": pkg(false), [SCHEMA]: schema });
    const before = snapshot(root);
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(out).toBe("stack-upgrade: nothing to change");
    expect(snapshot(root)).toEqual(before);
  });
});
