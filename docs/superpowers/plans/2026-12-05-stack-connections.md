# `@wwchen/stack-connections`: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connected accounts leave the core for a new optional package, `@wwchen/stack-connections`, which a new app can start wired with from a Copier question, and which the 0.13 upgrade adds to every app that used the core's connections.

**Architecture:** `packages/connections` takes the core's `src/connections/` as its `.` and `./env` entries, plus a light `./stack` entry that gives the CLI its blocks, one owned rules file, its env fragment and two `stack doctor` warnings. The core keeps no connections export, peer, block line, variable or check. The template gains a `connections` question whose starter files and generated migration `examples/basic` exercises in CI. The upgrade's `release-0-13/` step adds the package, moves imports and drops `connectionsEnv` from the app's env list.

**Tech Stack:** TypeScript 6 (Node 24 type stripping), pnpm 12 workspace, Vitest 5, Biome 2.5.15, Drizzle ORM 0.45.4 and drizzle-kit 0.31.11, PGlite 0.5.10, the TypeScript compiler API (the upgrade), Copier 9.19.1, GitHub Actions, release-please.

**Spec:** `docs/superpowers/specs/2026-12-05-stack-connections-design.md`. Read it first; this plan argues from it.

## Global Constraints

- The package is `@wwchen/stack-connections` in `packages/connections`, at the suite's version (`0.12.0` in every `package.json` today; release-please bumps it with the rest).
- Its peers, none optional: `@wwchen/stack` `workspace:*`, `@wwchen/stack-db` `workspace:*`, `drizzle-orm` `0.45.4`. Not `@wwchen/stack-auth`. `zod` `4.6.7` is a dependency.
- Its exports: `.` (every name `@wwchen/stack/connections` exports today, unchanged), `./env` (`connectionsEnv`), `./stack`.
- The moved specifiers, exactly: `@wwchen/stack/connections` → `@wwchen/stack-connections`; `@wwchen/stack/connections/env` → `@wwchen/stack-connections/env`.
- The stored token format `v1:<iv>:<tag>:<ciphertext>` is unchanged; `TOKEN_ENCRYPTION_KEY` stays optional in `connectionsEnv`, with no test value.
- The core (`packages/stack`) holds nothing of connected accounts: no export, peer, dev dependency, block line, `.env.example` line, doctor check or README text names `TOKEN_ENCRYPTION_KEY`, `connectionTable`, `createConnections` or `drizzle-orm`, and nothing in it imports or names `@wwchen/stack-connections`. No pass-through export.
- The package's `./stack` entry imports nothing at load but `@wwchen/stack`: no `drizzle-orm`, no `node:crypto`, no `@wwchen/stack/vercel` (that loads only when `stack doctor` runs a check).
- The owned file `.claude/rules/stack-connections.md` has no `paths` key; its front matter's `description` ends `(owned by @wwchen/stack-connections)`, as db's does.
- The release order in both of `release.yml`'s loops: `for name in notify stack fe db auth connections infra upgrade`.
- The repo's rules: rule 9 (describe what is, never what was), no hard-wrapped prose, never name or describe a downstream app. Commits: a conventional subject, at most a one-line body, then the `Co-Authored-By` and `Claude-Session` lines this session's reminder gives.
- Gate per task: `pnpm example && pnpm lint && pnpm -r build && pnpm typecheck && pnpm test`, all green, with Copier 9.19.1 on `PATH`.
- Branch `claude/beautiful-pascal-e10e90-b8u2vf`. One draft PR for the whole plan, titled `feat!: move connected accounts into @wwchen/stack-connections` (0.13.0). Never push to `main`, never merge.

## Review Focus

