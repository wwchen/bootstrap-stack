# Settings That Reach The Running App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An app lists the other origins its pages may load from, and chooses its sign-in page's address, in `stack.config.ts`; `stack sync` writes what the running app needs into one generated module, and the stack's Content-Security-Policy cannot be replaced.

**Architecture:** A package's `runtime` piece gains `settings`: an export's name, its type and its resolved value. `stack sync` writes one export per package into `src/stack/settings.ts`, which the owned `next.config.ts` and `src/proxy.ts` and the app's `src/lib/auth.ts` import. Owned files are then the same text in every app, so `OwnedFile.render` and `src/lib/assume.ts` go. The upgrade moves an app's auth object onto the module and gives every app a `stack.config.ts`.

**Tech Stack:** TypeScript 6, Next.js 16.4, Better Auth 1.7.29, Vitest 5, Biome 2.5.15 (100 columns), Copier 9.19.1, Node 24.

**Spec:** `docs/superpowers/specs/2026-12-23-running-app-settings-design.md`

## Global Constraints

- Repository rules (`CLAUDE.md`): no downstream app named or described anywhere; conventional commit subjects, at most a one-line body; never hard-wrap prose (`node scripts/check-wraps.mjs --fix`); describe what is, never what was.
- Gate before the PR is ready: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm lint && pnpm typecheck && pnpm test`.
- With nothing set, the policy is byte for byte 0.16.0's: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; upgrade-insecure-requests`.
- The kinds, in this order, and their directives: `images` `img-src`, `scripts` `script-src`, `styles` `style-src`, `fonts` `font-src`, `frames` `frame-src`, `media` `media-src`, `connect` `connect-src`, `forms` `form-action`.
- The policy is the `Content-Security-Policy` header alone, compared without regard to case. `Content-Security-Policy-Report-Only` is the app's to use.
- Every message about the policy names the file it found and `coreSettings({ allowedOrigins })`. Every message about a setting names the setting and the value.
- The root of `@wwchen/stack`, each package's `/stack` entry and `@wwchen/stack-auth/proxy` stay light: nothing new loads at import but constants, regular expressions and types.
- `src/stack/settings.ts` has type imports only, holds no secret, and passes the app's `biome ci`.
- `publicPaths` and `assume` are written in `stack.config.ts` as today, mean what they mean today, and keep today's refusal messages.
- The sign-in page's file stays `src/app/(auth)/sign-in/page.tsx`. Better Auth's own routes (`/api/auth/sign-in/…`) are not the page and do not change.
- Every user-facing `docs/` and README claim is true of the code at the end of the branch.

## Review Focus

1. An app whose source mentions the header in a comment, in backticks or quotes: `stack check` passes. An upgrade that fails CI over a comment would hit apps that set no policy. (Task 3 test `leaves a comment that names the header`.)
2. An app that edits `stack.config.ts` and forgets `stack sync`: `stack check` fails and names `src/stack/settings.ts`, so the wrong policy or address never ships unnoticed. (Task 1 test `is stale once stack.config.ts changes`.)
3. An app that passes `createAuth` an `assume` of its own (an object literal, `DEFAULT_ASSUME`) in place of the generated one: the upgrade leaves it and prints what to do, and never swaps the app's choice for the defaults. (Task 7 test `leaves an assume the app wrote itself, and says where it goes`.)
4. An app that lists the sign-in page's address in `publicPaths` too, as a person reading "open to anyone" might: the page is served, and what is under it is open because the app said so. (Task 5 test `serves the page when the address is a public path too`.)
5. A `/sign-in` link whose `next` has a query of its own: the redirect to the address keeps `next` encoded, so the person lands where they were going. (Task 5 test `sends /sign-in to the address with its query as written`.)

---

## File Structure

- `packages/stack/src/stack/core-settings.ts` (new): the core's settings: types, `coreSettings`, the resolution and its refusals, the kinds and their directives, the policy header's name and the advice every policy message ends with.
- `packages/stack/src/stack/contracts.ts`: `GENERATED.settings`, `SettingsExport`, `runtime.settings`; `OwnedFile` loses `render`.
- `packages/stack/src/cli/generate.ts`: the fourth generated module.
- `packages/stack/src/cli/host.ts`, `cli/builtin.ts`: the core built from its settings.
- `packages/stack/src/cli/policy.ts` (new): `stack check`'s check for a policy of the app's own.
- `packages/stack/src/next/config.ts`, `packages/stack/files/next.config.ts`: the policy from the config.
- `packages/auth/src/config.ts` (new): `AuthConfig`, the sign-in page's own path, and the resolution of sign-in's settings, moved out of `stack.ts`.
- `packages/auth/src/{stack,index,types,proxy}.ts`, `src/better-auth/index.ts`, `files/src/…`: the readers.
- `template/`, `copier.yml`: `stack.config.ts` for every app, and tests that follow the address.
- `packages/upgrade/src/release-0-17/` (new), `release-0-14/auth.ts` (tables only), `release-0-11/stack-config.ts`.
- Docs: the READMEs of stack, stack-auth and stack-upgrade, `docs/runbook.md`, `docs/upgrading.md`, the core's and sign-in's blocks, the roadmap's table.

`packages/upgrade`'s tests compare its results with the template, so they fail from Task 4 until Task 7. Every other package's tests pass at the end of every task. The core's tests also check the rendered examples, so a task that changes what `stack sync` writes runs `pnpm example` before them.

---

### Task 1: The core's settings and the generated module

**Files:**
- Create: `packages/stack/src/stack/core-settings.ts`, `packages/stack/test/core-settings.test.ts`
- Modify: `packages/stack/src/stack/contracts.ts`, `packages/stack/src/index.ts`, `packages/stack/src/cli/{generate,builtin,host}.ts`
- Test: `packages/stack/test/{generate,contracts,boundary,host,sync,check}.test.ts`

