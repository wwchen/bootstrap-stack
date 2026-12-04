import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

it("finds the stack's blocks current", () => {
  const result = spawnSync("pnpm", ["exec", "stack", "sync-blocks", "--check"], {
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
});