1. **An app on 0.13 or later that dropped the package but keeps a `TOKEN_ENCRYPTION_KEY` of its own** (in `productionRequired`, or as `env.TOKEN_ENCRYPTION_KEY`). Every later upgrade runs 0.13's step; it must not add the package back. The variable alone counts only on an app that listed no `@wwchen/stack-infra` before the run, which is the sign of an app before 0.10. Test: Task 5.
2. **Every shape of the env's fragment list**: `[...fragments, connectionsEnv]`; `[...fragments, connectionsEnv, appEnv]`; `connectionsEnv` imported under another name (`connectionsEnv as tokens`) or from either path; a 0.10 list `[coreEnv, dbEnv, connectionsEnv, authEnv]`; and a list the edit cannot read. The first collapses to `fragments`, the second keeps `appEnv`, the alias is found, the 0.10 list becomes `fragments`. The unreadable one prints a line that names the "defined twice" failure. Tests: Task 5.
3. **Vercel's variables in the doctor checks**: a key that targets only Preview; one variable for Production and Preview; two variables; a list `truncated` without the key. Only the first warns about Production (the second warns about sharing), and the truncated list is silent. Tests: Task 2.
4. **`copier update --defaults` of an app with sign-in made before the question** gains no connections file, no dependency, and no change to `src/db/schema.ts`. Test: Task 4.
5. **Mocks and strings in an app's tests**: `vi.mock("@wwchen/stack/connections", …)` moves; a subpath the package does not export (`@wwchen/stack/connections/crypto`) and an old path in a plain string are lines to do by hand. Tests: Task 5.

---

## File structure

| File | Responsibility |
|---|---|
| `packages/connections/{package.json,tsconfig.json,tsconfig.build.json,vitest.config.ts,LICENSE,README.md}` | The package, laid out as `packages/db` is |
| `packages/connections/src/{index,crypto,providers,table,env}.ts` | The core's `src/connections/`, moved |
| `packages/connections/src/stack.ts` | The `./stack` entry: blocks, owned file, env fragment, doctor checks |
| `packages/connections/src/doctor.ts` | `productionKeyCheck`, loaded by the entry only when `stack doctor` runs |
| `packages/connections/blocks/{CLAUDE.md,AGENTS.md,env.example}` | The agent rules and the `.env.example` variable |
| `packages/connections/files/.claude/rules/stack-connections.md` | The owned rules file |
| `packages/connections/test/{connections,env,stack,doctor,table-history,boundary}.test.ts`, `test/fixtures/`, `test/helpers/database.ts` | Moved and new tests |
| `template/src/lib/{% if connections %}connections.ts{% endif %}`, `template/src/app/api/{% if connections %}connections{% endif %}/[provider]/{start,callback}/route.ts`, `template/tests/integration/{% if connections %}connections.test.ts{% endif %}` | The starter files |
| `packages/upgrade/src/release-0-13/{index,connections-imports,env}.ts` | The upgrade's 0.13 step |

---

### Task 1: Move the code into `@wwchen/stack-connections`

**Files:**
- Create: `packages/connections/{package.json,tsconfig.json,tsconfig.build.json,vitest.config.ts,LICENSE,README.md}`, `packages/connections/test/boundary.test.ts`
- Move (`git mv`): `packages/stack/src/connections/*` → `packages/connections/src/`; `packages/stack/test/connections.test.ts`, `test/fixtures/{schema.ts,drizzle.config.ts,drizzle/}`, `test/helpers/database.ts` → `packages/connections/test/` at the same relative paths
- Modify: `packages/stack/package.json`; `packages/stack/test/{boundary,toolchain,env,litmus,pack}.test.ts`; `packages/db/test/fixtures/schema.ts`; `release-please-config.json`; `.github/workflows/release.yml`; `packages/stack/test/workflows.test.ts`; `pnpm-lock.yaml`

**Interfaces:**
- Produces: `@wwchen/stack-connections` with `.` → `./dist/index.js` and `./env` → `./dist/env.js` (types beside each), exporting exactly the names listed in the spec's table. Task 2 adds `./stack`.

- [ ] **Step 1: Write the failing core boundary test** in `packages/stack/test/boundary.test.ts`, with its `specifiers()` and `sourceFiles()` helpers:

