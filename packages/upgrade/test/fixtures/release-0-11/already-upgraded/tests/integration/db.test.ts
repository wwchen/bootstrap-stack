import { startTestDatabase } from "@wwchen/stack-db/testing";
import { expect, it } from "vitest";
import * as schema from "../../src/db/schema.ts";

it("starts", async () => {
  const database = await startTestDatabase({ schema });
  expect(database.url).toContain("127.0.0.1");
  await database.stop();
});
