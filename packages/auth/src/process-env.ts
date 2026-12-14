// The environment `createAuth` reads when it is given none, in a module of its own: the one place in this package that touches `process.env`.
import type { EnvSource } from "@wwchen/stack/env";

/** The process's environment itself, not a copy, so a variable is read as it is at each call. */
export function processEnv(): EnvSource {
  return process.env;
}