```ts
const CONNECTIONS = /TOKEN_ENCRYPTION_KEY|connectionTable|createConnections|@wwchen\/stack-connections/;

it("declares no drizzle-orm and no connections export", () => {
  for (const section of ["dependencies", "devDependencies", "peerDependencies", "peerDependenciesMeta"] as const)
    expect(Object.keys(pkg[section] ?? {}).filter((n) => n.startsWith("drizzle-") || n === "@electric-sql/pglite"), section).toEqual([]);
  expect(Object.keys(pkg.exports).filter((key) => key.startsWith("./connections"))).toEqual([]);
});

it("names nothing of connected accounts in src/, blocks/, files/, configs/ or the README", () => {
  for (const file of [...sourceFiles("src"), ...textFiles("blocks"), ...textFiles("files"), ...textFiles("configs"), "README.md"])
    expect(readFileSync(file, "utf8"), file).not.toMatch(CONNECTIONS);
  for (const file of sourceFiles("src"))
    expect(specifiers(file).filter((s) => s.startsWith("drizzle-orm")), file).toEqual([]);
});
```

Delete the test's exception for `src/connections/`. `textFiles(dir)` lists every file under `dir` recursively; add it beside `sourceFiles` if the file has none.

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter @wwchen/stack test test/boundary.test.ts`

Expected: FAIL, listing the `./connections` exports, `drizzle-orm`, and `src/connections/*` and `blocks/*` matches. The block and README matches stay red until Task 2.

- [ ] **Step 3: Create `packages/connections` and move the code.**
  - `package.json`: as `packages/db/package.json` is laid out. Use the Global Constraints' peers and `zod` dependency, `files: ["dist"]` (Task 2 adds `blocks`, `files`), and `build`/`test`/`typecheck` scripts as db's. Dev dependencies: `@electric-sql/pglite` `0.5.10`, `drizzle-kit` `0.31.11`, `drizzle-orm` `0.45.4`, `@types/node` `^24.19.2`, `@wwchen/stack` and `@wwchen/stack-db` `workspace:*`, `typescript` `~6.0.3`, `vitest` `5.0.5`.
  - In the moved code, `index.ts` imports `safeNext` from `@wwchen/stack/http`. The comments that name `@wwchen/stack/connections` name `@wwchen/stack-connections`. `env.ts`'s comment on the key names the package.
  - In the moved tests, imports point at `../src/…`. Move the `connectionsEnv` case of `packages/stack/test/env.test.ts` into `packages/connections/test/env.test.ts`.
  - `README.md`: the core's "Connected accounts" section, moved, with import paths on the package. Add a short "Adding it to an app" section: list the package, `export const connection = connectionTable(appUser);` in `src/db/schema.ts`, then `pnpm exec stack db:upgrade` (or `pnpm db:generate add_connections`).

- [ ] **Step 4: Strip the core's manifest and tests.**
  - `packages/stack/package.json`: remove the exports `./connections` and `./connections/env`; the peer `drizzle-orm` and its `peerDependenciesMeta` entry; and the dev dependencies `drizzle-orm`, `drizzle-kit`, `@electric-sql/pglite`. The core's peers end as `next` and `typescript`.
  - `env.test.ts`: the fragment list becomes `[coreEnv, dbEnv, exampleEnv, packageEnv]`, where `exampleEnv` is a local fragment `{ name: "exampleEnv", schema: { EXAMPLE_KEY: z.string().optional() } }`.
  - `toolchain.test.ts`: the core's peer list is `["next", "typescript"]`. Delete the optional-`drizzle-orm` case.
  - `pack.test.ts` adds `{ dir: "packages/connections", extra: [], bin: false }`. "Every exports entry points into dist" covers the package too.

- [ ] **Step 5: Give db's fixture its own table.** In `packages/db/test/fixtures/schema.ts`, replace the `connectionTable` import with a local `pgTable("connection", …)`: the same columns, `unique` constraints and `user_id` foreign key as `packages/connections/src/table.ts`. Add `it("the fixture's connection table generates 0001_connection.sql unchanged")` to db's schema tests: generating against the fixture history yields no new migration.

- [ ] **Step 6: Wire the release.** Add `packages/connections/package.json` to `release-please-config.json`'s `extra-files`. Both loops in `release.yml` read `for name in notify stack fe db auth connections infra upgrade`, and its comments that list the packages name it. Update `workflows.test.ts`'s package list to match.

- [ ] **Step 7: Run the gate** (`pnpm install` first). Expected: green except the core boundary test's block and README matches, which Task 2 clears. Commit: `feat(connections): move the connections code into @wwchen/stack-connections`.

### Task 2: The package's `./stack` entry and the core's blocks

**Files:**
- Create: `packages/connections/src/{stack,doctor}.ts`, `packages/connections/blocks/{CLAUDE.md,AGENTS.md,env.example}`, `packages/connections/files/.claude/rules/stack-connections.md`, `packages/connections/test/{stack,doctor}.test.ts`
- Modify: `packages/connections/package.json` (`./stack` export, `files: ["dist", "blocks", "files"]`); `packages/stack/blocks/{CLAUDE.md,AGENTS.md,env.example}`; `packages/stack/src/cli/builtin.ts`; `packages/stack/test/{doctor,litmus}.test.ts`; `packages/stack/README.md`; `packages/stack/test/discover.test.ts` (or wherever the host's peer refusal is tested)

**Interfaces:**
- Consumes: `packageBlocks`, `BLOCK_FILES`, `SEVERITY`, `VERCEL_TARGET`, and the types `StackFactory`, `StackPackage`, `DoctorCheck` from `@wwchen/stack`. `previewOwnSecretsCheck` comes from `@wwchen/stack/vercel`.
- Produces: `export default connections satisfies StackFactory` in `src/stack.ts`, returning `name: "@wwchen/stack-connections"`, `doctorChecks: [previewOwnKey, productionKey]`, `blocks` (agents, claude, envExample), `files: [{ path: ".claude/rules/stack-connections.md", … }]`, `runtime: { env: { from: "@wwchen/stack-connections/env", name: "connectionsEnv" } }`. `src/doctor.ts` exports `productionKeyCheck: DoctorCheck`.

- [ ] **Step 1: Write the failing tests.**
  - `test/stack.test.ts`:
    - the entry's blocks are agents, claude and envExample, and each file exists;
    - `files` names `.claude/rules/stack-connections.md`, and its front matter has a `description` ending `(owned by @wwchen/stack-connections)` and no `paths`;
    - `runtime.env` is `{ from: "@wwchen/stack-connections/env", name: "connectionsEnv" }`;
    - after `await import("../src/stack.ts")`, no module whose path matches `/drizzle-orm|\/vercel\//` is loaded. Use the same technique as db's `stack.test.ts`.
  - `test/doctor.test.ts`, with Vercel env metadata `{ key, type: "encrypted", target }` and `truncated` as named. Name each case and its expected messages:
    - `["production","preview"]` on one variable: one warning, the shared-variable one;
    - two variables, one per target: none;
    - Preview only: one warning, whose message contains `TOKEN_ENCRYPTION_KEY` and `openssl rand -base64 32`;
    - no variable and `truncated: true`: none;
    - no variable and `truncated: false`: the Production warning.
  - In the host's tests:
    - an app listing `@wwchen/stack-connections` with `@wwchen/stack-db` installed but not listed is refused with `needs @wwchen/stack-db: \`pnpm add @wwchen/stack-db@…\``;
    - an app listing it with db and without auth loads it, ordered after db.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack-connections test`

Expected: FAIL, "Cannot find module '../src/stack.ts'".

- [ ] **Step 3: Write the entry, the checks, the blocks and the rules file.**
  - `previewOwnKey` is `async (facts) => (await import("@wwchen/stack/vercel")).previewOwnSecretsCheck(["TOKEN_ENCRYPTION_KEY"])(facts)`, as auth's is.
  - `productionKey` is `async (facts) => (await import("./doctor.ts")).productionKeyCheck(facts)`.
  - `productionKeyCheck` returns `[]` when any variable named `TOKEN_ENCRYPTION_KEY` has `VERCEL_TARGET.production` in `target`, or when `facts.truncated`. Otherwise it returns one `SEVERITY.warning` with this exact message: `TOKEN_ENCRYPTION_KEY is not set for Production: the first connect there fails. Make one with \`openssl rand -base64 32\` and keep it forever: a new key makes every stored token unreadable.`
  - Blocks and rules file: the spec's "Blocks and owned file", worded as the db and auth blocks are. The block names where the wiring lives generically, with the new-app paths as an example.
  - `blocks/env.example`: the core's `TOKEN_ENCRYPTION_KEY` lines, moved.

- [ ] **Step 4: Strip the core.**
  - `blocks/CLAUDE.md` and `blocks/AGENTS.md` drop Security rule 4 and renumber 5–6 to 4–5.
  - `blocks/env.example` drops the key's lines.
  - `builtin.ts`'s `PREVIEW_OWN_SECRETS` is `["CRON_SECRET"]`.
  - `doctor.test.ts` drops the `TOKEN_ENCRYPTION_KEY` case.
  - `litmus.test.ts` drops the two `TOKEN_ENCRYPTION_KEY` env entries. Add to "the blocks, .env.example and stack.files.json name no database, sign-in or mail" that they also name no `TOKEN_ENCRYPTION_KEY` and no `stack-connections`.
  - `packages/stack/README.md` drops the two exports, the "Connected accounts" section, the optional peer (line 5 and the peers section) and the key from the doctor paragraph.

- [ ] **Step 5: Run the gate.** Expected: green, including the core boundary test from Task 1. Commit: `feat(connections): give @wwchen/stack-connections its blocks, rules file and doctor checks`.

### Task 3: The table's history test

**Files:**
- Create: `packages/connections/test/table-history.test.ts`
- Modify: nothing else. The fixture history moved in Task 1 (`test/fixtures/drizzle/`)

**Interfaces:**
- Consumes: `contractStatements` from wherever `packages/auth/test/template-migrations.test.ts` imports it, and its pattern for running `drizzle-kit generate` against a history in a scratch copy.

- [ ] **Step 1: Write the tests**, modelled on auth's `template-migrations.test.ts`:
  - `it("connectionTable generates no migration against its history")`: generating from `test/fixtures/schema.ts` in a scratch copy of `test/fixtures/` writes no new `.sql`.
  - `it("its history is additive")`: every statement of every `.sql` in the history passes `contractStatements`.

- [ ] **Step 2: Run them**

Run: `pnpm --filter @wwchen/stack-connections test test/table-history.test.ts`

Expected: PASS against the unchanged table. Then check the test can fail: temporarily rename a column in `src/table.ts` and see it fail. Revert the rename.

- [ ] **Step 3: Commit:** `test(connections): hold connectionTable to its migration history`.

### Task 4: The template's `connections` question and starter files

**Files:**
- Create: `template/src/lib/{% if connections %}connections.ts{% endif %}`, `template/src/app/api/{% if connections %}connections{% endif %}/[provider]/start/route.ts`, `…/[provider]/callback/route.ts`, `template/tests/integration/{% if connections %}connections.test.ts{% endif %}`
- Modify: `copier.yml`; `template/package.json.jinja`; `template/src/{% if database %}db{% endif %}/schema.ts.jinja`; `scripts/render-example.mjs`; root `package.json` (`example`); `.github/workflows/{ci,release}.yml`; `packages/stack/test/{copier-tasks,workflows}.test.ts`

**Interfaces:**
- Consumes: Task 1's `createConnections`, `connectionTable`, `ConnectionProvider`; `safeNext` from `@wwchen/stack/http`; the template's `@/lib/db` (`db`), `@/lib/env` (`env`), `@/lib/auth` (the session lookup its other routes use); `startTestDatabase` from `@wwchen/stack-db/testing`.
- Produces: in `src/lib/connections.ts`:
  - `export const providers: ConnectionProvider[] = [];`
  - `export function connectionsFor(overrides?: { providers?: ConnectionProvider[]; db?: Database; encryptionKey?: string }): Connections`, using `secret: env.BETTER_AUTH_SECRET`, `encryptionKey: env.TOKEN_ENCRYPTION_KEY` and `baseURL: env.APP_URL` unless overridden;
  - `export const connections = connectionsFor();`.

- [ ] **Step 1: Write the failing Copier tests** in `copier-tasks.test.ts`:
  - The per-answers render check (the loop over `packages`) gains `connections`. Expect `src/lib/connections.ts`, both route files and `tests/integration/connections.test.ts` to exist iff `connections`. Expect `@wwchen/stack-connections` in `dependencies` iff `connections`, and `src/db/schema.ts` to include `connectionTable(appUser)` iff `connections`. Add a `{ database, sign_in, mail, connections: true }` combination.
  - `it("refuse connections without sign-in")`: `--data connections=true --data sign_in=false` exits non-zero with the validator's message.
  - `it("default to no connections, so an update of an app made before the question gains nothing")`: render an app with sign-in at `HEAD~` answers (no `connections` key), then `copier update --defaults`. No connections file appears, `package.json` is unchanged, and `src/db/schema.ts` is byte-identical.
  - `it("run db:upgrade on copy, generating the connection migration")`: a copy with `connections` and tasks enabled leaves a `drizzle/*stack_*.sql` that creates `"connection"`. Reuse the task-running harness of the "run in order" test.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack test test/copier-tasks.test.ts`

Expected: FAIL; Copier reports `connections` as an unknown answer, or the files are absent.

- [ ] **Step 3: Add the question and the files.**
  - `copier.yml`: `connections` after `google_sign_in`, `type: bool`, `when: "{{ sign_in }}"`, `default: false`, the spec's help text, and a validator: `{% if connections and not sign_in %}Connected accounts belong to signed-in people: answer sign_in yes, or connections no.{% endif %}`. The "defaults are every package" comment gains its exception and the reason, from the spec.
  - `_skip_if_exists` adds `src/lib/connections.ts`, `src/app/api/connections/[provider]/start/route.ts`, `src/app/api/connections/[provider]/callback/route.ts`.
  - `package.json.jinja`: `{% if connections %}"@wwchen/stack-connections": "{{ stack_version }}",{% endif %}`, after `@wwchen/stack-auth`.
  - `schema.ts.jinja`: under `authTables()`, `{% if connections %}` imports `connectionTable` from `@wwchen/stack-connections` and adds `/** Connected accounts: each signed-in person's token at another service, encrypted. */ export const connection = connectionTable(appUser);`.
  - The start route: a person with no session is redirected to `/sign-in?next=<this path with its query>`. With a session it returns `connections.start(session.user.id, provider, safeNext(searchParams.get("next")))`.
  - The callback route returns `connections.callback(request, session?.user.id ?? null)`.
  - The integration test, per the spec: it `vi.mock`s `@/lib/connections` with `connectionsFor({ providers: [fakeProvider], db: database.db, encryptionKey })` over `startTestDatabase({ schema, migrationsFolder: join(root, "drizzle") })`, and a fake session. It has three cases: start signed out → 307 to sign-in; start then callback → the row's token starts `v1:`, and the redirect lands on `next` with `result=connected`; unknown provider → 404.

- [ ] **Step 4: Render `examples/basic` with it.**
  - `render-example.mjs` gives `basic` `connections: true`, and its comment says so.
  - The root `example` script gains `&& pnpm --dir examples/basic exec stack db:upgrade` before `pnpm --dir examples/basic exec stack sync`.
  - The same step goes before that sync in `ci.yml`'s `check` and `postgres` jobs and in `release.yml`.
  - `workflows.test.ts`'s pinned command chains follow.

- [ ] **Step 5: Run the gate.** Expected: green. `examples/basic` has a `stack_0_12_0` migration creating `connection`, its `stack check` passes, and its `connections.test.ts` passes. Commit: `feat(template): start a new app with connected accounts wired`.

### Task 5: The upgrade's 0.13 step

**Files:**
- Create: `packages/upgrade/src/release-0-13/{index,connections-imports,env}.ts`, `packages/upgrade/test/release-0-13.test.ts`, fixtures under `packages/upgrade/test/fixtures/` for the two app shapes at 0.12 and 0.11
- Modify: `packages/upgrade/src/modules.ts`; `packages/upgrade/src/index.ts`; `packages/upgrade/src/release-0-10/env.ts` (`FRAGMENTS.connections.from`); `packages/upgrade/src/release-0-11/env.ts` (`PACKAGE_FRAGMENTS`, the file comment, the by-hand line); `packages/upgrade/test/{release,release-0-11}.test.ts`

**Interfaces:**
- Consumes: `movePaths`, `NO_CHANGE`, `FileChange`, `Ts` from `../syntax.ts`; `bindingsOf`, `findProperty`, `propertyValue`, `isGenerated`, `generatedFrom` as 0.11's `env.ts` uses them.
- Produces:
  - In `modules.ts`: `CONNECTIONS_PKG = "@wwchen/stack-connections"`. `CONNECTIONS` stays `${STACK}/connections`, the old path.
  - In `release-0-13/index.ts`: `addsConnections(facts: { referencesOldPath: boolean; namesKey: boolean; listedInfraBefore: boolean }): boolean`, which is `referencesOldPath || (namesKey && !listedInfraBefore)`. Also `connectionsImportsEdit: FileEdit` (suite group) and `connectionsEnvEdit(lists): FileEdit` (release group, after 0.11's).

- [ ] **Step 1: Write the failing tests** in `release-0-13.test.ts`, each running `runUpgrade` on a fixture and comparing the files:
  - `it("moves a 0.12 app that uses the whole flow")`: `package.json` gains `@wwchen/stack-connections` at the version. Imports of both old paths, including `vi.mock("@wwchen/stack/connections")`, move. `defineEnv({ fragments: [...fragments, connectionsEnv] })` becomes `defineEnv({ fragments })`, and the `connectionsEnv` import goes.
  - `it("moves a 0.12 app that imports only connectionsEnv and keeps its productionRequired")`: the package is added, the env list collapses, and `productionRequired: ["TOKEN_ENCRYPTION_KEY"]` is unchanged.
  - `it("keeps an app's own fragment after fragments")`: `[...fragments, connectionsEnv, appEnv]` → `[...fragments, appEnv]`. An aliased import (`connectionsEnv as tokens`) from either path is found.
  - `it("says what to do with a list it cannot read")`: `fragments: build()` prints `src/lib/env.ts:<n>: …`, and the line contains `TOKEN_ENCRYPTION_KEY is defined twice`.
  - `it("points out a subpath the package does not export, and an old path in a string")`: `@wwchen/stack/connections/crypto` and `"@wwchen/stack/connections"` in a plain string each print a line, and neither is changed.
  - `it("takes a 0.11 app through 0.12 and 0.13")` and `it("takes a 0.9 app that names TOKEN_ENCRYPTION_KEY to fragments")`. The 0.9 app ends with `defineEnv({ fragments })`, the package listed, and no import of an old path.
  - `it("adds nothing to an app on 0.13 that names TOKEN_ENCRYPTION_KEY in its own code")`: the app lists `@wwchen/stack-infra` and no `@wwchen/stack-connections`, and the upgrade changes nothing.
  - `it("refuses an app that uses connections without the database, changing nothing")`: exit 1, the message names `@wwchen/stack-db`, and every file is unchanged. Also: a 0.10 app that gets db from 0.11's `needsDb` in the same run is not refused.
  - `it("changes nothing on a second run")` and `it("says nothing to an app already moved")`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @wwchen/stack-upgrade test test/release-0-13.test.ts`

