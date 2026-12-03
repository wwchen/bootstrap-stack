// An app that builds its auth tables once and exports four of them: drizzle-kit sees no rate_limit table.
import { authTables } from "@wwchen/stack/auth/better-auth";

const tables = authTables();
export const { appUser, session, account, verification } = tables;
