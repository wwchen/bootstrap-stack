import { defineConfig } from "drizzle-kit";

// Regenerate the committed migration: pnpm exec drizzle-kit generate --config test/fixtures/drizzle.config.ts
export default defineConfig({
  dialect: "postgresql",
  schema: "./test/fixtures/schema.ts",
  out: "./test/fixtures/drizzle",
});
