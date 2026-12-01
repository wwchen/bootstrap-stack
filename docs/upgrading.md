# Upgrading an app

A stack release (`vX.Y.Z`) moves three things together: the `@wwchen/stack` package, the Copier
template's files, and the shared CI workflow. An app takes it in three steps, in this order.

1. **Merge the Renovate PR.** It bumps `@wwchen/stack` in `package.json` and the matching
   `uses: wwchen/bootstrap-stack/.github/workflows/app-ci.yml@vX.Y.Z` pin in
   `.github/workflows/ci.yml`, in one PR, together with any peer dependency the release moves
   (`next`, `react`, `react-dom`, `drizzle-orm`, the lew-ds packages). Check the release notes for
   anything the app has to do by hand. CI must be green first.
2. **Merge the `copier update` PR.** The app's weekly `copier-update` workflow reads the version now
   in `package.json`, runs `copier update --vcs-ref vX.Y.Z`, refreshes the stack blocks and opens
   `stack/template-vX.Y.Z`. Run it early from the Actions tab (`workflow_dispatch`) instead of
   waiting for Monday. Review any `.rej` file or conflict marker before merging. Stack-owned files
   change; scaffold-once files (including `vercel.json`, `src/lib/*.ts`, `src/app/globals.css`,
   `package.json`) never do.
3. **Run `sync-blocks`.** `pnpm exec stack sync-blocks` refreshes the marked blocks in `AGENTS.md`,
   `CLAUDE.md`, `.gitignore` and `.env.example`; the update workflow already runs it, and CI runs it
   with `--check`, so a PR that lags fails. If it changed anything locally, commit the result.
   Text outside the `stack` markers is never touched.

If a release adds an environment variable, it appears in the `.env.example` block after step 3: set
it in Vercel (Production, and Preview with a preview-only value) before deploying.

Merging step 2 before step 1 pins the workflow and package to the old version while the template is
new; the update workflow uses the package's version, so do them in order.
