// The files fe owns that an app on 0.11 holds as the template wrote them, so `stack sync` takes them over: `.storybook/main.ts`, which carries the stack's mark, and the Storybook preview's `storybook-deploy/vercel.json`, which is JSON and carries none, so its fields say whether it is the template's. `.claude/rules/stack-ui.md` is recorded already, to `@wwchen/stack`, and `stack sync` hands it to fe.
import { FE } from "../modules.ts";
import type { OwnedPaths } from "../release-0-11/index.ts";

/** The template's `storybook-deploy/vercel.json`, every field but `ignoreCommand`: the only values it has shipped. */
const DEPLOY: Readonly<Record<string, unknown>> = {
  $schema: "https://openapi.vercel.sh/vercel.json",
  framework: null,
  installCommand: "cd .. && npm install -g pnpm@12.14.0 && pnpm install --frozen-lockfile",
  buildCommand: "cd .. && pnpm storybook:build --output-dir storybook-deploy/storybook-static",
  outputDirectory: "storybook-static",
};

/** Whether a `storybook-deploy/vercel.json` is the template's but for its `ignoreCommand`, the field fe's copy rewrites; any other difference is the app's own change. */
export function isStorybookDeploy(text: string): boolean {
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    return false;
  }
  if (typeof config !== "object" || config === null || Array.isArray(config)) return false;
  const fields = Object.entries(config).filter(([key]) => key !== "ignoreCommand");
  return (
    fields.length === Object.keys(DEPLOY).length &&
    fields.every(([key, value]) => Object.hasOwn(DEPLOY, key) && DEPLOY[key] === value)
  );
}

/** The paths fe takes over from an app on 0.11. */
export const OWNED: OwnedPaths = [
  [FE, [".storybook/main.ts"]],
  [FE, ["storybook-deploy/vercel.json"], isStorybookDeploy],
];
