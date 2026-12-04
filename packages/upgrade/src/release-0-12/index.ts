// 0.12's step: the UI moves into `@wwchen/stack-fe`. Every app gets the package, and the UI's imports move onto it: in TypeScript, and in the `@import` rules of the app's stylesheets. Each edit is a no-op on an app already moved.
import { FE } from "../modules.ts";

export { cssImportsEdit } from "./css-imports.ts";
export { feImportsEdit } from "./fe-imports.ts";

/** The packages this release adds to the app's dependencies, at the stack's version. */
export const ADDED = [FE];
