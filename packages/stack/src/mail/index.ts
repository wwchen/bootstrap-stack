import { waitForLink } from "@wwchen/stack-notify";

export * from "@wwchen/stack-notify";

/** @deprecated Use `waitForMagicLink` from `@wwchen/stack-auth`, or `waitForLink` for any other link. */
export const waitForMagicLink = waitForLink;
