import { AsyncLocalStorage } from "node:async_hooks";

/**
 * What Next's Node runtime does before any of its modules load: it puts `AsyncLocalStorage` on
 * `globalThis`. Next's request scope (`headers()`, `cookies()`) is built on it and falls back to a
 * stub that throws when it is missing, so this must run before the first `next/*` import — hence a
 * setup file rather than a line in a test.
 */
(globalThis as { AsyncLocalStorage?: typeof AsyncLocalStorage }).AsyncLocalStorage ??=
  AsyncLocalStorage;
