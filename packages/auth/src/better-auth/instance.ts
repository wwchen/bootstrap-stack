import type { AuthProvider } from "../types.ts";
import type { BetterAuthInstance } from "./index.ts";

/**
 * The Better Auth instance behind each provider, kept out of the provider itself: an app reaches auth through `StackAuth`, never Better Auth directly. This module is not a package export; the package's own tests read it.
 */
const instances = new WeakMap<AuthProvider, BetterAuthInstance>();

export function rememberInstance(
  provider: AuthProvider,
  instance: BetterAuthInstance,
): AuthProvider {
  instances.set(provider, instance);
  return provider;
}

/** The instance behind a provider `betterAuthProvider` built. */
export function betterAuthInstance(provider: AuthProvider): BetterAuthInstance {
  const instance = instances.get(provider);
  if (!instance) throw new Error("not a provider betterAuthProvider built");
  return instance;
}
