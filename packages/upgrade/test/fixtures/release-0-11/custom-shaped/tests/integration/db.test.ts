import type { TestDatabase } from "@wwchen/stack/db/testing";
import { startTestDatabase } from "@wwchen/stack/db/testing";
import { describe, expect, it, vi } from "vitest";

vi.mock("@wwchen/stack/db", async (actual) => ({ ...(await actual()) }));

describe("the database", () => {
  it("starts", async () => {
    const database: TestDatabase<Record<string, never>> = await startTestDatabase({ schema: {} });
    expect(database.url).toContain("127.0.0.1");
    await database.stop();
  });
});
