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
const UNREADABLE =
  'createAuth\'s options are not an object the upgrade can read: move an `assume` in them to authSettings({ assume }) in stack.config.ts, and pass createAuth `config: authConfig`, imported from "../stack/settings.ts"';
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

  /** An auth file whose `createAuth` call is `call`, with the stack's assume imported by `imported`. */
  const withCall = (call: string, imported = 'import { assume } from "./assume.ts";') =>
    [
      'import { createAuth } from "@wwchen/stack-auth";',
      imported,
      'import { ours, provider } from "./provider.ts";',
      "",
      `export const auth = ${call};`,
      "",
    ].join("\n");
  const withAuth = (text: string) =>
    bare(true, { [CONFIG]: templateConfig("basic"), [AUTH]: text });

  it("leaves options where what follows assume may hold another", async () => {
    for (const options of [
      "{ provider, assume, ...ours }",
      "{ provider, assume, [ours.key]: ours.value }",
      "{ provider, assume: ours.assume, ...ours }",
    ]) {
      const text = withCall(`createAuth(${options})`);
      const root = withAuth(text);
      const line = `stack-upgrade: ${AUTH}:5: ${UNREADABLE}`;
      expect((await upgrade(root)).out, options).toBe(line);
      expect((await upgrade(root)).out, options).toBe(line);
      expect(read(root, AUTH)).toBe(text);
    }
    // What comes before it gives way to it, and a property the file names is not another.
    for (const options of [
      "{ provider, ...ours, assume }",
      "{ provider, [ours.key]: ours.value, assume }",
      "{ provider, assume, get env() { return ours.env; } }",
    ]) {
      const root = withAuth(withCall(`createAuth(${options})`));
      expect((await upgrade(root)).out, options).toBe(REWRITTEN);
      expect(read(root, AUTH)).toContain(
        `createAuth(${options.replace("assume", "config: authConfig")})`,
      );
    }
  });

  it("leaves an assume whose name the file declares again", async () => {
    for (const [call, imported] of [
      ["(assume: Assume) => createAuth({ provider, assume })", undefined],
      ["({ assume }: Settings) => createAuth({ provider, assume })", undefined],
      ["() => { const assume = ours.assume; return createAuth({ provider, assume }); }", undefined],
      [
        "(roles: Assume) => createAuth({ provider, assume: roles })",
        'import { assume as roles } from "./assume.ts";',
      ],
      [
        "(stack: Settings) => createAuth({ provider, assume: stack.assume })",
        'import * as stack from "./assume.ts";',
      ],
      // A class's `extends` clause holds a value, though TypeScript counts it as a type.
      ["class extends mix((assume: Assume) => createAuth({ provider, assume })) {}", undefined],
    ] as const) {
      const text = withCall(call, imported);
      const root = withAuth(text);
      const line = `stack-upgrade: ${AUTH}:5: ${NOT_SYNCED}`;
      expect((await upgrade(root)).out, call).toBe(line);
      expect((await upgrade(root)).out, call).toBe(line);
      expect(read(root, AUTH)).toBe(text);
    }
  });

  it("says what to do with createAuth's options it cannot read", async () => {
    for (const [options, said] of [
      ["{ ...options }", UNREADABLE],
      ["Object.assign({}, options)", UNREADABLE],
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
      `stack-upgrade: ${AUTH}:13: the file already names something \`authConfig\`; pass createAuth, as \`config\` in place of \`assume\`, the settings \`stack sync\` writes from stack.config.ts, \`authConfig\` from "../stack/settings.ts", under another name`,
    );
    expect(read(root, AUTH)).toBe(text);

    // A call with no `assume` has none to take the place of.
    const without = app({
      [AUTH]: replaced(
        replaced(text, `${assumeComment("./assume.ts")}  assume,\n`, ""),
        'import { assume } from "./assume.ts";\n',
        "",
      ),
    });
    expect((await upgrade(without)).out).toBe(
      `stack-upgrade: ${AUTH}:12: the file already names something \`authConfig\`; pass createAuth, as \`config\`, the settings \`stack sync\` writes from stack.config.ts, \`authConfig\` from "../stack/settings.ts", under another name`,
    );
  });

  it("says what to do where the file declares authConfig again", async () => {
    const text = withCall(
      "(authConfig: Settings) => createAuth({ provider, assume })",
      'import { authConfig } from "../stack/settings.ts";\nimport { assume } from "./assume.ts";',
    );
    const root = withAuth(text);
    expect((await upgrade(root)).out).toBe(
      `stack-upgrade: ${AUTH}:6: the file already names something \`authConfig\`; pass createAuth, as \`config\` in place of \`assume\`, the settings \`stack sync\` writes from stack.config.ts, \`authConfig\` from "../stack/settings.ts", under another name`,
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

  it("removes the import where only a member shares its name", async () => {
    for (const rest of [
      "export const actAs = (email: string) => auth.assume.impersonate(email);",
      "export const labels = { assume: 1 };",
      "export const { assume: acting } = auth;",
      "export class Acting {\n  assume = 1;\n}",
      "export class Acting {\n  assume() {}\n}",
      "export interface Acting {\n  assume: string;\n}",
      "export type Acting = { assume(): void };",
      "export type Act = (assume: string) => void;",
    ]) {
      const root = app({ [AUTH]: `${authBefore}\n${rest}\n` });
      expect((await upgrade(root)).out, rest).toBe(REWRITTEN);
      expect(read(root, AUTH)).toBe(`${authAfter}\n${rest}\n`);
    }
    // A shorthand property reads the import.
    const root = app({ [AUTH]: `${authBefore}\nexport const acting = { assume };\n` });
    expect((await upgrade(root)).out).toBe(`${REWRITTEN}\nstack-upgrade: ${AUTH}:6: ${GOES}`);
    expect(read(root, AUTH)).toContain('import { assume } from "./assume.ts";');
  });

  it("leaves an app's own module that @/lib/assume names", async () => {
    const x = 'import { assume } from "@/lib/assume";\n\nexport const x = assume;\n';
    for (const own of [
      "src/lib/assume/index.ts",
      "src/lib/assume/index.tsx",
      "src/lib/assume.tsx",
      "src/lib/assume.js",
    ]) {
      const auth = withCall(
        "createAuth({ provider, assume })",
        'import { assume } from "@/lib/assume";',
      );
      const root = bare(true, {
        [CONFIG]: templateConfig("basic"),
        [AUTH]: auth,
        [own]: "export const assume = {};\n",
        "src/app/x.ts": x,
      });
      expect((await upgrade(root)).out, own).toBe(`stack-upgrade: ${AUTH}:5: ${NOT_SYNCED}`);
      expect(read(root, AUTH)).toBe(auth);
    }

    // Without sign-in `stack sync` writes no such file.
    const without = bare(false, { [CONFIG]: templateConfig("minimal"), "src/app/x.ts": x });
    expect((await upgrade(without)).out).toBe("stack-upgrade: nothing to change");
  });

  it("ends the lines it writes as the file's own end", async () => {
    const crlf = (text: string) => text.replaceAll("\n", "\r\n");
    const imported = 'import { assume } from "./assume.ts";\n';
    const lastImport = withCall("createAuth({\n  provider,\n  assume,\n})").replace(
      /^import .* from "\.\/provider\.ts";\n/m,
      "",
    );
    for (const [before, after] of [
      [authBefore, authAfter],
      [
        replaced(
          replaced(authBefore, imported, ""),
          `${assumeComment("./assume.ts")}  assume,\n`,
          "",
        ),
        authAfter,
      ],
      [
        lastImport,
        replaced(
          replaced(lastImport, imported, 'import { authConfig } from "../stack/settings.ts";\n'),
          "  assume,",
          "  config: authConfig,",
        ),
      ],
    ] as const) {
      const root = app({ [AUTH]: crlf(before) });
      expect((await upgrade(root)).out).toBe(REWRITTEN);
      expect(read(root, AUTH)).toBe(crlf(after));
      expect((await upgrade(root)).out).toBe("stack-upgrade: nothing to change");
    }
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

  const NEXT_CONFIG = "next.config.ts";
  const PROXY = "src/proxy.ts";
  const OPTION =
    "stack sync writes over this file: list the origins in `cspConnectSrc` under `connect` in coreSettings({ allowedOrigins }) in stack.config.ts";
  const POLICY =
    "stack sync writes over this file, and the Content-Security-Policy in it goes: list its origins in coreSettings({ allowedOrigins }) in stack.config.ts";
  const MARK = "// Owned by @wwchen/stack: `stack sync` writes this file.\n";
  /** An owned `next.config.ts` without the stack's mark, `withStack`'s options being `options`. */
  const nextConfig = (options: string) =>
    [
      'import { withStack } from "@wwchen/stack/next";',
      'import appConfig from "./next.config.app.ts";',
      "",
      `export default withStack(appConfig, ${options});`,
      "",
    ].join("\n");
  /** Sign-in's `src/proxy.ts` without the stack's mark, with `lines` run on each answer. */
  const proxy = (...lines: string[]) =>
    [
      'import { sessionProxy } from "@wwchen/stack-auth/proxy";',
      'import type { NextRequest } from "next/server";',
      "",
      "const session = sessionProxy();",
      "export function proxy(request: NextRequest) {",
      "  const response = session(request);",
      ...lines.map((line) => `  ${line}`),
      "  return response;",
      "}",
      "",
    ].join("\n");
  const HEADER = `response.headers.set("Content-Security-Policy", "img-src https://images.example.com");`;
  /** The lines of a run's output about the file at `path`. */
  const about = (out: string, path: string) =>
    out.split("\n").filter((line) => line.startsWith(`stack-upgrade: ${path}:`));

  it("says where cspConnectSrc's origins go, in an app from 0.10 and in one with a record", async () => {
    const text = nextConfig('{ cspConnectSrc: ["https://api.example.com"] }');
    for (const [root, line, before] of [
      // The stack's mark says that it wrote the file, or the record does.
      [
        appFrom(join(fixtures, "..", "release-0-11", "template-shaped"), {
          extra: { [NEXT_CONFIG]: MARK + text },
        }),
        5,
        MARK + text,
      ],
      [app({ [NEXT_CONFIG]: text }), 4, text],
    ] as const) {
      const said = [`stack-upgrade: ${NEXT_CONFIG}:${line}: ${OPTION}`];
      const { code, out } = await upgrade(root);
      expect(code).toBe(0);
      expect(about(out, NEXT_CONFIG)).toEqual(said);
      expect(read(root, NEXT_CONFIG)).toBe(before);
      // Said on every run until `stack sync` has written the file.
      expect(about((await upgrade(root)).out, NEXT_CONFIG)).toEqual(said);
      stackSync(root);
      expect(read(root, NEXT_CONFIG)).not.toContain("api.example.com");
      expect(about((await upgrade(root)).out, NEXT_CONFIG)).toEqual([]);
    }
  });

  it("says where the origins go of a policy written into a file stack sync writes over", async () => {
    const headers = (name: string) =>
      nextConfig("{}").replace(
        "withStack(appConfig, {})",
        `{\n  ...withStack(appConfig),\n  headers: async () => [{ source: "/", headers: [{ key: ${name}, value: "" }] }],\n}`,
      );
    for (const [path, text, line] of [
      [NEXT_CONFIG, headers('"Content-Security-Policy"'), 6],
      [NEXT_CONFIG, headers("'content-security-policy'"), 6],
      [NEXT_CONFIG, headers("`CONTENT-SECURITY-POLICY`"), 6],
      [PROXY, proxy(HEADER), 7],
      [PROXY, proxy('const headers = { "Content-Security-Policy": "" };'), 7],
    ] as const) {
      const root = app({ [path]: text });
      const said = `stack-upgrade: ${path}:${line}: ${POLICY}`;
      expect((await upgrade(root)).out, text).toBe(`${REWRITTEN}\n${said}`);
      expect(read(root, path)).toBe(text);
      stackSync(root);
      expect((await upgrade(root)).out, text).toBe("stack-upgrade: nothing to change");
    }
  });

  it("says each once a file, at the first place", async () => {
    const root = app({
      [NEXT_CONFIG]: `const cspConnectSrc = ["https://api.example.com"];\nconst policy = "Content-Security-Policy";\n${nextConfig('{ cspConnectSrc, header: "Content-Security-Policy" }')}`,
      [PROXY]: proxy(HEADER, HEADER),
    });
    expect((await upgrade(root)).out).toBe(
      [
        REWRITTEN,
        `stack-upgrade: ${NEXT_CONFIG}:1: ${OPTION}`,
        `stack-upgrade: ${NEXT_CONFIG}:2: ${POLICY}`,
        `stack-upgrade: ${PROXY}:7: ${POLICY}`,
      ].join("\n"),
    );
  });

  it("says nothing of a comment, a report-only policy or a string that mentions the header", async () => {
    const comments =
      '// `cspConnectSrc` and "Content-Security-Policy".\n/** {@link cspConnectSrc} "Content-Security-Policy" */\n';
    const root = app({
      [NEXT_CONFIG]: `${comments}${nextConfig('{ tracing: {}, note: "Content-Security-Policy: none" }')}`,
      [PROXY]: `${comments}${proxy(HEADER.replace("-Policy", "-Policy-Report-Only"))}`,
    });
    expect((await upgrade(root)).out).toBe(REWRITTEN);
  });

  it("leaves a file the stack did not write to the line it has already", async () => {
    const files = {
      [CONFIG]: templateConfig("basic"),
      [AUTH]: authAfter,
      [NEXT_CONFIG]: nextConfig('{ cspConnectSrc: ["https://api.example.com"] }'),
      [PROXY]: proxy(HEADER),
    };
    const move =
      "stack sync writes this file: move your code out of it or delete it, then run stack sync";
    expect((await upgrade(bare(true, files))).out).toBe(
      [`stack-upgrade: ${NEXT_CONFIG}:1: ${move}`, `stack-upgrade: ${PROXY}:1: ${move}`].join("\n"),
    );

    // Without sign-in `src/proxy.ts` is the app's own, and `stack sync` leaves it.
    const own = { [CONFIG]: templateConfig("minimal"), [PROXY]: MARK + proxy(HEADER) };
    expect((await upgrade(bare(false, own))).out).toBe("stack-upgrade: nothing to change");
  });
});