**Interfaces:**
- Produces, in `core-settings.ts` (the package's root exports `AllowedOrigins`, `CoreSettings`, `CoreConfig` and `coreSettings`):
  - `type AllowedOrigins = { images?: readonly string[]; scripts?: …; styles?: …; fonts?: …; frames?: …; media?: …; connect?: …; forms?: … }`, each key documented with what it covers (the spec's table); `scripts` says that any script from the origin runs with the page's own rights and that a public package CDN serves anyone's.
  - `type CoreSettings = { allowedOrigins?: AllowedOrigins }`; `type CoreConfig = { allowedOrigins: AllowedOrigins }`.
  - `coreSettings(settings: CoreSettings): PackageSettings<CoreSettings>`, for `CORE_PACKAGE`.
  - `resolveCore(settings: CoreSettings | undefined): CoreConfig`: throws one line per problem; keeps only kinds with an entry, in the constraints' order, each origin once.
  - `ORIGIN_DIRECTIVES`: the kinds mapped to their directives, in order. `POLICY_HEADER = "Content-Security-Policy"`; `isPolicyHeader(name: string): boolean`.
- Produces, in `contracts.ts`: `GENERATED.settings = "src/stack/settings.ts"`; `type SettingsExport = { name: string; type: Export; value: object }`; `StackPackage["runtime"].settings?: SettingsExport`.
- `builtinPackage(settings?: CoreSettings): StackPackage`, with `runtime.settings` `{ name: "coreConfig", type: { from: "@wwchen/stack", name: "CoreConfig" }, value: resolveCore(settings) }`.

- [ ] **Step 1: Write the failing tests for the settings, in `core-settings.test.ts`**

```ts
const refusal = (allowedOrigins: unknown) => {
  try {
    resolveCore({ allowedOrigins } as CoreSettings);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("accepted");
};

it("allows no other origin when nothing is set", () => {
  for (const settings of [undefined, {}, { allowedOrigins: {} }, { allowedOrigins: { images: [] } }])
    expect(resolveCore(settings)).toEqual({ allowedOrigins: {} });
});

it("keeps each kind's origins once, the kinds in the policy's order", () => {
  const { allowedOrigins } = resolveCore({
    allowedOrigins: {
      connect: ["wss://live.example.com", "https://api.example.com:8443"],
      images: ["https://a.example", "https://b.example", "https://a.example"],
    },
  });
  expect(allowedOrigins).toEqual({
    images: ["https://a.example", "https://b.example"],
    connect: ["wss://live.example.com", "https://api.example.com:8443"],
  });
  expect(Object.keys(allowedOrigins)).toEqual(["images", "connect"]);
});

it.each([
  ["images", "https://images.example.com/a.png", "https://images.example.com"],
  ["images", "https://images.example.com/", "https://images.example.com"],
  ["images", "https://Images.Example.com", "https://images.example.com"],
  ["images", "https://images.example.com:443", "https://images.example.com"],
  ["images", "https://user:pw@images.example.com", "https://images.example.com"],
  ["images", "https://images.example.com\n", "https://images.example.com"],
  ["connect", "wss://live.example.com:443", "wss://live.example.com"],
])("refuses %s %j and gives its plain form", (kind, entry, plain) => {
  expect(refusal({ [kind]: [entry] })).toBe(
    `stack.config.ts: coreSettings allowedOrigins.${kind} ${JSON.stringify(entry)} is not an origin: write ${JSON.stringify(plain)}.`,
  );
});

it.each([
  "https://a.example;script-src", "https://a.example script-src", "https://*.example.com", "https:", "data:", "blob:",
  "*", "'unsafe-eval'", "", "http://images.example.com", "images.example.com", "wss://live.example.com", "https://[::1]", 7, null,
])("refuses %j, saying what an origin is", (entry) => {
  expect(refusal({ images: [entry] })).toBe(
    `stack.config.ts: coreSettings allowedOrigins.images ${JSON.stringify(entry)} is not an origin: write https:// and a host in lower case, with a port only where it is not 443.`,
  );
});
```

Also: `refusal({ connect: ["*"] })` says `write https:// or wss:// and a host …`; `refusal({ image: [] })` is `stack.config.ts: coreSettings allowedOrigins.image is not a setting: the kinds are images, scripts, styles, fonts, frames, media, connect and forms.`; `refusal({ images: "https://a.example" })` is `stack.config.ts: coreSettings allowedOrigins.images is not a list of origins.`; `resolveCore({ allowedOrigin: {} } as never)` throws `stack.config.ts: coreSettings allowedOrigin is not a setting: it takes allowedOrigins.`; two bad entries give two lines.

- [ ] **Step 2: Write the failing tests for the module**

In `generate.test.ts`, give the `auth` fixture `runtime.settings` with the value below, change `writes the three modules…` to four paths ending in `GENERATED.settings`, add the settings module to `makes the core's modules alone`, and add:

```ts
const SETTINGS_HEADER = "// Owned by @wwchen/stack: `stack sync` writes this file from `stack.config.ts`.\n";

it("writes each package's resolved settings, typed, in package order", () => {
  const core = builtinPackage({ allowedOrigins: { images: ["https://images.example.com"] } });
  expect(byPath([core, db, notify, auth])[GENERATED.settings]).toBe(`${SETTINGS_HEADER}
import type { CoreConfig } from "@wwchen/stack";
import type { AuthConfig } from "@wwchen/stack-auth";

export const coreConfig: CoreConfig = {
  allowedOrigins: {
    images: ["https://images.example.com"],
  },
};

export const authConfig: AuthConfig = {
  signInPath: "/login",
  publicPaths: ["/", "/about"],
  assume: {
    viewAsUser: { production: true, preview: true, development: true },
    signInWithoutMail: { preview: "secret", development: true },
  },
};
`);
});

it("refuses settings JSON would not carry, naming the package", () => {
  for (const value of [{ a: () => 1 }, { a: undefined }, { a: Number.NaN }, { a: new Date(0) }, { a: new Map() }]) {
    const pkg = { name: "@test/a", runtime: { settings: { name: "aConfig", type: { from: "@test/a", name: "A" }, value } } };
    expect(() => generatedModules([builtinPackage(), pkg])).toThrow(
      "@test/a: its settings, aConfig, are not plain data, so `stack sync` cannot write them to src/stack/settings.ts. Nothing was changed.",
    );
  }
});
```

