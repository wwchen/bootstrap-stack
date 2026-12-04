# `@wwchen/stack-fe`: the UI leaves the core

Date: 2026-12-04 · Status: proposed · Roadmap: `2026-12-03-suite-roadmap.md`, step 4

## Intent

The owner wants the UI contained in one package: everything that is about LDS, Tailwind or Storybook lives in `@wwchen/stack-fe`, and the core holds none of it.

fe is required, which changes the roadmap's row for it (there it is optional). Every app has a UI, so a Copier question would always get the same answer. "Required" means what it means for `@wwchen/stack-infra`: the template always lists the package and the upgrade adds it to every app. The core never names it: the CLI finds fe as it finds every package, from `package.json`. Because fe is built the same way an optional package is, an app without a UI would later be a template question and an upgrade step away, with no change to the core.

Today the UI is spread across the core, the template and the shared CI:

- The core's code: `src/ui/` (the LDS components with `Button`, `IconButton`, `Link` and `Row` routed through `next/link`, `StackRoot`, the theme cookie, the icon check, `globals.css`, `app.css`) and `src/storybook/` (the Storybook preview, theme, router and viewports), exported as `./ui`, `./ui/icons`, `./ui/globals.css`, `./ui/app.css` and `./storybook`.
- The core's manifest: `@lew-ds/lds`, `@lew-ds/lds-react`, `@lew-ds/open-icons`, `storybook` and `@storybook/nextjs-vite` as peers, and `tailwindcss` as a dev dependency. Its `react` and `react-dom` peers are there for the UI too: no other file in the core's `src/` imports them.
- The core's agent blocks: the Storybook row of the Commands table, Tailwind and LDS in the Stack line, and the Design system section, in both `CLAUDE.md` and `AGENTS.md`; `storybook-static` in the `.gitignore` block.
- The core's owned file `.claude/rules/stack-ui.md`.
- The core's Biome config: Tailwind's CSS directives and the `storybook-static` exclusion.
- The template: `.storybook/main.ts`, which reaches an app only through `copier update`, and `storybook-deploy/vercel.json`, which is scaffold-once and so reaches no existing app. One app's copy has an older skip rule than the template's: it compares with the previous commit only, and watches fewer paths.
- The Storybook preview's skip rule, which skips a branch's first preview when the branch's last commit touches nothing Storybook reads (it compares with `HEAD^` when Vercel has no earlier deploy of the branch).

## Goals

1. `@wwchen/stack-fe` holds the UI code, the UI rules, the UI's agent blocks, the Storybook config, the Storybook preview's deploy config and the UI's Biome settings.
2. The core holds nothing UI: no export, dependency, peer, block line, owned file or config setting names LDS, Tailwind or Storybook. A boundary test proves it.
3. Every app depends on fe: the template lists it, and the 0.12 upgrade adds it to an existing app.
4. `stack sync` writes fe's owned files and keeps them current: `.claude/rules/stack-ui.md`, `.storybook/main.ts` and `storybook-deploy/vercel.json`.
5. The Storybook preview builds on a branch's first deploy.
6. Every existing app moves to 0.12 with the upgrade, through `copier update` or by hand, and renders exactly as before: every story and every page, pixel for pixel, checked on its upgrade PR (Testing).

## Non-goals

- An app without a UI. Nothing here prevents it later; nothing here builds it.
- Renaming an export or changing what one does. Only the paths move.
- Moving the app's own starter files. The root layout, `src/app/globals.css`, `.storybook/preview.tsx`, `postcss.config.mjs`, `src/components/app-icons.ts`, the Welcome component and its story, and `tests/unit/icons.test.ts` are files the app edits. They stay scaffold-once template files, with their imports pointed at fe.
- Running the icon check from `stack check`. `APP_ICONS` is the app's own code, which Vitest already loads; the app's icon test stays.
- A second design system or theme.
- Connections (step 5).

## Anti-goals

- The core importing, depending on or naming fe, LDS, Tailwind or Storybook.
- A pass-through: `@wwchen/stack/ui` or `@wwchen/stack/storybook` re-exporting fe for a release. The core would depend on fe, the reverse of the suite's rule.
- Any visual change in an upgraded app.
- A silent skip: CI quietly not building an app's stories.

## Approaches

