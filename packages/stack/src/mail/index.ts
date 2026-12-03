import { waitForLink } from "@wwchen/stack-notify";

export * from "@wwchen/stack-notify";

/** @deprecated Use `waitForLink`; the sign-in wrapper moves to `@wwchen/stack-auth`. */
export const waitForMagicLink = waitForLink;