Expected: FAIL; the package is not added and the imports do not move.

- [ ] **Step 3: Write the step.**
  - `connectionsImportsEdit` moves the two specifiers with `movePaths`, as `feImportsEdit` does. Its `unknown` message is `"<name>" is not a path @wwchen/stack-connections exports; import it from "@wwchen/stack-connections" or "@wwchen/stack-connections/env"`.
  - In `index.ts`, compute three facts from the files before any edit:
    - `referencesOldPath`: any source's `moduleReferences` has `CONNECTIONS` or a subpath;
    - `namesKey`: 0.10's `usesConnections` on the variable alone;
    - `listedInfraBefore`: `listedBefore(INFRA)`.
  - Then call `addsConnections`. When it is true and neither `listedBefore(DB)` nor `db` holds, throw `UpgradeError` before any `files.write`, with this message: `This app uses connected accounts (@wwchen/stack-connections), which keep their tokens in the database: add @wwchen/stack-db first, or drop the connected-accounts code, then run the upgrade again. Nothing was changed.`
  - When `addsConnections` is true, add `CONNECTIONS_PKG` to `addPackages`'s list.
  - `connectionsImportsEdit` joins the suite group after `feImportsEdit`, and `connectionsEnvEdit(lists)` runs last in the release group.
  - 0.10's `FRAGMENTS.connections.from` becomes `${CONNECTIONS_PKG}/env`. `CONNECTIONS_NAMES` keeps the old path.
  - 0.11's `PACKAGE_FRAGMENTS` gains `{ name: "connectionsEnv", from: [`${CONNECTIONS}/env`, `${CONNECTIONS_PKG}/env`], pkg: CONNECTIONS_PKG }`, so a 0.10 list collapses to `fragments`. Its file comment and by-hand line say "followed by any fragment of the app's own", with no `connectionsEnv` example.
  - `connectionsEnvEdit` acts only when `lists(CONNECTIONS_PKG)`. In each `defineEnv` call whose `fragments` is an array that spreads the generated `fragments`, it removes elements bound to `connectionsEnv` from either path. It leaves `fragments` when nothing else remains, and removes the import when nothing else uses it. A `fragments` value that is neither shorthand, the generated identifier, nor such an array is a todo carrying the "defined twice" line.
  - Update the cases in `release.test.ts` and `release-0-11.test.ts` that assert `[...fragments, connectionsEnv]` to the new outcome.