- **A. A clean move (chosen).** All of the UI listed under Intent goes into fe: code, rules, blocks, the Storybook config and deploy config, and the Biome settings. Apps import from `@wwchen/stack-fe`. One breaking release; the upgrade adds the package and rewrites imports, as 0.10's and 0.11's do.
- **B. The same move, with the old paths passing through to fe until 0.13.** Apps could upgrade before their imports change. The core would depend on fe, which breaks the containment the owner asked for, and the upgrade already rewrites imports reliably, so the grace period buys little.
- **C. Move only the code.** Smaller, but the Storybook config, the deploy config and the UI rules stay with the template and the core: the core keeps UI rules, and `.storybook/main.ts` keeps reaching only apps made from the template.

Recommended and taken: A, the only one that leaves the core with nothing UI in it.

## The package

`packages/fe`, published as `@wwchen/stack-fe` at the suite's version.

| fe's export | Holds | The core's path today |
|---|---|---|
| `.` | the LDS components, `StackRoot`, `Theme`, `htmlClassName`, `resolveTheme`, `THEME_COOKIE` | `@wwchen/stack/ui` |
| `./icons` | `checkIcons` | `@wwchen/stack/ui/icons` |
| `./globals.css` | the layer order, LDS's CSS and the Tailwind roles | `@wwchen/stack/ui/globals.css` |
| `./app.css` | the Inter bridge | `@wwchen/stack/ui/app.css` |
| `./storybook` | `stackPreview`, `PHONE`, `SMALL_PHONE` and the rest of today's helpers | `@wwchen/stack/storybook` |
| `./configs/biome.json` | the UI's Biome settings | part of `@wwchen/stack/configs/biome.json` |
| `./stack` | the package, for the CLI | none |

- **Peers.** fe's peers are what its entries and its owned files import: `@wwchen/stack`, the three `@lew-ds` packages, `next`, `react`, `react-dom`, `storybook`, `@storybook/nextjs-vite`, `@tailwindcss/vite` and `tailwindcss` (the exact list is the builder's, by that rule). Storybook is a required peer, not optional as it is on the core today: every app with fe gets `.storybook/main.ts`, which imports it.
- **The `./stack` entry.** Its factory returns blocks (`CLAUDE.md`, `AGENTS.md`, `.gitignore`) and the three owned files. It has no commands, build steps, doctor checks, env fragment, health check or checks. Every `stack` command loads it, so it stays light: it imports no React, LDS or Storybook module.

## What leaves the core

- `src/ui/` and `src/storybook/`, with their tests (`ui.test.tsx`, `icons.test.ts`, `storybook.test.tsx`), go to fe.
- The exports `./ui`, `./ui/icons`, `./ui/globals.css`, `./ui/app.css` and `./storybook` are removed. This is the release's breaking change.
- The peers `@lew-ds/lds`, `@lew-ds/lds-react`, `@lew-ds/open-icons`, `storybook`, `@storybook/nextjs-vite`, `react` and `react-dom`, and the dev dependencies only the UI uses (`tailwindcss`, the React types), are removed from the core. `next` stays: the core's Next.js helpers import it.
- `files/.claude/rules/stack-ui.md` goes to fe's `files/`; its front matter names fe as its owner and its paths are fe's.
- The Biome settings and the agent blocks' UI lines go to fe (below).

## Owned files

- **`.claude/rules/stack-ui.md`** moves from the core to fe. `stack sync` already hands a recorded path to its new owner: it writes a path the record names whatever owner the record gives, and records the owner that claims it now (`planFiles` in `packages/stack/src/cli/owned.ts`). A test pins this.
- **`.storybook/main.ts`** leaves the template. Its first line becomes "Owned by @wwchen/stack-fe: `stack sync` rewrites this file. Put this app's own Storybook setup in `.storybook/preview.tsx`."
- **`storybook-deploy/vercel.json`** leaves the template's scaffold-once list. This reverses the template's choice that the second Vercel project's config is the app's: nothing in it is particular to an app, and as an app's file no fix to it reaches an existing app. It names the stack's pnpm version, as the shared `app-ci.yml` already does.

The skip rule builds whenever Vercel has no earlier deploy of the branch, and otherwise skips only when nothing Storybook reads changed since that deploy:

```sh
[ -n "$VERCEL_GIT_PREVIOUS_SHA" ] && git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . ../src ../.storybook ../public ../package.json ../pnpm-lock.yaml ../next.config.ts ../next.config.app.ts ../postcss.config.mjs ../tsconfig.json
```

Vercel skips the build when the command exits 0 and builds on any other exit, so a missing SHA, or one the clone does not hold, builds. `docs/runbook.md`'s "Storybook previews" says so, and that `stack sync` owns the file.

## Biome