Extend `equals Biome's formatting of each module` and ``passes `biome ci` `` with a core that lists eight origins of 30 characters under `images` (one a line) and a public-path list too long for one line.

In `sync.test.ts`, `is stale once stack.config.ts changes`: sync with `builtinPackage()`, then `sync --check` with `builtinPackage({ allowedOrigins: { images: ["https://a.example"] } })` exits 1 with `stale stack files: src/stack/settings.ts. Run \`stack sync\`.` and leaves the file as it was; the same through `checkCommand` in `check.test.ts`.

In `host.test.ts`: `stack.config.ts` settings for `@wwchen/stack` reach the built-in package (`stack sync` in a `composing({}, …)` app writes the origin into `src/stack/settings.ts`); a refused entry prints `@wwchen/stack: stack.config.ts: coreSettings allowedOrigins.images …` beside another package's problem, then `Nothing was run.`; settings for a package package.json does not list are still refused; an app with no `stack.config.ts` gets `allowedOrigins: {}`.

In `contracts.test.ts`, `GENERATED` gains `settings`. In `boundary.test.ts`, the root's runtime re-exports are `./stack/contracts.ts` and `./stack/core-settings.ts`, and `core-settings.ts` imports only from `./contracts.ts`. In `generate.test.ts`, the built-in package's `runtime` gains `settings` with `{ allowedOrigins: {} }`.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack exec vitest run core-settings generate contracts boundary host sync check`

Expected: FAIL, `core-settings.ts` not found and no `settings` module.

- [ ] **Step 4: Implement `core-settings.ts`**

An entry is an origin when it is a string that matches `/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/` (`(?:https|wss)` for `connect`) and `new URL(entry).origin === entry`; both, because the URL parser accepts `;` in a host and the expression accepts a default port. The plain form is `new URL(entry).origin` where that is itself an origin for the kind.

- [ ] **Step 5: Implement the module in `generate.ts`, and the host's and built-in package's share**

Layout: an object that holds an object or an array goes one key a line; any other object, and an array, goes on one line when it fits 100 columns and one item a line when it does not. A key that is not an identifier is quoted. Plain data is a value that `isDeepStrictEqual(JSON.parse(JSON.stringify(value)), value)` accepts; a throw refuses too. The refusal is a `CliError`. In `loadPackages`, `CORE_PACKAGE` is allowed in `stack.config.ts` and its settings go to `builtinPackage`; what it throws is one more problem, prefixed `@wwchen/stack: `.

- [ ] **Step 6: Run the package's tests**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm --filter @wwchen/stack test && pnpm --filter @wwchen/stack typecheck`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/stack && git commit -m "feat(stack): write packages' settings into src/stack/settings.ts"
```

---

### Task 2: The policy reads the config and refuses an app's own

**Files:**
- Modify: `packages/stack/src/next/config.ts`, `packages/stack/files/next.config.ts`
- Test: `packages/stack/test/next-config.test.ts`, `packages/stack/test/generate.test.ts` (the owned `next.config.ts`'s text)

**Interfaces:**
- Consumes: `CoreConfig`, `ORIGIN_DIRECTIVES`, `POLICY_HEADER`, `isPolicyHeader` from Task 1.
- Produces: `WithStackOptions = { isProduction?: boolean; config?: CoreConfig; tracing?: Record<string, string[]> }`; `cspConnectSrc` is gone. In `core-settings.ts`, `POLICY_ADVICE`, the end of every policy message: `Content-Security-Policy is the stack's to set. List the origins the app needs in coreSettings({ allowedOrigins }) in stack.config.ts, and delete the header here.`

- [ ] **Step 1: Write the failing tests**

`policyOf(config)` is the header's value from `withStack({}, { isProduction: true, config })`.

```ts
it("sends the fixed policy, byte for byte, when no other origin is listed", async () => {
  for (const config of [undefined, { allowedOrigins: {} }]) expect(await policyOf(config)).toBe(FIXED);
});

it("adds each kind's origins after what its directive allows", async () => {
  expect(
    await policyOf({
      allowedOrigins: {
        images: ["https://i.example"], scripts: ["https://s.example"], styles: ["https://c.example"], fonts: ["https://f.example"],
        frames: ["https://p.example"], media: ["https://m.example"], connect: ["https://a.example", "wss://l.example"], forms: ["https://o.example"],
      },
    }),
  ).toBe(
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://s.example; style-src 'self' 'unsafe-inline' https://c.example; img-src 'self' data: https://i.example; font-src 'self' https://f.example; frame-src 'self' https://p.example; media-src 'self' https://m.example; connect-src 'self' https://a.example wss://l.example; form-action 'self' https://o.example; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; upgrade-insecure-requests",
  );
});

it.each([true, false])("refuses a policy of the app's own, production %s", async (isProduction) => {
  for (const key of ["Content-Security-Policy", "content-security-policy"]) {
    const headers = async () => [
      { source: "/x", headers: [{ key: "X-App", value: "1" }] },
      { source: "/y", headers: [{ key, value: "default-src *" }] },
    ];
    await expect(withStack({ headers }, { isProduction }).headers?.()).rejects.toThrow(
      `next.config.app.ts: headers() for /y: ${POLICY_ADVICE}`,
    );
  }
});

it("leaves the app its report-only policy and the other security headers", …) // both rules come back after the stack's, unchanged
```

`FIXED` is the string in Global Constraints. Remove `lets an app add connect-src origins`, which the second test covers. The owned file's expected text becomes:

```ts
import { withStack } from "@wwchen/stack/next";
import appConfig from "./next.config.app.ts";
import { tracing } from "./src/stack/next.ts";
import { coreConfig } from "./src/stack/settings.ts";

export default withStack(appConfig, { config: coreConfig, tracing });
```

with its first line saying that other origins are `coreSettings({ allowedOrigins })` in `stack.config.ts`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack exec vitest run next-config generate`

Expected: FAIL on the listed origins, the refusal and the owned file's text.

- [ ] **Step 3: Implement**

`frame-src` and `media-src` follow `font-src`, each only when its kind has an origin. The comment on `script-src` that leaves a nonce policy to the app's `src/proxy.ts` says instead that a stricter policy is added here, upstream. The options' comment says what `config` is.

- [ ] **Step 4: Run the package's tests, then commit**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm --filter @wwchen/stack test && pnpm --filter @wwchen/stack typecheck`

