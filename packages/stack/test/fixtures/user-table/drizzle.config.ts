import { defineConfig } from "drizzle-kit";

// Regenerate the committed migration: pnpm exec drizzle-kit generate --config test/fixtures/user-table/drizzle.config.ts
export default defineConfig({
  dialect: "postgresql",
  schema: "./test/fixtures/user-table/schema.ts",
  out: "./test/fixtures/user-table/drizzle",
});
