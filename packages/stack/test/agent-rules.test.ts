import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { writeAgentFiles } = require("next/dist/server/lib/generate-agent-files.js") as {
  writeAgentFiles(dir: string): { agentsMd: string };
};

const example = fileURLToPath(new URL("../../../examples/basic/", import.meta.url));

// The template ships Next's agent rules block so a new app's first `next dev` leaves AGENTS.md
// as committed. A Next upgrade that changes the block fails this test: copy the new block into
// `template/AGENTS.md.jinja` and regenerate the example.
describe("the template's AGENTS.md", () => {
  it("already holds the agent rules block the pinned next dev writes", () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-rules-"));
    try {
      copyFileSync(join(example, "AGENTS.md"), join(dir, "AGENTS.md"));
      const before = readFileSync(join(dir, "AGENTS.md"), "utf8");
      expect(writeAgentFiles(dir).agentsMd).toBe("unchanged");
      expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
