import { existsSync } from "node:fs";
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
  stackSync,
  stackVersion,
  tempDir,
  templateConfig,
  upgrade,
} from "./helpers/app.ts";

const fixtures = fileURLToPath(new URL("./fixtures/release-0-17/", import.meta.url));
const AUTH = "src/lib/auth.ts";
const CONFIG = "stack.config.ts";

/** The app Copier made from 0.16's template with sign-in, its settings changed from the defaults, with `extra` files over it. */
const app = (extra: Record<string, string> = {}) =>
  appFrom(join(fixtures, "template-0-16"), { extra });
const authBefore = read(join(fixtures, "template-0-16"), AUTH);
const authAfter = read(join(fixtures, "expected", "template-0-16"), AUTH);
/** `text` with `from` replaced, which it must hold. */
function replaced(text: string, from: string, to: string): string {
  expect(text).toContain(from);
  return text.replace(from, () => to);
}

/** An app of only `files`, on 0.16's packages, sign-in's among them when `signIn`. */
const bare = (signIn: boolean, files: Record<string, string>) =>
  appFrom(tempDir(), {
    extra: {
      "package.json": `${JSON.stringify(
        {
          name: "bare",
          private: true,
          type: "module",
          dependencies: Object.fromEntries(
            [
              "@wwchen/stack",
              ...(signIn ? ["@wwchen/stack-auth", "@wwchen/stack-db"] : []),
              "@wwchen/stack-fe",
              "@wwchen/stack-infra",
              ...(signIn ? ["@wwchen/stack-notify"] : []),
            ].map((name) => [name, "0.16.0"]),
          ),
        },
        null,
        2,
      )}\n`,
      ...files,
    },
  });

const REWRITTEN = [
  `stack-upgrade: rewritten for @wwchen/stack ${stackVersion} in 1 file:`,
  `  ${AUTH}`,
].join("\n");
const assumeComment = (from: string) =>
  `  // Who may view the app as a user, impersonate someone and sign in without mail: \`stack.config.ts\`'s settings, which \`stack sync\` writes to \`${from}\`.\n`;
const CONFIG_COMMENT =
  "  // `stack.config.ts`'s settings for sign-in, which `stack sync` writes to `../stack/settings.ts`: the sign-in page's address, the pages anyone may see, and who may view the app as a user, impersonate someone and sign in without mail.\n";
const NOT_SYNCED =
  'createAuth\'s assume is not the settings `stack sync` wrote: move them to authSettings({ assume }) in stack.config.ts, and pass createAuth `config: authConfig`, imported from "../stack/settings.ts"';
const GOES = 'src/lib/assume.ts goes: take `authConfig.assume` from "../stack/settings.ts"';

