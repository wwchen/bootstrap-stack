// Imported by the CLI with Node's type stripping: relative `.ts` imports only.
import { mailerFromEnv } from "@wwchen/stack-notify";
import { env } from "./env.ts";

/** Resend in production; everywhere else sign-in links go to the sink file. */
export const mailer = mailerFromEnv(env);
