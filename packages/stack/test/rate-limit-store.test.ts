import { fileURLToPath } from "node:url";
import { databaseRateLimitStore } from "@wwchen/stack-auth/better-auth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDatabase, type TestDatabase } from "../src/db/testing/index.ts";
import * as fixture from "./fixtures/schema.ts";

/**
 * The auth package's `rate_limit` store over this package's harness, so it also runs on the real Postgres of CI's `postgres` job (`TEST_DATABASE_URL`), where the pool's connections hit one row at once.
 */

const HOUR = 60 * 60 * 1000;
let database: TestDatabase<typeof fixture>;

beforeAll(async () => {
  database = await startTestDatabase({
    schema: fixture,
    migrationsFolder: fileURLToPath(new URL("./fixtures/drizzle", import.meta.url)),
  });
});

afterAll(async () => {
  await database.stop();
});

describe("databaseRateLimitStore", () => {
  it("counts concurrent hits on one bucket exactly, allowing only `limit` of them", async () => {
    const stores = Array.from({ length: 5 }, () =>
      databaseRateLimitStore(database.db, fixture.rateLimit, "secret"),
    );

    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => stores[i % 5]?.hit("bucket", 25, HOUR)),
    );

    expect(results.filter((r) => r?.allowed)).toHaveLength(25);
    const rows = await database.db
      .select({ count: fixture.rateLimit.count })
      .from(fixture.rateLimit);
    expect(rows).toEqual([{ count: 40 }]);
  });
});