Expected: PASS.

```bash
git add packages/stack && git commit -m "feat(stack): list other origins in coreSettings, and refuse an app's own policy"
```

---

### Task 3: `stack check` finds a policy of the app's own

**Files:**
- Create: `packages/stack/src/cli/policy.ts`, `packages/stack/test/policy.test.ts`
- Modify: `packages/stack/src/cli/builtin.ts`

**Interfaces:**
- Consumes: `POLICY_HEADER`, `isPolicyHeader`, `POLICY_ADVICE`.
- Produces: `policyCheck: Check` named `policy`, first in the built-in package's `checks`; `builtin.ts` loads `policy.ts` only when the check runs, as it does the doctor's.

- [ ] **Step 1: Write the failing tests**

`check(files, packages?)` writes `files` in a temporary app, runs `policyCheck.run(ctx)` and answers the thrown message or `null`.

```ts
const SETS = 'export const GET = () => new Response("", { headers: { "content-security-policy": "x" } });\n';

it("names every file that sets the header", async () => {
  expect(
    await check({
      "vercel.json": JSON.stringify({ headers: [{ source: "/(.*)", headers: [{ key: "Content-Security-Policy", value: "x" }] }] }),
      "src/middleware.ts": "res.headers.set('Content-Security-Policy', v);\n",
      "src/app/files/route.ts": SETS,
      "src/lib/quiet.ts": "export {};\n",
    }),
  ).toBe(`vercel.json, src/app/files/route.ts, src/middleware.ts: ${POLICY_ADVICE}`);
});

it("leaves a comment that names the header", async () => {
  expect(
    await check({
      "src/a.ts": '// The `Content-Security-Policy` is the stack\'s.\n/** "Content-Security-Policy" */\nexport {};\n',
      "src/b.ts": 'export const why = "the Content-Security-Policy header refuses it";\n',
    }),
  ).toBeNull();
});

it("leaves the report-only header, files the stack owns and files outside src", async () => {
  const owner: StackPackage = { name: "@test/a", files: [{ path: "src/owned.ts", source: new URL("file:///unused") }] };
  expect(
    await check({ "src/a.ts": SETS.replace("policy", "policy-report-only"), "src/owned.ts": SETS, "tests/unit/csp.test.ts": SETS }, [owner]),
  ).toBeNull();
});

it("passes an app with no vercel.json and no src", async () => expect(await check({})).toBeNull());
```

Also: a string after a URL string on one line (`const u = "https://a.example"; h.set("Content-Security-Policy", v)`) is found, as is one on the line after `<p>don't</p>`; a `vercel.json` that is not JSON throws `vercel.json: is not JSON: …`. In `check.test.ts`, one end-to-end line: `@wwchen/stack: policy: src/middleware.ts: Content-Security-Policy is the stack's to set. …`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack exec vitest run policy check`

Expected: FAIL, `policy.ts` not found.

- [ ] **Step 3: Implement**

Read every `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` and `.cjs` file under `src/`, but those in a composed package's `files` and in `GENERATED`, in path order after `vercel.json`. The core has no TypeScript parser, so comments and strings are matched together, left to right, and only a string that is exactly the name counts:

```ts
const TOKENS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
```

In `vercel.json`, a `headers[].headers[].key` that is the name counts. The module's comment says that a name put together at run time gets past it, and that it is there to catch a mistake.

- [ ] **Step 4: Run the package's tests, then commit**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm --filter @wwchen/stack test && pnpm --filter @wwchen/stack typecheck`

Expected: PASS.

```bash
git add packages/stack && git commit -m "feat(stack): fail stack check on a policy of the app's own"
```

---

### Task 4: Sign-in's config, and the auth object that takes it

**Files:**
- Create: `packages/auth/src/config.ts`, `packages/auth/test/{config,sign-in-actions}.test.ts`
- Modify: `packages/auth/src/{stack,index,types}.ts`, `packages/auth/src/better-auth/index.ts`, `packages/auth/files/src/app/(auth)/actions.ts`, `packages/auth/files/src/app/api/auth/without-mail/route.ts`, `template/src/lib/{% if sign_in %}auth.ts{% endif %}.jinja`
- Delete: `packages/auth/files/src/lib/assume.ts`
- Test: `packages/auth/test/*.test.ts` and `test/helpers/auth.ts`, `packages/stack/test/{example,toolchain}.test.ts`

**Interfaces:**
- Consumes: `runtime.settings` from Task 1.
- Produces, in `config.ts`: `SIGN_IN_PAGE = "/sign-in"`; `type AuthConfig = { signInPath: string; publicPaths: readonly string[]; assume: AssumeConfig }`, exported as a type from the package's root; `resolveAuth(settings: { signInPath?: string; publicPaths?: readonly string[]; assume?: AssumeSettings }): AuthConfig`, which throws one line per problem, each starting `stack.config.ts: authSettings `.
- `AuthSettings` gains `signInPath?: string`. Sign-in's `runtime.settings` is `{ name: "authConfig", type: { from: "@wwchen/stack-auth", name: "AuthConfig" }, value: resolveAuth(settings) }`.
- `CreateAuthOptions.config: AuthConfig`, required, in place of `assume`. `StackAuth.signInPath: string`.
- `AuthProvider.signIn`: `magicLink(email, next, refusedAt: string)`, `oauth(providerId, next, refusedAt: string)`, `linkWithoutMail(email, next, refusedAt: string)`. `refusedAt` is the path and query a refused link or sign-in lands on; `createAuth` passes `` `${config.signInPath}?next=${encodeURIComponent(next)}` ``, the same address `requireSession` redirects to. The provider names no page.
- Test helper, in `test/helpers/auth.ts`: `authConfig(over: Partial<AuthConfig> = {}): AuthConfig`, over `resolveAuth({})`.

- [ ] **Step 1: Write the failing tests for the settings, in `config.test.ts`**

