// The packages and module specifiers more than one edit names, each written once.

export const STACK = "@wwchen/stack";
export const AUTH = "@wwchen/stack-auth";
export const NOTIFY = "@wwchen/stack-notify";
export const INFRA = "@wwchen/stack-infra";
export const DB = "@wwchen/stack-db";
export const FE = "@wwchen/stack-fe";
export const CONNECTIONS_PKG = "@wwchen/stack-connections";
export const UPGRADE = "@wwchen/stack-upgrade";

/** The stack's Next.js integration: `apiHandler` and `healthRoute`. */
export const NEXT = `${STACK}/next`;
/** The stack's env module: `defineEnv` and the core's fragment. */
export const ENV = `${STACK}/env`;
/** Auth's env fragment and its test-only secret. */
export const AUTH_ENV = `${AUTH}/env`;
/** Connected accounts' path in the core up to 0.12, with their env fragment at `/env`: 0.13's step moves both to `@wwchen/stack-connections`. */
export const CONNECTIONS = `${STACK}/connections`;
/** Each package's `stack.config.ts` entry. */
export const stackEntry = (pkg: string) => `${pkg}/stack`;
/** The Biome config a package gives the app's `biome.json` to extend. */
export const biomeConfig = (pkg: string) => `${pkg}/configs/biome.json`;