- [ ] **Step 4: Run the upgrade's tests, then the gate.** Expected: green. Commit: `feat(upgrade): move apps onto @wwchen/stack-connections in 0.13`.

### Task 6: Docs and the pull request

**Files:**
- Modify: `README.md`; `packages/db/README.md`; `packages/upgrade/README.md`; `docs/runbook.md`; `docs/upgrading.md`

- [ ] **Step 1: Write the docs.**
  - Root README: a packages-table row for `@wwchen/stack-connections`, and the `connections` question in the template's section.
  - `packages/db/README.md`: line 33 names the package as the key's owner.
  - `docs/runbook.md`:
    - §3's note and doctor table name the package and its two warnings;
    - §4's package list includes it;
    - §8's list, order and placeholder loop gain `stack-connections`.
  - `docs/upgrading.md`: a `## 0.13: connected accounts move into @wwchen/stack-connections` section, laid out as 0.12's is:
    - what the step adds and when (the old paths, or the variable on an app before 0.10);
    - the two moved specifiers;
    - the env list's collapse and the by-hand line;
    - the refusal without db;
    - that nothing goes into pnpm's release-age hold by hand.
  - In 0.11's section, `[...fragments, connectionsEnv]` advice becomes "followed by any fragment of the app's own".
  - The upgrade's README describes the step.

- [ ] **Step 2: Run the full gate once more**, with `pnpm example` first. Expected: all green.

- [ ] **Step 3: Commit, push and open the draft PR.**
  - Commit: `docs: describe @wwchen/stack-connections and the 0.13 upgrade`.
  - Push the branch.
  - Open a draft PR titled `feat!: move connected accounts into @wwchen/stack-connections`. Its description is a few bullets: what moved, the new template question, the upgrade step. It also says what the person merging must do before the release: publish the placeholder `@wwchen/stack-connections` and set up its trusted publisher (runbook §8).
