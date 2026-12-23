// 0.17's step: `stack sync` writes what the running app reads of `stack.config.ts`'s settings into the generated `src/stack/settings.ts`, and deletes `src/lib/assume.ts`. The app's auth object passes `createAuth` that module's `authConfig`, whichever release the app comes from. A no-op on an app already moved.

export { authConfigEdit } from "./auth.ts";
