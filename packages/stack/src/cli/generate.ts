import type { StackPackage } from "../stack/contracts.ts";
import type { Output } from "./sync.ts";

/** The modules `stack sync` generates from the packages' runtime pieces; none until a package gives one. */
export function generatedModules(_packages: readonly StackPackage[]): Output[] {
  return [];
}
