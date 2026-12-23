// 0.17's step: `stack sync` writes what the running app reads of `stack.config.ts`'s settings into the generated `src/stack/settings.ts`, and deletes `src/lib/assume.ts`. The app's auth object passes `createAuth` that module's `authConfig`, whichever release the app comes from. Origins an app added to a file `stack sync` writes over are pointed out. A no-op on an app already moved.

export { authConfigEdit } from "./auth.ts";
export { policyTodos } from "./policy.ts";
