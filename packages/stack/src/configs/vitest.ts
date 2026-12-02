import { resolve as resolvePath } from "node:path";
import type { ViteUserConfig as UserConfig } from "vitest/config";

type TestOptions = NonNullable<UserConfig["test"]>;

const toArray = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

// Vitest settings shared by every app, ported from cc-rewards-tracker's vitest.config.ts.
// `overrides` is merged, not substituted: an app's `setupFiles`, `include`, `exclude` and `env`
// are added to the preset's, and any other key the app sets wins.
export function stackVitestConfig(
  overrides: UserConfig = {},
  options: { root?: string } = {},
): UserConfig {
  const { test: appTest = {}, resolve: appResolve, ...appRest } = overrides;
  const { root = process.cwd() } = options;
  const alias = { "@": resolvePath(root, "src") };
  const appAlias = appResolve?.alias;
  const { setupFiles, include, exclude, env, ...appTestRest } = appTest as TestOptions;

  return {
    ...appRest,
    resolve: {
      ...appResolve,
      // The `@/` alias exists for app and test code, matching `paths` in tsconfig.next.json.
      // Worker, lib, db, server and script modules use relative `.ts` specifiers instead.
      // `root` is the consuming project (default: the working directory Vitest runs from).
      alias: Array.isArray(appAlias)
        ? [{ find: "@", replacement: alias["@"] }, ...appAlias]
        : { ...alias, ...appAlias },
    },
    test: {
      environment: "node",
      globals: false,
      pool: "forks",
      // Integration tests boot an in-memory PGlite and run every migration; a cold start can take
      // several seconds on a busy CI runner.
      testTimeout: 60000,
      hookTimeout: 60000,
      ...appTestRest,
      // Runs before anything loads `.env`, so a test can never reach a real database.
      setupFiles: ["@wwchen/stack/db/testing/isolate", ...toArray(setupFiles)],
      include: [
        "tests/unit/**/*.test.{ts,tsx}",
        "tests/integration/**/*.test.{ts,tsx}",
        "src/**/*.test.{ts,tsx}",
        ...toArray(include),
      ],
      exclude: ["node_modules/**", ".next/**", "dist/**", "tests/e2e/**", ...toArray(exclude)],
      env: {
        TZ: "UTC",
        // A fixed, test-only value so the suite is self-sufficient on a clean checkout (CI has no
        // `.env`). It is not a secret and must never be used outside tests.
        BETTER_AUTH_SECRET: "test-only-better-auth-secret-not-a-real-secret",
        ...env,
      },
    },
  };
}