```ts
it("resolves to the page's own path, no public page and the default assume settings", () => {
  expect(resolveAuth({})).toEqual({ signInPath: "/sign-in", publicPaths: [], assume: DEFAULT_ASSUME });
});

it.each(["/login", "/account/sign_in", "/a-b~c", "/sign-in", "/sign-in-here", "/apis"])("takes %s", (signInPath) => {
  expect(resolveAuth({ signInPath }).signInPath).toBe(signInPath);
});

it.each(["/", "", "login", "/login/", "//login", "/log in", "/login?x=1", "/login.html", "/.."])("refuses %j, which is not an address", (signInPath) => {
  expect(() => resolveAuth({ signInPath })).toThrow(
    `stack.config.ts: authSettings signInPath ${JSON.stringify(signInPath)} is not an address for the sign-in page: write it as /segment or /segment/segment, in letters, digits and - _ ~, with no trailing /.`,
  );
});

it.each([["/api", "/api"], ["/api/login", "/api"], ["/_next/login", "/_next"], ["/sign-in/now", "/sign-in"]])("refuses %s, under %s", (signInPath, taken) => {
  expect(() => resolveAuth({ signInPath })).toThrow(
    `stack.config.ts: authSettings signInPath ${JSON.stringify(signInPath)} is under ${taken}, which is taken: choose another address.`,
  );
});
```

Move the `publicPaths` and `assume` refusals from `stack.test.ts` here with their messages unchanged. In `stack.test.ts`: `src/lib/assume.ts` leaves the owned list; `gives the running app its resolved settings` checks `runtime.settings` for `{ signInPath: "/login", publicPaths: ["/"], assume: { impersonate: { production: false } } }`; the `assume` render tests go.

- [ ] **Step 2: Write the failing tests for the address, with `config: authConfig({ signInPath: "/login" })`**

- `auth.test.ts`: `auth.signInPath` is `/login`; `requireSession("/things?x=1")` ends in `redirect:/login?next=%2Fthings%3Fx%3D1`; the recording provider's calls are `["pat@example.com", "/things?x=1", "/login?next=%2Fthings%3Fx%3D1"]` for a link and `["google", "/things", "/login?next=%2Fthings"]` for Google.
- `better-auth.test.ts`: a link asked for with `refusedAt` `/login?next=%2Fthings` and opened twice lands on `/login` with `next=/things` and an `error`; Google for an unknown address lands on `/login` with `error=signup_disabled`.
- `without-mail-route.test.ts`: a refused form goes to `/login?failed=refused&next=%2Freports`, and `auth.signInWithoutMail`'s link, opened twice, lands on `/login?next=%2Freports&error=…`.
- `sign-in-actions.test.ts` (new, over a stand-in `@/lib/auth` as in `assume-actions.test.ts`): `requestMagicLink` ends in `/login?sent=1&next=%2F` and `signOut` in `/login`.

Every existing test that expects `/sign-in` stays as it is, with `authConfig()`.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack-auth exec vitest run config stack auth better-auth without-mail sign-in-actions`

Expected: FAIL, `config.ts` not found.

- [ ] **Step 4: Implement**

`stack.ts` keeps `authSettings`, the loader check and the commands; `PAGE_PATH`, its message and the `assume` wrapping move to `config.ts`, and `withAssume`, its constants and `inlineObject` go. `config.ts` imports `assume/config.ts` and nothing else. `src/proxy.ts`'s splice stays until Task 5. In the owned files, the helper `signInPath(code, next)` builds on `auth.signInPath` and takes the name `signInPage`.

- [ ] **Step 5: Move the callers and the template**

Each `createAuth({ provider, assume: X })` in `packages/auth/test` becomes `config: authConfig({ assume: X })`, or `authConfig()` where `X` is `DEFAULT_ASSUME`; direct provider calls pass `"/sign-in?next=%2F"` (their own `next`, encoded). The template's `auth.ts` imports `import { authConfig } from "../stack/settings.ts";` after the schema's import, and ends:

```ts
  // `stack.config.ts`'s settings for sign-in, which `stack sync` writes to `../stack/settings.ts`: the sign-in page's address, the pages anyone may see, and who may view the app as a user, impersonate someone and sign in without mail.
  config: authConfig,
});
```

`example.test.ts` checks that import in `examples/basic`, that `examples/basic/src/stack/settings.ts` exports `coreConfig` and `authConfig`, that `examples/minimal`'s exports `coreConfig` alone, and that neither has `src/lib/assume.ts`. `toolchain.test.ts` drops `src/lib/assume.ts` from sign-in's owned files.

- [ ] **Step 6: Run the tests**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm typecheck && pnpm --filter @wwchen/stack-auth test && pnpm --filter @wwchen/stack test`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/auth packages/stack/test template && git commit -m "feat(auth): createAuth takes sign-in's config from src/stack/settings.ts"
```

---

### Task 5: The request hook serves the page at its address

**Files:**
- Modify: `packages/auth/src/proxy.ts`, `packages/auth/files/src/proxy.ts`, `packages/auth/src/stack.ts`, `packages/stack/src/stack/contracts.ts`, `packages/stack/src/cli/owned.ts`
- Test: `packages/auth/test/{proxy,stack}.test.ts`, `packages/stack/test/{sync,example}.test.ts`

**Interfaces:**
- Consumes: `AuthConfig`, `SIGN_IN_PAGE` from Task 4.
- Produces: `sessionProxy(opts?: { signInPath?: string; publicPaths?: readonly string[] })`; `proxyMatcher` without `sign-in(?:/|$)`; `OwnedFile = { path: string; source: URL }`.

- [ ] **Step 1: Write the failing tests in `proxy.test.ts`**

`rewrittenTo(response)` reads `x-middleware-rewrite` as a path and query, or `null`; `COOKIE` is a session cookie.

```ts
describe("with another address", () => {
  const proxy = sessionProxy({ signInPath: "/account", publicPaths: ["/", "/about"] });

  it("serves the page at the address, to anyone, and at nothing under it", () => {
    for (const cookie of [undefined, COOKIE]) {
      expect(rewrittenTo(proxy(request("/account?next=%2Fx", cookie)))).toBe("/sign-in?next=%2Fx");
      expect(rewrittenTo(proxy(request("/account/", cookie)))).toMatch(/^\/sign-in\/?$/);
    }
    expect(redirectedTo(proxy(request("/account/settings")))).toBe("/account?next=%2Faccount%2Fsettings");
    expect(rewrittenTo(proxy(request("/account/settings", COOKIE)))).toBeNull();
  });

  it("sends /sign-in to the address with its query as written", () => {
    for (const cookie of [undefined, COOKIE]) {
      const response = proxy(request("/sign-in?next=%2Fthings%3Fx%3D1&failed=refused", cookie));
      expect(response.status).toBe(307); // keeps the method
      expect(redirectedTo(response)).toBe("/account?next=%2Fthings%3Fx%3D1&failed=refused");
    }
    expect(redirectedTo(proxy(request("/sign-in/")))).toMatch(/^\/account\/?$/);
  });

  it("leaves what is under /sign-in open where it is", () => {
    expect(redirectedTo(proxy(request("/sign-in/help")))).toBeNull();
    expect(rewrittenTo(proxy(request("/sign-in/help")))).toBeNull();
  });

  it("serves the page when the address is a public path too", () => {
    const both = sessionProxy({ signInPath: "/account", publicPaths: ["/account"] });
    expect(rewrittenTo(both(request("/account")))).toBe("/sign-in");
    expect(redirectedTo(both(request("/account/settings")))).toBeNull();
  });
});
```

Change `takes a sign-in path and public paths` to expect `/login` rewritten to `/sign-in`. In `proxyMatcher`'s tests, `/sign-in` and `/sign-in/x` match. With the default address, `/sign-in` and `/sign-in?next=%2Fx` are neither redirected nor rewritten, and `/sign-in-help` still asks for a session.

In `stack.test.ts`, `ships each owned file as it is written, whatever the settings`: sign-in's `files` for `{ auth }` equal its `files` for settings that set everything. The `publicPaths` render tests go. In `sync.test.ts`, the two `render` tests go. In `example.test.ts`: every owned file recorded in both examples' `stack.files.json`, but the generated modules, has the same text in both.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack-auth exec vitest run proxy stack`

