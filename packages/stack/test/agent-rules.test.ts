import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { writeAgentFiles } = require("next/dist/server/lib/generate-agent-files.js") as {
  writeAgentFiles(dir: string): { agentsMd: string };
};

const root = fileURLToPath(new URL("../../../", import.meta.url));
const template = join(root, "template");

// The template ships Next's agent rules block so a new app's first `next dev` leaves AGENTS.md as committed. A Next upgrade that changes the block fails this test: copy the new block into `template/AGENTS.md.jinja`.
describe("the template's AGENTS.md", () => {
  it("already holds the agent rules block the pinned next dev writes", () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-rules-"));
    try {
      copyFileSync(join(template, "AGENTS.md.jinja"), join(dir, "AGENTS.md"));
      const before = readFileSync(join(dir, "AGENTS.md"), "utf8");
      expect(writeAgentFiles(dir).agentsMd).toBe("unchanged");
      expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// An agent whose page needs another site's image must find the setting before it finds the header.
describe("the core's blocks", () => {
  it.each(["AGENTS.md", "CLAUDE.md"])(
    "%s says where another origin goes, and that no code sets the policy",
    (file) => {
      const block = readFileSync(join(root, "packages/stack/blocks", file), "utf8");
      expect(block).toContain("`coreSettings({ allowedOrigins })`");
      expect(block).toContain("No code sets `Content-Security-Policy`");
    },
  );
});

// `stack sync` writes sign-in's settings to `src/stack/settings.ts`. Only the upgrade, which moves an app off `src/lib/assume.ts`, has a reason to name that file.
describe("what an app's agents and owner read", () => {
  const packages = readdirSync(join(root, "packages"));
  const texts = [
    ...packages.flatMap((pkg) => {
      const blocks = join("packages", pkg, "blocks");
      return existsSync(join(root, blocks))
        ? readdirSync(join(root, blocks)).map((file) => join(blocks, file))
        : [];
    }),
    ...packages.filter((pkg) => pkg !== "upgrade").map((pkg) => join("packages", pkg, "README.md")),
    "docs/runbook.md",
  ];

  it.each(texts)("%s does not name src/lib/assume.ts", (path) => {
    expect(readFileSync(join(root, path), "utf8")).not.toContain("src/lib/assume.ts");
  });
});
