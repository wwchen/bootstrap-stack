// 0.12's step: the UI moves into `@wwchen/stack-fe`. Every app gets the package, and the UI's imports move onto it: in TypeScript, and in the `@import` rules of the app's stylesheets. The app's Biome config (`biome.json`, or `biome.jsonc` where there is none) extends fe's config after the core's, and `stack sync` takes over fe's Storybook config and the preview's deploy config, as stack.files.json records. Each edit is a no-op on an app already moved.
import { FE } from "../modules.ts";

export { biomeConfigEdit } from "./biome-config.ts";
export { cssImportsEdit } from "./css-imports.ts";
export { feImportsEdit } from "./fe-imports.ts";
export { OWNED } from "./owned-files.ts";

/** The packages this release adds to the app's dependencies, at the stack's version. */
export const ADDED = [FE];