fe's `configs/biome.json` holds `files.includes: ["!**/storybook-static"]` and `css.parser.tailwindDirectives: true`; the core's config drops both. An app's `biome.json` extends the core's config, then fe's. Biome 2.5.15 adds the `files.includes` lists of the configs a file extends together and applies the later config's CSS parser setting (checked in a scratch project: with both configs, `dist/` and `storybook-static/` are excluded and Tailwind's `@apply` parses; with the core's alone, `storybook-static/` is checked and the CSS fails to parse).

## Agent blocks

- fe's `CLAUDE.md` block is a `## Design system` section: a stack line (LDS, product theme · Tailwind CSS v4, layout only · Storybook), a Commands table with the Storybook row, then the core's Design system bullets with their paths moved to `@wwchen/stack-fe`.
- fe's `AGENTS.md` block does the same for the core's `AGENTS.md` Design system section and Storybook row.
- fe's `.gitignore` block is `storybook-static`.
- The core's blocks drop the Storybook row, Tailwind and LDS from the Stack line, and the Design system section; its `.gitignore` block drops `storybook-static`.

`stack sync` appends a missing package block after the file's last block, so in an existing app's `CLAUDE.md` the Design system section moves from between Code rules and Security rules to the end of the stack's blocks; in a new app it sits in package order. Its text is unchanged apart from the paths.

## The shared CI

`app-ci.yml`'s Build Storybook step runs `pnpm storybook:build` always, without its check for the script. Every app has fe, and fe writes `.storybook/main.ts`, so an app with no `storybook:build` script has lost something, and CI says so instead of skipping. Apps pin `app-ci.yml` to their stack version (`@vX.Y.Z`), so the change reaches each app with its 0.12 upgrade, not before.

This repository's CI also builds both examples' Storybook, which it does not do today: every app now gets fe's `.storybook/main.ts`, and a broken one fails here before a release, not in every app after it.

## The template

- `package.json.jinja` lists `@wwchen/stack-fe` at the stack's version.
- `.storybook/main.ts` and `storybook-deploy/vercel.json` leave the template, and `copier.yml`'s comments say fe owns both.
- `storybook-deploy/vercel.json` stays in `_skip_if_exists`, moved beside `stack.files.json` and for the same reason. Copier runs its tasks, `stack sync` among them, in its old and new renders, so on the move to 0.12 the old render holds the template's file and the new one fe's; an app whose copy differs from the old render (one does) would get their difference patched in as conflict markers. Skipped, Copier never touches the app's copy: the upgrade records it and the update's own `stack sync` writes fe's. `.storybook/main.ts` needs no such entry: Copier has rewritten it on every update, so an app's copy is the old render's.
- The eight template files that import the stack's UI import fe: the root layout, the app layout, the sign-in page, `globals.css`, `.storybook/preview.tsx`, the Welcome component and its story, and the icon test.
- `biome.json` extends `@wwchen/stack/configs/biome.json`, then `@wwchen/stack-fe/configs/biome.json`.
- `pnpm example` renders both examples with fe: `examples/basic` and `examples/minimal` (core, infra and fe).

## Upgrading to 0.12

The upgrade's release step (`packages/upgrade/src/release-0-12/`), for an app on 0.11, or on 0.10 after 0.11's step:

- adds `@wwchen/stack-fe` at the stack's version to every app;
- moves imports, with the TypeScript compiler API as 0.10's and 0.11's do (`moduleReferences`, which also finds `vi.mock` and dynamic imports), each by its exact specifier: `@wwchen/stack/ui` → `@wwchen/stack-fe`, `@wwchen/stack/ui/icons` → `@wwchen/stack-fe/icons`, `@wwchen/stack/ui/globals.css` → `@wwchen/stack-fe/globals.css`, `@wwchen/stack/ui/app.css` → `@wwchen/stack-fe/app.css`, `@wwchen/stack/storybook` → `@wwchen/stack-fe/storybook`;
- moves the same two CSS specifiers in each `@import` rule of the app's tracked `.css` files. The upgrade's file list holds TypeScript files only today, so this step reads `.css` files too. Only `@import` rules change; a path in a comment stays;
- when `biome.json`'s `extends` lists `@wwchen/stack/configs/biome.json`, adds `@wwchen/stack-fe/configs/biome.json` right after it. An app whose `biome.json` does not extend the core's config holds its own settings, which it keeps; nothing changes there;
- records in `stack.files.json`, for fe: `.storybook/main.ts` when its first lines say "Owned by @wwchen/stack" (0.11's mark), and `storybook-deploy/vercel.json` when every field but `ignoreCommand` is the template's (the skip rule is what the takeover fixes; any other difference is the app's own change). A file at either path that is neither is a line to do by hand. `.claude/rules/stack-ui.md` needs nothing: it is recorded already, and `stack sync` hands it to fe.

Anything it cannot rewrite it prints as `<file>:<line>: <what to do>`. It changes nothing on an app already moved. An app that adopted the stack later runs `pnpm dlx @wwchen/stack-upgrade@0.12.0`, then `stack sync`. `docs/upgrading.md` and the upgrade's README describe the step.

The two existing app shapes, for the fixtures: an app that imports the stack's components, theme and Storybook helpers throughout and its CSS from `/ui/globals.css`, with the template's `biome.json`; and an app that wires LDS itself, imports the stack's UI in two files, and has a full `biome.json` of its own.

## Release

- `@wwchen/stack-fe` is a new npm name. Before the release, the owner publishes a placeholder and sets up its trusted publisher (`docs/runbook.md`, §8, "A new package in the release").
- The release workflow publishes fe after the core, which it peers on: `notify stack fe db auth infra upgrade`. release-please bumps `packages/fe/package.json` with the rest.
- The PR title is `feat!: …`: 0.12.0.
- 0.12 changes no version of an LDS, Storybook or Tailwind package. An app's scheduled upgrade bumps the peers of the suite packages its `package.json` lists when it runs, and on the move to 0.12 fe is not listed yet: the upgrade adds it later in the same run. So on that run the app keeps its LDS and Storybook versions, which must be the ones fe names. From 0.13 on, fe is listed and its peers move with it.
- Every doc that names a moved path says the new one: the core's README, fe's README, `docs/runbook.md` and `docs/upgrading.md`.

## Testing

- The core's boundary test: the core's `package.json` declares no `@lew-ds/*`, `storybook`, `@storybook/*`, `tailwindcss`, `@tailwindcss/*`, `react` or `react-dom`; `src/` imports none; `blocks/`, `files/` and `configs/` name no LDS, Tailwind or Storybook, matched as words (`holds` is not `lds`).
- fe: the moved tests; its `./stack` entry's blocks and files load; the entry imports no React, LDS or Storybook module.
- `stack sync`: a path recorded to `@wwchen/stack` that fe claims is rewritten and recorded to fe.
- The skip rule, run in a scratch git repository: no `VERCEL_GIT_PREVIOUS_SHA` builds; an unknown SHA builds; a SHA with no listed path changed since skips; a listed path changed builds.
- The litmus: `examples/minimal`'s `stack.files.json` names only the core's, infra's and fe's files; its `CLAUDE.md` has the Design system section from fe's block and none from the core's; its Storybook builds.
- The upgrade: 0.11 fixtures of both app shapes in, 0.12 out; a second run changes nothing. Also: a TypeScript side-effect import of the stack's CSS; a CSS comment naming the old path, which stays; a `storybook-deploy/vercel.json` with its own `installCommand`, which is a line to do by hand.
- Each existing app's upgrade PR is checked as 0.11's were, after the release and before that PR merges: every story and every signed-in page screenshotted on the app's `main` and on the PR, in desktop light, phone light and desktop dark, and compared pixel for pixel, with a story or page that differs shot three more times on each side to tell flaky rendering from a change. The scripts that did this for 0.11 name the apps, so they stay out of this repository. An app's PR is the gate: nothing reaches an app until its PR passes, and a difference found there is fixed in a 0.12.x. Before the release, the risk is small (the CSS moves byte for byte; only its import paths change), and this repository's CI builds both examples' Storybook.

## Risks

- A third breaking release in a row. The upgrade carries every app across.
- An app that adopted the stack without Storybook gets `.storybook/main.ts`, fe's rules and a CI step it cannot pass until it adds Storybook: `storybook`, `@storybook/nextjs-vite` and `@tailwindcss/vite`, a `storybook:build` script and `.storybook/preview.tsx`, which fe's README shows.
- `stack sync` overwrites an app's changes to `storybook-deploy/vercel.json`. None is known; the upgrade records only a file it recognises and prints a line for any other. A JSON file carries no "owned by" line, so a later edit is caught by `stack check` in CI, which fails until the file is `stack sync`'s again.

## Left to the builder

- fe's exact peer list, by the rule above.
- Whether fe's `./stack` entry takes `packageBlocks` from the core's root, as `@wwchen/stack-db` does, or writes its types out, as `@wwchen/stack-notify` does.
- The layout of fe's tests, its README and the wording of its blocks beyond what is fixed above.