Expected: FAIL, `/account` is let through and `/account/settings` too.

- [ ] **Step 3: Implement**

Compare the path without one trailing `/`. The two new steps come first and only when the address is not `SIGN_IN_PAGE`; the address leaves the list of open paths, which holds the public paths alone. `EXCLUDED` keeps `sign-in(?:\/|$)` and is no longer the matcher's list: its comment and the matcher's say so, and the matcher's says it holds nothing an app can set. The owned `src/proxy.ts` is:

```ts
import { sessionProxy } from "@wwchen/stack-auth/proxy";
import { authConfig } from "./stack/settings.ts";

export const proxy = sessionProxy(authConfig);
```

with the new matcher written out and its header comment naming `signInPath` and `publicPaths` in `stack.config.ts`. `withPublicPaths`, `publicPathsConst` and `OwnedFile.render` go.

- [ ] **Step 4: Run the tests**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm typecheck && pnpm --filter @wwchen/stack-auth test && pnpm --filter @wwchen/stack test && pnpm --dir examples/basic test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/auth packages/stack && git commit -m "feat(auth): serve the sign-in page at the address an app chooses"
```

---

### Task 6: The template: a `stack.config.ts` for every app

**Files:**
- Rename: `template/stack.config.ts` to `template/stack.config.ts.jinja`
- Modify: `copier.yml`, `template/src/app/api/{% if connections %}connections{% endif %}/[provider]/start/route.ts`, `template/tests/integration/routes.test.ts.jinja`, `template/tests/integration/{% if connections %}connections.test.ts{% endif %}`
- Test: `packages/stack/test/{copier-tasks,toolchain,litmus}.test.ts`

**Interfaces:**
- Consumes: `coreSettings` (Task 1), `auth.signInPath` (Task 4).
- Produces: the text of a new app's `stack.config.ts`, which Task 7 writes too.

- [ ] **Step 1: Write the failing tests**

- `copier-tasks.test.ts`: `stack.config.ts` leaves `SIGN_IN_FILES`; every rendered app has it, with `coreSettings({ allowedOrigins: {} })`, and has `authSettings(` exactly when it has sign-in. In `never writes into them on update`, the next release's file is `stack.config.ts.jinja`.
- `toolchain.test.ts`, `no template file writes out the sign-in page's address`: no file under `template/` matches ``/\/sign-in(?=["'`?#])/``, so an app that sets another address edits nothing.
- `litmus.test.ts`: in a copy of `examples/basic` whose `stack.config.ts` sets `signInPath: "/login"` and `publicPaths: ["/about"]`, and in a copy of `examples/minimal` whose `stack.config.ts` lists `images: ["https://images.example.com"]`, `stack check` fails until `stack sync` has run, then passes, and `stack sync` changed `src/stack/settings.ts` alone.

- [ ] **Step 2: Run them to see them fail**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm --filter @wwchen/stack exec vitest run copier-tasks toolchain litmus`

Expected: FAIL, an app without sign-in has no `stack.config.ts`, and three template files write out `/sign-in`.

- [ ] **Step 3: Write the template's files**

`stack.config.ts.jinja`:

```ts
// The settings this app gives the stack packages its package.json lists: the `stack` CLI finds the packages there, and `stack sync` writes their marked blocks into AGENTS.md, CLAUDE.md, .gitignore and .env.example, and what the running app reads of these settings into src/stack/settings.ts. Run it after a change here. Scaffolded once; the app's own from then on.
import { coreSettings, defineStack } from "@wwchen/stack";
{% if sign_in %}import { authSettings } from "@wwchen/stack-auth/stack";
{% endif %}
export default defineStack({
  settings: [
    // Other origins this app's pages load from, by kind, as in `images: ["https://images.example.com"]`. A production build refuses every origin that is not here; `pnpm dev` does not.
    coreSettings({ allowedOrigins: {} }),
{%- if sign_in %}
    authSettings({ auth: () => import("./src/lib/auth.ts").then((m) => m.auth) }),
{%- endif %}
  ],
});
```

The connect route builds its address from `auth.signInPath`. `routes.test.ts.jinja` expects `` `redirect:${auth.signInPath}?sent=1&next=%2F` `` with `auth` from `load()`. `connections.test.ts` gives its stand-in `signInPath: authConfig.signInPath`, from `@/stack/settings`, and expects that path. In `copier.yml`, the `not sign_in` exclusion of `stack.config.ts`, its comment's clause and its mention in `sign_in`'s help go; the update exclusion stays.

- [ ] **Step 4: Run the tests**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm lint && pnpm typecheck && pnpm --filter @wwchen/stack test && pnpm --dir examples/basic test && pnpm --dir examples/minimal test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add copier.yml template packages/stack/test && git commit -m "feat(template): give every app a stack.config.ts"
```

---

### Task 7: The upgrade

**Files:**
- Create: `packages/upgrade/src/release-0-17/{index,auth}.ts`, `packages/upgrade/test/release-0-17.test.ts`, `packages/upgrade/test/fixtures/release-0-17/{template-0-16,expected/template-0-16}/`
- Modify: `packages/upgrade/src/{index,paths,syntax}.ts`, `src/release-0-14/{index,auth}.ts`, `src/release-0-11/{env,stack-config}.ts`
- Test: `packages/upgrade/test/{release,suite,release-0-11,release-0-14}.test.ts` and their `expected/` fixtures

**Interfaces:**
- Consumes: the template's `auth.ts` (Task 4) and `stack.config.ts` (Task 6), whose texts the upgrade writes.
- Produces: `authConfigEdit(ts, sf, path): FileChange` in `release-0-17/auth.ts`, run last of the source edits. `GENERATED_SETTINGS = "src/stack/settings.ts"` in `paths.ts`. `release-0-14/auth.ts` exports `authTablesEdit`, the tables alone: a `createAuth` call takes `config` from the new step whatever release the app comes from, so a second run never adds `assume` again. `release-0-11/env.ts`'s `isGenerated` becomes `namesModule(path, specifier, target)`, and the helpers both steps need (`callsOf`) move to `syntax.ts`.

- [ ] **Step 1: Build the fixture**

`template-0-16` is the app `copier copy --vcs-ref v0.16.0` renders with sign-in, reduced to `package.json`, `stack.config.ts`, `stack.files.json`, `src/lib/auth.ts`, `src/lib/assume.ts` and `src/db/schema.ts`; its `stack.config.ts` sets `publicPaths: ["/", "/about"]` and `assume: { impersonate: { production: false } }`. `expected/template-0-16` holds `src/lib/auth.ts` alone.

- [ ] **Step 2: Write the failing tests in `release-0-17.test.ts`**

- `moves createAuth onto the config`: the edited files are exactly `expected/`'s, the output names `src/lib/auth.ts` as rewritten and holds no line to do by hand; after `stackSync(root)`, `src/lib/assume.ts` is gone, `src/stack/settings.ts` holds `publicPaths: ["/", "/about"]` and `production: false`. The typecheck of an upgraded app is `release.test.ts`'s and `suite.test.ts`'s, which cover `config`.
- `changes nothing on a second run`, as in `release-0-14.test.ts`.
- `keeps a comment of the app's own above assume`.
- `leaves an assume the app wrote itself, and says where it goes`, for `assume: { … }` and `assume: DEFAULT_ASSUME`: the file is unchanged, and the one line is `src/lib/auth.ts:<n>: createAuth's assume is not the settings \`stack sync\` wrote: move them to authSettings({ assume }) in stack.config.ts, and pass createAuth \`config: authConfig\`, imported from "../stack/settings.ts"`.
- `says what to do with createAuth's options it cannot read`: `…: createAuth's options are not an object the upgrade can read; pass it \`config: authConfig\`, imported from "../stack/settings.ts", which \`stack sync\` writes from stack.config.ts's settings`.
- `says what to do where the file already names something authConfig`.
- `points out another file that imports src/lib/assume.ts`, by a relative path and by `@/lib/assume`, on every run while it does: `src/app/x.ts:<n>: src/lib/assume.ts goes: take \`authConfig.assume\` from "../stack/settings.ts"`. A file with a line about its `createAuth` gets no second line about the import.
- `writes stack.config.ts for an app that has none`: with sign-in the text is `examples/basic/stack.config.ts`, without it `examples/minimal/stack.config.ts`; the output says `stack.config.ts: written`, with sign-in `stack.config.ts: written, with @wwchen/stack-auth's settings`.
- `leaves an app's own stack.config.ts`.

In `release-0-11.test.ts`, `deletes stack.config.ts when no package needs settings` becomes `gives a 0.10 config that no package takes settings from the template's`: the file is `examples/minimal/stack.config.ts`; one with code of the app's own is left, with a line that says to make its default export `defineStack({ settings: [] })`. In `release.test.ts`, the comparison with `template/stack.config.ts` is with `examples/basic/stack.config.ts`. In `release-0-14.test.ts` and `suite.test.ts`, the expected auth objects take `config`. A test whose app has no `stack.config.ts`, and which is not about writing one, gives it the minimal example's.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack-upgrade test`

Expected: FAIL, `assume` left in the auth object.

- [ ] **Step 4: Implement**

For each `createAuth` call from `@wwchen/stack-auth`: with `config`, nothing. With an `assume` whose value the file imports from `src/lib/assume.ts`, the property becomes `config: authConfig`; the comment above it becomes the template's when it is, word for word, the one 0.14's step or the template wrote; the import becomes `authConfig`'s, placed as `importEdit` places one. With neither, `config: authConfig` and the comment are added as 0.14's step added `assume`. Anything else is a line. `stack-config.ts` writes the template's two texts from one function of whether the app lists sign-in; its header comment, `HEADER` and the run's opening comment in `index.ts` say what is true now.

- [ ] **Step 5: Run the tests**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm --filter @wwchen/stack-upgrade test && pnpm typecheck`

Expected: PASS, with every fixture's second run changing nothing and both examples unchanged.

- [ ] **Step 6: Commit**

```bash
git add packages/upgrade && git commit -m "feat(upgrade): move an app onto src/stack/settings.ts"
```

---

### Task 8: Documentation and the rules every app gets

**Files:**
- Modify: `README.md`, `packages/stack/README.md`, `packages/auth/README.md`, `packages/upgrade/README.md`, `docs/runbook.md`, `docs/upgrading.md`, `packages/stack/blocks/{AGENTS,CLAUDE}.md`, `packages/auth/blocks/{AGENTS,CLAUDE}.md`
- Test: `packages/stack/test/agent-rules.test.ts`

**Interfaces:** none.

- [ ] **Step 1: Write the failing test**

In `agent-rules.test.ts`: both of the core's blocks name `coreSettings({ allowedOrigins })` and say no code sets `Content-Security-Policy`; no file under `packages/*/blocks`, no package's README but the upgrade's, and not `docs/runbook.md` names `src/lib/assume.ts`.

Run: `pnpm --filter @wwchen/stack exec vitest run agent-rules`

Expected: FAIL.

- [ ] **Step 2: Write each document**

- **Core's blocks, "Security", one rule:** another origin a page loads from goes in `coreSettings({ allowedOrigins })` in `stack.config.ts`, then `stack sync`; no code sets `Content-Security-Policy`; a page that works under `pnpm dev` and not on a preview is usually missing an origin.
- **`packages/stack/README.md`:** a section "Other origins" with the spec's table of kinds, the entry's rules, the `scripts` warning, what `forms` covers, `next/image`'s `images.remotePatterns`, and that there is no policy in development; `stack sync`'s row and the generated modules gain `src/stack/settings.ts`; `stack check`'s row gains the policy; the package contract gains `runtime.settings` and loses `render`; what the root exports; `stack.config.ts` is still optional.
- **`packages/auth/README.md`:** `signInPath` beside `publicPaths` (one path and nothing under it, `/sign-in` leads to it, what is refused, the page's file does not move, `auth.signInPath` for the app's code); `config: authConfig` in the `createAuth` example and wherever `assume` is passed; the owned-files list.
- **Sign-in's blocks, rule 7:** `stack sync` writes `assume` to `src/stack/settings.ts`; code that needs the sign-in page's address uses `auth.signInPath`.
- **`README.md`:** principle 4 says an app whose packages take no settings has no `stack.config.ts`; every app has one, with the core's settings in it.
- **`packages/upgrade/README.md`:** what the 0.17 step writes, in place of the `assume` and "deleted" sentences.
- **`docs/runbook.md`:** in §1, `stack.config.ts` is every app's, with its two settings; in §4's list, an app that sets a policy moves its origins into `allowedOrigins`.
- **`docs/upgrading.md`, "0.17: settings that reach the running app":** what the upgrade rewrites; the lines it leaves; by hand to upgrade, only an app that sets the policy itself; by hand to set `signInPath` in an app made before 0.17 (tests and the connect route take `auth.signInPath`; the app's own redirect from the address to `/sign-in` goes first, or the two loop); the order. The 0.14 section's lines about `src/lib/assume.ts` say `src/stack/settings.ts`, because one run brings an app from any release to this one.

- [ ] **Step 3: Check and commit**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm lint && pnpm --filter @wwchen/stack exec vitest run agent-rules`

Expected: PASS.

```bash
git add README.md docs packages && git commit -m "docs: other origins, the sign-in page's address and the 0.17 upgrade"
```

---

### Task 9: Proof on production builds, the roadmap's table and the gate

**Files:**
- Modify: `docs/superpowers/specs/2026-12-21-three-kinds-of-app-roadmap.md`

**Interfaces:** none. The scripts and apps of this task are scratch, outside the repository. An app in scratch takes this branch's packages from `pnpm pack` tarballs through `overrides` in its `pnpm-workspace.yaml`.

- [ ] **Step 1: A new site's policy, in Chromium, on `pnpm build && pnpm start`**

Two local HTTPS origins with a certificate the test browser is told to accept, one listed under `images`, `scripts` and `frames`, one not. Expected: the listed image, script and frame load; each unlisted one is refused with a policy violation in the console. A policy in `next.config.app.ts` stops `pnpm dev` and `pnpm build`, each printing the file and `coreSettings({ allowedOrigins })`.

- [ ] **Step 2: The sign-in page at `/login`, in Chromium, on a production build, with and without JavaScript**

An anonymous visit to `/things?x=1`, asking for a link, opening it, reusing it, signing out, and `/sign-in?next=/things`. Expected: each ends at `/login` or where it was going, and no response on the way redirects to `/sign-in`; and the app, new but for `signInPath` in `stack.config.ts` and a `stack sync`, passes its own `pnpm test`. Then with `/account` as the address and a page at `src/app/(app)/account/settings/page.tsx`, with `trailingSlash` off and on: 200 to someone signed in, a redirect to the address for anyone else.

- [ ] **Step 3: An app on 0.16 goes through the upgrade**

Render `v0.16.0` with sign-in, set `publicPaths` and `assume`, commit, then run Copier's tasks from this branch in order: the upgrade, `stack db:upgrade`, `stack sync`. Expected: nothing printed to do by hand; `pnpm typecheck && pnpm lint && pnpm test` and `stack check` pass; the policy header equals the one the app sent before.

- [ ] **Step 4: The three kinds of app, created again, and the roadmap's table**

Create the site, the members' site and the worker from this branch's template and run each one's gate, `stack check` and build. Fill the table in again at this branch: the first row that names the Content-Security-Policy as what stops a site changes to what stops one now. Project 2 says "Released in 0.17.0" only in the release's own follow-up, not here.

- [ ] **Step 5: The gate**

Run: `export PATH=$HOME/.local/bin:$PATH; pnpm example && pnpm lint && pnpm typecheck && pnpm test`

Expected: exit 0.

- [ ] **Step 6: Commit, push and describe the pull request**

```bash
git add docs && git commit -m "docs: measure the three kinds of app with settings that reach the running app"
```

The pull request's title becomes `feat(stack)!: settings that reach the running app`: `createAuth`'s `assume` goes, and a breaking change before 1.0 releases a minor, 0.17.0. Its description lists what changed and what the person merging must know: an app that sets the policy itself fails its build or `stack check` until its origins move, `createAuth` takes `config`, and the upgrade does the rest.
