# Schema changes across the stack and apps

Date: 2026-12-03 · Status: proposed · Owner: the db package (`stack-db`; until it is split, the stack's `db` module and the CLI's database commands)

How a change to a table a package defines reaches every app's database. Built first for auth's `rate_limit` table (`2026-12-03-auth-notify-packages-design.md`); every package with tables follows it.

One migration history per app, owned by the app. Packages ship table definitions (`authTables()`); the app exports them from its schema and drizzle-kit generates the SQL. No package runs migrations.

- Package tables change only additively: no rename, no drop, no new `NOT NULL` column without a default. A stack test generates the example's migration and fails on any of them.
- A release whose tables changed says so under "Database" in its release notes. The template's `drizzle/` is regenerated so a new app starts current.
- The upgrade generates the SQL: after `migrate-suite`, the Copier task runs `drizzle-kit generate --name stack_<version>`. The SQL lands in the upgrade PR next to the code that needs it.
- A new table must also be exported from the app's schema, or drizzle-kit never sees it. The package that adds a table supplies the edit to the app's schema, and `migrate-suite` applies it.
- App CI fails on drift: it generates into a temporary folder and fails if anything comes out.
- Dropping something takes two releases: one stops using it, a later one drops it. That later release names the release that must already be deployed (`"stack": { "requiresDeployed": "<version>" }` in its `package.json`), and the upgrade workflow (infra's, which db relies on) stops there first. This ships in release N, before any drop, because the workflow an app runs is the copy from its previous upgrade.
- A backfill is avoided where possible (nullable or defaulted columns, filled by code). When unavoidable, the package ships the SQL and `migrate-suite` adds it as a custom migration.
