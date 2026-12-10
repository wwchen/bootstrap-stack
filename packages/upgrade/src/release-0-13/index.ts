// 0.13's step: connected accounts move into `@wwchen/stack-connections`. An app that uses them gets the package, their imports move onto it, and the env stops listing `connectionsEnv` after the generated `fragments`, which carries it. Each edit is a no-op on an app already moved.

export { connectionsImportsEdit } from "./connections-imports.ts";
export { connectionsEnvEdit } from "./env.ts";

/**
 * Whether the app gets `@wwchen/stack-connections`: a source refers to the core's old path (`referencesOldPath`), or names `TOKEN_ENCRYPTION_KEY` (`namesKey`) on an app from before 0.10, which does not list `@wwchen/stack-infra` (`listedInfraBefore`). On a later app the variable alone is no sign: one that has dropped the package and keeps a key of its own must not get it back. Each fact is read from the app's files before any edit.
 */
export const addsConnections = (facts: {
  referencesOldPath: boolean;
  namesKey: boolean;
  listedInfraBefore: boolean;
}): boolean => facts.referencesOldPath || (facts.namesKey && !facts.listedInfraBefore);
