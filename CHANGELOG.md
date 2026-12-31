# Changelog

## [0.18.0](https://github.com/wwchen/bootstrap-stack/compare/v0.17.1...v0.18.0) (2026-12-31)


### Features

* **infra:** put an app live with stack launch ([#83](https://github.com/wwchen/bootstrap-stack/issues/83)) ([62af98b](https://github.com/wwchen/bootstrap-stack/commit/62af98b632f264eab7eaefeefe2f5386e162de5b))


### Bug Fixes

* **auth:** serve sign-in in an app that sets basePath ([#82](https://github.com/wwchen/bootstrap-stack/issues/82)) ([5818a64](https://github.com/wwchen/bootstrap-stack/commit/5818a64b01651fdaa2db5bfb7af852c37c73b225))
* **stack:** keep secrets and local state out of a deploy run by hand ([#85](https://github.com/wwchen/bootstrap-stack/issues/85)) ([8423bdd](https://github.com/wwchen/bootstrap-stack/commit/8423bddfbe7e788743cd43a70534d9f3eddb1c74))

## [0.17.1](https://github.com/wwchen/bootstrap-stack/compare/v0.17.0...v0.17.1) (2026-12-24)


### Bug Fixes

* **auth:** serve sign-in's routes in an app that sets trailingSlash ([#79](https://github.com/wwchen/bootstrap-stack/issues/79)) ([0850af7](https://github.com/wwchen/bootstrap-stack/commit/0850af71b08cc142ef368d9a92d5dbcec511935a))

## [0.17.0](https://github.com/wwchen/bootstrap-stack/compare/v0.16.0...v0.17.0) (2026-12-23)


### ⚠ BREAKING CHANGES

* **stack:** settings that reach the running app ([#78](https://github.com/wwchen/bootstrap-stack/issues/78))

### Features

* **stack:** settings that reach the running app ([#78](https://github.com/wwchen/bootstrap-stack/issues/78)) ([7e64a35](https://github.com/wwchen/bootstrap-stack/commit/7e64a3537b62cd26925bd8c391c895f1feb85c8e))


### Bug Fixes

* **db:** let the socket server finish a closed connection before PGlite closes ([#75](https://github.com/wwchen/bootstrap-stack/issues/75)) ([dbc334d](https://github.com/wwchen/bootstrap-stack/commit/dbc334dc045b800a1ba446263bda2777f2f522e3))

## [0.16.0](https://github.com/wwchen/bootstrap-stack/compare/v0.15.0...v0.16.0) (2026-12-22)


### Features

* **auth:** open sign-up, as an option of the sign-in provider ([#74](https://github.com/wwchen/bootstrap-stack/issues/74)) ([c59bd81](https://github.com/wwchen/bootstrap-stack/commit/c59bd81623417ef580214573be29013e4af5d61d))

## [0.15.0](https://github.com/wwchen/bootstrap-stack/compare/v0.14.1...v0.15.0) (2026-12-15)


### Features

* **auth:** getSession takes the Request; the upgrade keeps header comments against imports ([#71](https://github.com/wwchen/bootstrap-stack/issues/71)) ([f2ea50c](https://github.com/wwchen/bootstrap-stack/commit/f2ea50c383cf9f79fbf1ef9b3d6cecfc3db0687b))

## [0.14.1](https://github.com/wwchen/bootstrap-stack/compare/v0.14.0...v0.14.1) (2026-12-14)


### Bug Fixes

* **db:** refuse a database URL with no host, which pg takes from PGHOST ([#69](https://github.com/wwchen/bootstrap-stack/issues/69)) ([1885258](https://github.com/wwchen/bootstrap-stack/commit/1885258aaa5177581c5f43a6e716f0cda1a3e4f8))

## [0.14.0](https://github.com/wwchen/bootstrap-stack/compare/v0.13.0...v0.14.0) (2026-12-14)


### Features

* **auth:** view as a user, impersonate, and sign in without mail ([#67](https://github.com/wwchen/bootstrap-stack/issues/67)) ([2bf17b6](https://github.com/wwchen/bootstrap-stack/commit/2bf17b647b8ddf2d132417963efcb4b800055a09))

## [0.13.0](https://github.com/wwchen/bootstrap-stack/compare/v0.12.0...v0.13.0) (2026-12-10)


### ⚠ BREAKING CHANGES

* move connected accounts into @wwchen/stack-connections ([#64](https://github.com/wwchen/bootstrap-stack/issues/64))

### Features

* move connected accounts into @wwchen/stack-connections ([#64](https://github.com/wwchen/bootstrap-stack/issues/64)) ([feb12a9](https://github.com/wwchen/bootstrap-stack/commit/feb12a942de36a4eaa2dd739ac6b8047e45a1ecc))

## [0.12.0](https://github.com/wwchen/bootstrap-stack/compare/v0.11.1...v0.12.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* move the UI into @wwchen/stack-fe ([#61](https://github.com/wwchen/bootstrap-stack/issues/61))

### Features

* move the UI into @wwchen/stack-fe ([#61](https://github.com/wwchen/bootstrap-stack/issues/61)) ([6021e7a](https://github.com/wwchen/bootstrap-stack/commit/6021e7ab9d4811c0d13c3a4b9d7fe79095897a04))

## [0.11.1](https://github.com/wwchen/bootstrap-stack/compare/v0.11.0...v0.11.1) (2026-12-04)


### Bug Fixes

* **upgrade:** remove an app's plain string field that a package's env fragment defines ([#59](https://github.com/wwchen/bootstrap-stack/issues/59)) ([dd4202b](https://github.com/wwchen/bootstrap-stack/commit/dd4202b80e3cb463b144f7526795d676b977b5c8))

## [0.11.0](https://github.com/wwchen/bootstrap-stack/compare/v0.10.1...v0.11.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* take an app's packages from package.json and move the database into stack-db ([#57](https://github.com/wwchen/bootstrap-stack/issues/57))

### Features

* take an app's packages from package.json and move the database into stack-db ([#57](https://github.com/wwchen/bootstrap-stack/issues/57)) ([dfede4a](https://github.com/wwchen/bootstrap-stack/commit/dfede4a026de2d592d63d6f887ed665ab6c78157))

## [0.10.1](https://github.com/wwchen/bootstrap-stack/compare/v0.10.0...v0.10.1) (2026-12-04)


### Bug Fixes

* keep the app's lockfile on copier update, and correct the 0.10 upgrade's env checks and messages ([#55](https://github.com/wwchen/bootstrap-stack/issues/55)) ([a5e67a1](https://github.com/wwchen/bootstrap-stack/commit/a5e67a1755b7594d68dbbf285d8a89d3559c9c5e))

## [0.10.0](https://github.com/wwchen/bootstrap-stack/compare/v0.9.1...v0.10.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* compose packages in stack.config.ts; add stack-infra and stack-upgrade ([#53](https://github.com/wwchen/bootstrap-stack/issues/53))

### Features

* compose packages in stack.config.ts; add stack-infra and stack-upgrade ([#53](https://github.com/wwchen/bootstrap-stack/issues/53)) ([8efbfd9](https://github.com/wwchen/bootstrap-stack/commit/8efbfd9b26fe5bd79dfdf88132559c5667d41af4))

## [0.9.1](https://github.com/wwchen/bootstrap-stack/compare/v0.9.0...v0.9.1) (2026-12-03)


### Bug Fixes

* **blocks:** template comments describe what is; docs/superpowers is archival ([#49](https://github.com/wwchen/bootstrap-stack/issues/49)) ([6b58e25](https://github.com/wwchen/bootstrap-stack/commit/6b58e2558baef990222a32f420bfc4cec24467f2))

## [0.9.0](https://github.com/wwchen/bootstrap-stack/compare/v0.8.0...v0.9.0) (2026-12-03)


### ⚠ BREAKING CHANGES

* **auth:** drop the rate_limit table ([#45](https://github.com/wwchen/bootstrap-stack/issues/45))

### Features

* **auth:** drop the rate_limit table ([#45](https://github.com/wwchen/bootstrap-stack/issues/45)) ([b8c7539](https://github.com/wwchen/bootstrap-stack/commit/b8c7539fc621a149eccd33d357e6d62b4614f79f))

## [0.8.0](https://github.com/wwchen/bootstrap-stack/compare/v0.7.1...v0.8.0) (2026-12-03)


### ⚠ BREAKING CHANGES

* **auth:** remove sign-in limits, the old stack paths and the provider's instance ([#43](https://github.com/wwchen/bootstrap-stack/issues/43))

### Features

* **auth:** remove sign-in limits, the old stack paths and the provider's instance ([#43](https://github.com/wwchen/bootstrap-stack/issues/43)) ([1b07c89](https://github.com/wwchen/bootstrap-stack/commit/1b07c89f72fadce277eca07beac1e88e5454336c))

## [0.7.1](https://github.com/wwchen/bootstrap-stack/compare/v0.7.0...v0.7.1) (2026-12-03)


### Bug Fixes

* **auth:** keep one password when two first passwords are set at once ([#41](https://github.com/wwchen/bootstrap-stack/issues/41)) ([05a691c](https://github.com/wwchen/bootstrap-stack/commit/05a691c3c1637857a24b0e6fde3a8070a8f10c91))

## [0.7.0](https://github.com/wwchen/bootstrap-stack/compare/v0.6.4...v0.7.0) (2026-12-03)


### Features

* split auth and mail into @wwchen/stack-auth and @wwchen/stack-notify ([#39](https://github.com/wwchen/bootstrap-stack/issues/39)) ([a5f877f](https://github.com/wwchen/bootstrap-stack/commit/a5f877f339ef19df27e163b9b5c889aba7c240a5))

## [0.6.4](https://github.com/wwchen/bootstrap-stack/compare/v0.6.3...v0.6.4) (2026-12-02)


### Bug Fixes

* ship the template's unwrapped comments and fail lint on hard-wrapped prose ([06faeee](https://github.com/wwchen/bootstrap-stack/commit/06faeee4d70bf6272e75ae28df978dbd14c39024))

## [0.6.3](https://github.com/wwchen/bootstrap-stack/compare/v0.6.2...v0.6.3) (2026-12-02)


### Bug Fixes

* **deps:** pin LDS 1.3.0 and lds-react 2.1.0 ([#33](https://github.com/wwchen/bootstrap-stack/issues/33)) ([3fe8f49](https://github.com/wwchen/bootstrap-stack/commit/3fe8f492f88734a1e2259008df2a8c799d804bee))

## [0.6.2](https://github.com/wwchen/bootstrap-stack/compare/v0.6.1...v0.6.2) (2026-12-02)


### Bug Fixes

* **template:** load LDS's fonts in Storybook by running Tailwind as a Vite plugin ([#31](https://github.com/wwchen/bootstrap-stack/issues/31)) ([244fd0d](https://github.com/wwchen/bootstrap-stack/commit/244fd0d1409d9dcae42d222761f2d563702981fb))

## [0.6.1](https://github.com/wwchen/bootstrap-stack/compare/v0.6.0...v0.6.1) (2026-12-02)


### Bug Fixes

* **template:** start new apps clean: git init, Next's agent rules block, and a neutral user:create message ([#29](https://github.com/wwchen/bootstrap-stack/issues/29)) ([c1ba1ff](https://github.com/wwchen/bootstrap-stack/commit/c1ba1ffd6c2018dc0c3b041274ed32be4bedd8c5))

## [0.6.0](https://github.com/wwchen/bootstrap-stack/compare/v0.5.0...v0.6.0) (2026-12-02)


### ⚠ BREAKING CHANGES

* **connections:** drop the Foursquare provider; apps implement ConnectionProvider themselves ([#25](https://github.com/wwchen/bootstrap-stack/issues/25))

### Features

* **connections:** drop the Foursquare provider; apps implement ConnectionProvider themselves ([#25](https://github.com/wwchen/bootstrap-stack/issues/25)) ([9be15a6](https://github.com/wwchen/bootstrap-stack/commit/9be15a6a4c31b8ae2bc8093a5e8f4df418d6fa9d))
* **env:** derive production APP_URL from Vercel's production domain ([#28](https://github.com/wwchen/bootstrap-stack/issues/28)) ([dfe1b10](https://github.com/wwchen/bootstrap-stack/commit/dfe1b10b810577ff3cbb0a5d27897a3b1211c0f4))

## [0.5.0](https://github.com/wwchen/bootstrap-stack/compare/v0.4.0...v0.5.0) (2026-12-02)


### Features

* Storybook for every app, locally, in CI, and as a second Vercel project ([#22](https://github.com/wwchen/bootstrap-stack/issues/22)) ([88ff9c9](https://github.com/wwchen/bootstrap-stack/commit/88ff9c97ecd070d97a1c4ccefa1cbf2218feaaec))

## [0.4.0](https://github.com/wwchen/bootstrap-stack/compare/v0.3.0...v0.4.0) (2026-12-02)


### Features

* **cli:** user:create --preview adds your own email to the shared preview branch ([#19](https://github.com/wwchen/bootstrap-stack/issues/19)) ([50c7202](https://github.com/wwchen/bootstrap-stack/commit/50c7202a8f346a6a8182f738500a53d6ed8e2d39))

## [0.3.0](https://github.com/wwchen/bootstrap-stack/compare/v0.2.2...v0.3.0) (2026-12-02)


### Features

* **cli:** stack doctor, run, dev --pglite, user:role, and neon reset-preview --set-vercel ([#13](https://github.com/wwchen/bootstrap-stack/issues/13)) ([aac578c](https://github.com/wwchen/bootstrap-stack/commit/aac578c7d6d32685f2a909e9771a27ee3125108d))

## [0.2.2](https://github.com/wwchen/bootstrap-stack/compare/v0.2.1...v0.2.2) (2026-12-02)


### Bug Fixes

* **release:** publish the release's own tag, and allow publishing an existing tag by hand ([#10](https://github.com/wwchen/bootstrap-stack/issues/10)) ([2d646b0](https://github.com/wwchen/bootstrap-stack/commit/2d646b0f5dee9a68b7ee665acb0f8c173a793f3a))

## [0.2.1](https://github.com/wwchen/bootstrap-stack/compare/v0.2.0...v0.2.1) (2026-12-02)


### Features

* **template:** HEAD on the cron route, jobs that report alerting, and a cron test that follows the app's jobs ([#8](https://github.com/wwchen/bootstrap-stack/issues/8))
* **template:** rename db:seed to neon:seed, and ignore .vercel in Biome ([#8](https://github.com/wwchen/bootstrap-stack/issues/8))

### Bug Fixes

* **template:** set "framework": "nextjs" in vercel.json ([#7](https://github.com/wwchen/bootstrap-stack/issues/7)) ([165563f](https://github.com/wwchen/bootstrap-stack/commit/165563fe4ca1270b94a0a619cb3b1d89d11b1dcf))
* **auth:** keep authTables' user table name a literal type, and export normaliseEmail ([#8](https://github.com/wwchen/bootstrap-stack/issues/8))
* **db:** spell out Neon's sslmode=require as verify-full, silencing pg's SSL warning ([#8](https://github.com/wwchen/bootstrap-stack/issues/8))
* **next:** let apiHandler accept a same-origin mutation with no body ([#8](https://github.com/wwchen/bootstrap-stack/issues/8))
* **ui:** checkIcons counts icons listed as data in any file that renders LDS ([#8](https://github.com/wwchen/bootstrap-stack/issues/8))

## [0.2.0](https://github.com/wwchen/bootstrap-stack/compare/v0.1.0...v0.2.0) (2026-12-02)


### Features

* connected accounts (/connections) and new-failure alerts for multi-person jobs (/jobs) ([#4](https://github.com/wwchen/bootstrap-stack/issues/4)) ([9b82339](https://github.com/wwchen/bootstrap-stack/commit/9b8233948d6313c23eb46d99588eac94a8ce9aeb))

## 0.1.0 (2026-12-02)


### Features

* **auth:** opt-in email and password through the Better Auth instance ([16d9e41](https://github.com/wwchen/bootstrap-stack/commit/16d9e414071e21e8d918faebbeb110dd2c370eeb))
* **auth:** provider-agnostic auth API, sign-in functions and proxy ([7a716ca](https://github.com/wwchen/bootstrap-stack/commit/7a716caaafa9070759827b29e4d6374e3826a3cc))
* **auth:** self-hosted Better Auth provider with invite-only users ([642f7ea](https://github.com/wwchen/bootstrap-stack/commit/642f7ea9bb6e3836bff3598ff95488c05645c71e))
* **cli:** neon branches, vercel build and user creation ([d04ff46](https://github.com/wwchen/bootstrap-stack/commit/d04ff4665d9b30bae03097fc5c657355bc050a44))
* **cli:** sync stack-owned blocks in agent and env files ([c895169](https://github.com/wwchen/bootstrap-stack/commit/c895169f083c7d77cde0614dffaf00f7f60837e2))
* **configs:** alias @ to &lt;root&gt;/src in the vitest preset ([8aab409](https://github.com/wwchen/bootstrap-stack/commit/8aab4094fba4139a9a5d487d5ada362038852941))
* **configs:** shared tsconfig, biome and vitest preset ([7be1055](https://github.com/wwchen/bootstrap-stack/commit/7be10550472aa2021a69935dd357c5fe44de88c8))
* **db:** pooled client, dev-database guard, migration status ([702f044](https://github.com/wwchen/bootstrap-stack/commit/702f044d11cf3413a146a82265de726a7859a3d2))
* **db:** throwaway test databases ([97da682](https://github.com/wwchen/bootstrap-stack/commit/97da68201950e4a8f1a3141e0e6d7b64e6e60e55))
* **env:** validated environment and .env loading ([8c27a36](https://github.com/wwchen/bootstrap-stack/commit/8c27a36aef6aadd522ba87192867f641e48b8ca8))
* **mail:** Resend sender with dev sink ([c7c28e7](https://github.com/wwchen/bootstrap-stack/commit/c7c28e7d1eac0b93558616431c90f7fc096cba1c))
* **next:** answer zod failures with 422 details and bad JSON with 400 ([1aaaf89](https://github.com/wwchen/bootstrap-stack/commit/1aaaf896af76ca5c7859f168cb4830abdb32a174))
* **next:** config, API wrapper, cron and health routes ([1fcdfd3](https://github.com/wwchen/bootstrap-stack/commit/1fcdfd38cd28a7beefe4aac4a825c0ab7db9c066))
* **template:** copier template and generated example app ([b3f438e](https://github.com/wwchen/bootstrap-stack/commit/b3f438e66d13f1a17f7a6a51d33fb46b5d4d4c31))
* **template:** one copier-update PR per stack release ([87b731e](https://github.com/wwchen/bootstrap-stack/commit/87b731e81051a29d60b81d84874c32cea8575875))
* **testing:** ship the Next request-scope helper as @wwchen/stack/testing/next ([e58e538](https://github.com/wwchen/bootstrap-stack/commit/e58e53825ea50597fc56c1ed127ac6fb93322126))
* **ui:** lew-ds wiring, theme and icon checks ([864e454](https://github.com/wwchen/bootstrap-stack/commit/864e454ccc0124360be7c0c2b2cdfee1c63840e0))


### Bug Fixes

* **auth:** answer 404 for change-password and verify-password over HTTP ([f6f1b72](https://github.com/wwchen/bootstrap-stack/commit/f6f1b72b2680e4868d22a3b97f69b8cfe64c859e))
* **auth:** import next/navigation on call so route handlers build ([2f47339](https://github.com/wwchen/bootstrap-stack/commit/2f4733979769f000a86f1f0d4091174cf2845b8a))
* **auth:** refuse next paths that resolve to a protocol-relative path ([4049f3f](https://github.com/wwchen/bootstrap-stack/commit/4049f3f319c6c7d1c9d82ec493cf0349348f6672))
* **ci:** declare the repository for npm provenance, tighten release and pack checks ([2d33abd](https://github.com/wwchen/bootstrap-stack/commit/2d33abdda5e4446fbd26abaaba64c42230974564))
* **cli:** build the new seed branch aside and swap it in once clean ([b64f515](https://github.com/wwchen/bootstrap-stack/commit/b64f515a32670f9b4acef09edda831f61267cf33))
* **cli:** check seed cleanup exits and say how to finish a failed swap ([81240b1](https://github.com/wwchen/bootstrap-stack/commit/81240b1037542522540919035b7ca1802c53aa46))
* **cli:** count foreign tables in the kept-schema relation check ([165cd2d](https://github.com/wwchen/bootstrap-stack/commit/165cd2decd0241269fe169398dbd8edb8dbef9b5))
* **cli:** detect the entry point without import.meta.main ([1798014](https://github.com/wwchen/bootstrap-stack/commit/17980149ee86a4094bf71f7491dfded623741d84))
* **cli:** empty seed-next of every non-system schema before migrating ([03a446a](https://github.com/wwchen/bootstrap-stack/commit/03a446a3c4351c187d7a02ae24e3254bb61e6721))
* **cli:** leave Next's agent rules to next dev and match markers at column 0 ([371b5ec](https://github.com/wwchen/bootstrap-stack/commit/371b5ecf7079a8af9a03bb8401374838540bf3fa))
* **cli:** one dev-branch name check for with-neon, dev-setup and user:create ([ae8775e](https://github.com/wwchen/bootstrap-stack/commit/ae8775e4744889758e717d545647ab0cc40f05c3))
* **cli:** refuse a preview build when any database URL is production ([6f20c65](https://github.com/wwchen/bootstrap-stack/commit/6f20c652ad7f2d9d173fc8bf971a2feeba766b9b))
* **cli:** refuse a preview build without PRODUCTION_DATABASE_HOST ([e6d8eb5](https://github.com/wwchen/bootstrap-stack/commit/e6d8eb590ed694fc617af4baded58a2207aeb3b2))
* **cli:** refuse near-miss markers instead of appending a second block ([08efd0e](https://github.com/wwchen/bootstrap-stack/commit/08efd0e3eed17779a61ce8ec9dad59be8ba39e9f))
* **cli:** refuse seed-next as a dev branch name ([5831333](https://github.com/wwchen/bootstrap-stack/commit/58313330f0ea7ad450244968fb3eef1375f7420c))
* **cli:** refuse to seed when a kept Neon schema holds relations ([ffb4fa0](https://github.com/wwchen/bootstrap-stack/commit/ffb4fa05bbab44b968c5febc4e3f52afff028b24))
* **cli:** treat the Neon project's default branch as production ([cbcb210](https://github.com/wwchen/bootstrap-stack/commit/cbcb2107fc52c9cc7040b9751777b3bd370bd3b4))
* **cli:** unlink every large object when emptying seed-next ([4080729](https://github.com/wwchen/bootstrap-stack/commit/40807291dd7a6aa6e8489ed6f0847f46ffe7c424))
* **cli:** user:create finds your dev branch as with-neon does ([fe55f4a](https://github.com/wwchen/bootstrap-stack/commit/fe55f4a8f11cd8bd2372360663c8345c3186993f))
* **configs:** resolve @/ paths against the consuming project ([42cfcd0](https://github.com/wwchen/bootstrap-stack/commit/42cfcd049a1cae9371338810dc9863156b5c7d90))
* **db:** load PGlite only on the PGlite path of db/testing ([c72a5c8](https://github.com/wwchen/bootstrap-stack/commit/c72a5c8f73b437d99dd3bc6391c589a2ef02e6f4))
* **db:** report pending, not unknown, for a never-migrated database ([21aa0b9](https://github.com/wwchen/bootstrap-stack/commit/21aa0b91088bf1c0143ea968448ec3ef08d32c0e))
* **deps:** bump better-auth and next for security advisories ([6c19c7d](https://github.com/wwchen/bootstrap-stack/commit/6c19c7de7e6e2c81b29deb3483a2323c95569bf4))
* **env:** ignore SKIP_ENV_VALIDATION at production runtime ([5282787](https://github.com/wwchen/bootstrap-stack/commit/5282787c09a8ded443bb476662ab97b45c1a0a2d))
* **env:** keep the .env loader out of Turbopack's file tracing ([31145c6](https://github.com/wwchen/bootstrap-stack/commit/31145c69c146251f8cf4f5e1317aa6bf34a07279))
* **env:** reject blank _FILE secrets, derive preview APP_URL in defineEnv, tighten loadEnvFile ([ea2bb1f](https://github.com/wwchen/bootstrap-stack/commit/ea2bb1f0281c293896e2520f0801b437d180ea70))
* **http:** sweep expired rate-limit buckets past a size cap ([b1c8029](https://github.com/wwchen/bootstrap-stack/commit/b1c802902cded988a761d68ba82efeddc923ae80))
* **http:** sweep the rate-limit store at most once a minute ([bd5b4d6](https://github.com/wwchen/bootstrap-stack/commit/bd5b4d6c1c86f24d754e78925d0a531c849e698a))
* **mail:** refuse at send time when production lacks Resend settings ([2fbd1d0](https://github.com/wwchen/bootstrap-stack/commit/2fbd1d06de7bea67f517b627e44798cc320d5db5))
* **next:** answer 400/422 only for the request body's own parse ([c761086](https://github.com/wwchen/bootstrap-stack/commit/c761086750b4e3d38ef82b762e930c36f9623c8e))
* **template:** check the working tree, leave vercel.json to the app ([e856c1d](https://github.com/wwchen/bootstrap-stack/commit/e856c1d55c0d63beb82aea5a8f5aa64537f71be3))
* **template:** keep the bot token out of copier-update's other steps ([759e75f](https://github.com/wwchen/bootstrap-stack/commit/759e75fcd72e331bcd84e5b66965b4514dd02897))
* **template:** never let a copier-update re-run overwrite a person's commits ([3f267aa](https://github.com/wwchen/bootstrap-stack/commit/3f267aad9a94cf2b30171db873fc260e067dd2e5))
* **template:** refuse app names that break the source they render into ([e4cc1ca](https://github.com/wwchen/bootstrap-stack/commit/e4cc1ca4930f2ba773f9691448ae89bfcfe09cdd))
* **template:** require STACK_BOT_TOKEN in copier-update, failing early ([612ff3b](https://github.com/wwchen/bootstrap-stack/commit/612ff3bef5937b8cb53376c331a336c3fcdec9e4))
* **template:** run none of the app's git hooks in copier-update's token step ([fdc1089](https://github.com/wwchen/bootstrap-stack/commit/fdc1089e177453e9e5b95c194c0763b38e192ca1))
* **ui:** bind icon props to their enclosing tag in checkIcons ([8fa58f0](https://github.com/wwchen/bootstrap-stack/commit/8fa58f04dc50a043d50ac4cb8b084328a1d34b57))
* **ui:** type react-dom/server in tests and use Row's real props ([b0f1990](https://github.com/wwchen/bootstrap-stack/commit/b0f19909583a34966162efa62f5c7496b48d34cb))