describe("0.17's step", () => {
  it("moves createAuth onto the config", async () => {
    const root = app();
    const before = snapshot(root);
    const { code, out, err } = await upgrade(root);
    expect(err).toBe("");
    expect(code).toBe(0);
    const expected = join(fixtures, "expected", "template-0-16");
    const edited = changed(before, snapshot(root));
    expect(edited).toEqual(filesIn(expected));
    for (const path of edited) expect(read(root, path), path).toBe(expectedText(expected, path));
    expect(out).toBe(REWRITTEN);

    // `stack sync`, Copier's next task, writes the app's settings where the auth object reads them, and deletes the file they were in.
    stackSync(root);
    expect(existsSync(join(root, "src/lib/assume.ts"))).toBe(false);
    const settings = read(root, "src/stack/settings.ts");
    expect(settings).toContain('publicPaths: ["/", "/about"]');
    expect(settings).toContain("production: false");
    expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
  });

  it("changes nothing on a second run", async () => {
    const root = app();
    await upgrade(root);
    const once = snapshot(root);
    const second = await upgrade(root);
    expect(second.code).toBe(0);
    expect(snapshot(root)).toEqual(once);
    expect(second.out).toBe("stack-upgrade: nothing to change");
    expect(second.pnpm).toEqual([]);
  });

  it("keeps a comment of the app's own above assume", async () => {
    const own = "  // Our support team acts as people from the admin page.\n";
    const theirs = assumeComment("./assume.ts");
    for (const [comment, kept] of [
      [own, own],
      // The stack's comment in the app's words, and the app's comment beside the stack's.
      [
        theirs.replace("Who may view", "Whoever may view"),
        theirs.replace("Who may view", "Whoever may view"),
      ],
      [`${own}${theirs}`, `${own}${CONFIG_COMMENT}`],
      ["", ""],
    ] as const) {
      const root = app({ [AUTH]: replaced(authBefore, theirs, comment) });
      expect((await upgrade(root)).out).toBe(REWRITTEN);
      expect(read(root, AUTH)).toBe(replaced(authAfter, CONFIG_COMMENT, kept));
    }
  });

  it("moves an auth object elsewhere in the app, which imports assume by another specifier and name", async () => {
    const OTHER = "src/server/sign-in/auth.ts";
    for (const [imported, value] of [
      ['import { assume } from "../../lib/assume";', "assume"],
      ['import { assume as settings } from "@/lib/assume";', "assume: settings"],
      ['import * as settings from "@/lib/assume.ts";', "assume: settings.assume"],
    ] as const) {
      const text = [
        'import { createAuth } from "@wwchen/stack-auth";',
        imported,
        'import { provider } from "./provider.ts";',
        "",
        "export const auth = createAuth({",
        "  provider,",
        `${assumeComment("../../lib/assume.ts")}  ${value},`,
        "});",
        "",
      ].join("\n");
      const root = bare(true, { [CONFIG]: templateConfig("basic"), [OTHER]: text });
      const { out } = await upgrade(root);
      const namespace = imported.includes("* as");
      expect(read(root, OTHER), imported).toBe(
        [
          'import { createAuth } from "@wwchen/stack-auth";',
          ...(namespace ? [imported] : []),
          'import { authConfig } from "../../stack/settings.ts";',
          'import { provider } from "./provider.ts";',
          "",
          "export const auth = createAuth({",
          "  provider,",
          `${CONFIG_COMMENT.replace("../stack/", "../../stack/")}  config: authConfig,`,
          "});",
          "",
        ].join("\n"),
      );
      // An import of the whole module is left for a person, and said.
      expect(out.split("\n").filter((line) => line.includes(`${OTHER}:`))).toEqual(
        namespace
          ? [`stack-upgrade: ${OTHER}:2: ${GOES.replace("../stack/", "../../stack/")}`]
          : [],
      );
    }
  });

  it("puts the import where assume's was the file's last", async () => {
    const text = [
      'import { createAuth } from "@wwchen/stack-auth";',
      'import { assume } from "@/lib/assume";',
      "",
      "export const auth = createAuth({ provider: undefined, assume });",
      "",
    ].join("\n");
    const root = bare(true, { [CONFIG]: templateConfig("basic"), [AUTH]: text });
    expect((await upgrade(root)).out).toBe(REWRITTEN);
    expect(read(root, AUTH)).toBe(
      text
        .replace('{ assume } from "@/lib/assume"', '{ authConfig } from "../stack/settings.ts"')
        .replace("assume });", "config: authConfig });"),
    );
  });

  it("takes the name the file already imports authConfig under", async () => {
    const text = [
      'import { createAuth } from "@wwchen/stack-auth";',
      'import { authConfig as config } from "../stack/settings";',
      'import { provider } from "./provider.ts";',
      "",
      "export const auth = createAuth({ provider });",
      "export const { signInPath } = config;",
      "",
    ].join("\n");
    const root = bare(true, { [CONFIG]: templateConfig("basic"), [AUTH]: text });
    expect((await upgrade(root)).out).toBe(REWRITTEN);
    expect(read(root, AUTH)).toBe(replaced(text, "{ provider })", "{ provider, config })"));
  });

  it("reads options that two calls share once", async () => {
    const text = (options: string) =>
      [
        'import { createAuth } from "@wwchen/stack-auth";',
        'import { provider } from "./provider.ts";',
        "",
        `const options = ${options};`,
        "export const auth = createAuth(options);",
        "export const other = createAuth(options);",
        "",
      ].join("\n");
    const before = text("{ provider }");
    const root = bare(true, { [CONFIG]: templateConfig("basic"), [AUTH]: before });
    expect((await upgrade(root)).out).toBe(REWRITTEN);
    expect(read(root, AUTH)).toBe(
      replaced(
        text("{ provider, config: authConfig }"),
        "import { provider }",
        'import { authConfig } from "../stack/settings.ts";\nimport { provider }',
      ),
    );

    const own = text("{ provider, assume: { viewAsUser } }");
    const left = bare(true, { [CONFIG]: templateConfig("basic"), [AUTH]: own });
    expect((await upgrade(left)).out).toBe(`stack-upgrade: ${AUTH}:4: ${NOT_SYNCED}`);
    expect(read(left, AUTH)).toBe(own);
  });

  it("leaves an assume the app wrote itself, and says where it goes", async () => {
    const imported = 'import { assume } from "./assume.ts";\n';
    for (const [text, line] of [
      [
        replaced(
          replaced(authBefore, imported, ""),
          "  assume,\n",
          "  assume: {\n    viewAsUser: { production: true, preview: true, development: true },\n    impersonate: { production: false, preview: false, development: false },\n    signInWithoutMail: { preview: false, development: false },\n  },\n",
        ),
        18,
      ],
      [
        replaced(
          replaced(
            replaced(authBefore, imported, ""),
            "{ createAuth }",
            "{ createAuth, DEFAULT_ASSUME }",
          ),
          "  assume,\n",
          "  assume: DEFAULT_ASSUME,\n",
        ),
        18,
      ],
      [replaced(authBefore, imported, 'import { assume } from "./our-assume.ts";\n'), 19],
      // One made from the generated settings: the file hears of its createAuth, and not of its import too.
      [replaced(authBefore, "  assume,\n", "  assume: { ...assume, viewAsUser },\n"), 19],
    ] as const) {
      const root = app({ [AUTH]: text });
      const { code, out } = await upgrade(root);
      expect(code).toBe(0);
      expect(out).toBe(`stack-upgrade: ${AUTH}:${line}: ${NOT_SYNCED}`);
      expect(read(root, AUTH)).toBe(text);
      // Said on every run while it is there.
      expect((await upgrade(root)).out).toBe(out);
    }
  });

  it("says what to do with createAuth's options it cannot read", async () => {
    for (const [options, said] of [
      [
        "{ ...options }",
        "createAuth's options are not an object the upgrade can read; pass it `config: authConfig`, imported from \"../stack/settings.ts\", which `stack sync` writes from stack.config.ts's settings",
      ],
      // An object it can read, laid out as no edit adds to.
      [
        "{ provider: options.provider,\n}",
        'pass createAuth `config: authConfig`, imported from "../stack/settings.ts", which `stack sync` writes from stack.config.ts\'s settings',
      ],
    ]) {
      const text = [
        'import { createAuth, type CreateAuthOptions } from "@wwchen/stack-auth";',
        "",
        "declare const options: CreateAuthOptions;",
        `export const auth = createAuth(${options});`,
        "",
      ].join("\n");
      const root = app({ [AUTH]: text });
      const { code, out } = await upgrade(root);
      expect(code).toBe(0);
      expect(out).toBe(`stack-upgrade: ${AUTH}:4: ${said}`);
      expect(read(root, AUTH)).toBe(text);
    }
  });

  it("says what to do where the file already names something authConfig", async () => {
    const text = replaced(
      authBefore,
      "export const auth = ",
      "const authConfig = { db, mailer };\nexport const used = authConfig;\n\nexport const auth = ",
    );
    const root = app({ [AUTH]: text });
    const { code, out } = await upgrade(root);
    expect(code).toBe(0);
    expect(out).toBe(
      `stack-upgrade: ${AUTH}:13: the file already names something \`authConfig\`; pass createAuth, as \`config\`, the settings \`stack sync\` writes from stack.config.ts, \`authConfig\` from "../stack/settings.ts", under another name`,
    );
    expect(read(root, AUTH)).toBe(text);
  });

  it("points out another file that imports src/lib/assume.ts", async () => {
    const files = {
      "src/app/x.ts": 'import { assume } from "../lib/assume.ts";\n\nexport const x = assume;\n',
      "src/app/y.ts":
        'import { z } from "zod";\nimport type { assume } from "@/lib/assume";\n\nexport const y = z.custom<typeof assume>();\n',
      "tests/z.test.ts":
        'import { vi } from "vitest";\nimport { assume } from "@/lib/assume";\n\nvi.mock("@/lib/assume", () => ({ assume: {} }));\nexport const z = assume;\n',
      // Neither names the file.
      "src/app/near.ts":
        'import { assume } from "./assume.ts";\nimport { own } from "@/lib/assume-ours";\n\nexport const near = [assume, own, "src/lib/assume.ts"];\n',
    };
    const root = app(files);
    const lines = [
      `stack-upgrade: src/app/x.ts:1: ${GOES}`,
      `stack-upgrade: src/app/y.ts:2: ${GOES}`,
      // A file that names it twice hears of it once.
      `stack-upgrade: tests/z.test.ts:2: ${GOES.replace("../stack/", "../src/stack/")}`,
    ];
    expect((await upgrade(root)).out).toBe([REWRITTEN, ...lines].join("\n"));
    for (const [path, text] of Object.entries(files)) expect(read(root, path), path).toBe(text);
    expect((await upgrade(root)).out).toBe(lines.join("\n"));
    stackSync(root);
    expect((await upgrade(root)).out).toBe(lines.join("\n"));
  });

  it("leaves an app's own src/lib/assume.ts, which stack.files.json does not record, and its imports", async () => {
    const ASSUME = "src/lib/assume.ts";
    const RECORD = "stack.files.json";
    const shaped = join(fixtures, "template-0-16");
    const { [ASSUME]: _, ...recorded } = JSON.parse(read(shaped, RECORD)).files;
    const files = {
      [AUTH]: authBefore,
      [ASSUME]: "export const assume = { impersonate: { production: true } };\n",
      "src/app/x.ts": 'import { assume } from "../lib/assume.ts";\n\nexport const x = assume;\n',
    };
    for (const root of [
      app({ ...files, [RECORD]: `${JSON.stringify({ files: recorded }, null, 2)}\n` }),
      // An app with no record.
      bare(true, {
        ...files,
        [CONFIG]: read(shaped, CONFIG),
        "src/db/schema.ts": read(shaped, "src/db/schema.ts"),
      }),
    ]) {
      const line = `stack-upgrade: ${AUTH}:19: ${NOT_SYNCED}`;
      expect((await upgrade(root)).out).toBe(line);
      expect((await upgrade(root)).out).toBe(line);
      // `stack sync` leaves the file, so what imports it still works.
      stackSync(root);
      expect((await upgrade(root)).out).toBe(line);
      for (const [path, text] of Object.entries(files)) expect(read(root, path), path).toBe(text);
    }
  });

  it("points out an import of src/lib/assume.ts in an app where the file is gone", async () => {
    const x = 'import { assume } from "@/lib/assume";\n\nexport const x = assume;\n';
    const root = bare(true, {
      [CONFIG]: templateConfig("basic"),
      [AUTH]: authAfter,
      "src/app/x.ts": x,
    });
    const line = `stack-upgrade: src/app/x.ts:1: ${GOES}`;
    expect((await upgrade(root)).out).toBe(line);
    expect((await upgrade(root)).out).toBe(line);
    expect(read(root, "src/app/x.ts")).toBe(x);
  });

  it("keeps the import where the auth file uses assume elsewhere, and points it out", async () => {
    const root = app({ [AUTH]: `${authBefore}\nexport const acting = assume.impersonate;\n` });
    const { out } = await upgrade(root);
    expect(read(root, AUTH)).toBe(
      `${replaced(authAfter, 'import { db } from "./db.ts";', 'import { assume } from "./assume.ts";\nimport { db } from "./db.ts";')}\nexport const acting = assume.impersonate;\n`,
    );
    expect(out).toBe(`${REWRITTEN}\nstack-upgrade: ${AUTH}:6: ${GOES}`);
  });

  it("writes stack.config.ts for an app that has none", async () => {
    const signIn = bare(true, { [AUTH]: authAfter });
    expect((await upgrade(signIn)).out).toBe(
      "stack-upgrade: stack.config.ts: written, with @wwchen/stack-auth's settings",
    );
    expect(read(signIn, CONFIG)).toBe(templateConfig("basic"));

    const without = bare(false, {});
    expect((await upgrade(without)).out).toBe("stack-upgrade: stack.config.ts: written");
    expect(read(without, CONFIG)).toBe(templateConfig("minimal"));

    for (const root of [signIn, without]) {
      expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
    }
  });

  it("leaves an app's own stack.config.ts", async () => {
    for (const own of [
      'import { defineStack } from "@wwchen/stack";\n\nexport default defineStack({ settings: [] });\n',
      read(join(fixtures, "template-0-16"), CONFIG),
    ]) {
      const root = bare(own.includes("authSettings"), { [CONFIG]: own });
      expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
      expect(read(root, CONFIG)).toBe(own);
    }
  });
});
