import { resolve as resolvePath } from "node:path";
import type { ViteUserConfig as UserConfig } from "vitest/config";
import type { EnvFragment } from "../stack/contracts.ts";

type TestOptions = NonNullable<UserConfig["test"]>;

const toArray = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

// Vitest settings shared by every app. `overrides` is merged, not substituted: an app's `setupFiles`, `include`, `exclude` and `env` are added to the preset's, and any other key the app sets wins. `fragments` put each package's test values in `test.env`, under the app's own `env`, and are required, so an app's tests never run without them (a database package's keep every test off a real database): an app passes its generated `src/stack/env.ts`'s, whatever packages it has, and a package's own test config passes its own list or `[]`.
export function stackVitestConfig(
  overrides: UserConfig,
  options: { root?: string; fragments: readonly EnvFragment[] },
): UserConfig {
  if (!Array.isArray(options?.fragments)) {
    throw new Error(
      'stackVitestConfig: pass the packages\' test values: stackVitestConfig(…, { fragments }), with `fragments` from "./src/stack/env.ts".',
    );
  }
  const { test: appTest = {}, resolve: appResolve, ...appRest } = overrides;
  const { root = process.cwd(), fragments } = options;
  const alias = { "@": resolvePath(root, "src") };
  const appAlias = appResolve?.alias;
  const { setupFiles, include, exclude, env, ...appTestRest } = appTest as TestOptions;

  return {
    ...appRest,
    resolve: {
      ...appResolve,
      // The `@/` alias exists for app and test code, matching `paths` in tsconfig.next.json. Worker, lib, db, server and script modules use relative `.ts` specifiers instead. `root` is the consuming project (default: the working directory Vitest runs from).
      alias: Array.isArray(appAlias)
        ? [{ find: "@", replacement: alias["@"] }, ...appAlias]
        : { ...alias, ...appAlias },
    },
    test: {
      environment: "node",
      globals: false,
      pool: "forks",
      // Integration tests boot an in-memory PGlite and run every migration; a cold start can take several seconds on a busy CI runner.
      testTimeout: 60000,
      hookTimeout: 60000,
      ...appTestRest,
      setupFiles: toArray(setupFiles),
      include: [
        "tests/unit/**/*.test.{ts,tsx}",
        "tests/integration/**/*.test.{ts,tsx}",
        "src/**/*.test.{ts,tsx}",
        ...toArray(include),
      ],
      exclude: ["node_modules/**", ".next/**", "dist/**", "tests/e2e/**", ...toArray(exclude)],
      env: { TZ: "UTC", ...Object.assign({}, ...fragments.map((f) => f.testValues)), ...env },
    },
  };
}
