import { assertDevDatabase, explicitSslMode, isLoopbackUrl } from "@wwchen/stack/db";
import { loadEnvFile } from "@wwchen/stack/env";
import { defineConfig } from "drizzle-kit";

// drizzle-kit is a standalone CLI: nothing else loads `.env` for it. Real variables (the ones
// `stack with-neon` and `stack vercel-build` set) always win over the file.
loadEnvFile();

// Migrations use the direct endpoint: Neon's pooled one (PgBouncer, transaction mode) cannot run
// them reliably. Never when DATABASE_URL is loopback, so a leftover UNPOOLED in `.env` cannot send
// a local migrate to Neon. `drizzle-kit generate` needs no database at all.
const url = isLoopbackUrl(process.env.DATABASE_URL)
  ? process.env.DATABASE_URL
  : process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

if (url) {
  assertDevDatabase(url, {
    nodeEnv: process.env.NODE_ENV,
    allowRemote: process.env.ALLOW_REMOTE_DATABASE,
    envFile: process.env.ENV_FILE,
    productionHost: process.env.PRODUCTION_DATABASE_HOST,
  });
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  schemaFilter: ["public"],
  // `sslmode=require` spelled out as the `verify-full` pg already applies, without its warning.
  ...(url ? { dbCredentials: { url: explicitSslMode(url) } } : {}),
  strict: true,
  verbose: true,
});
