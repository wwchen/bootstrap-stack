import { fileURLToPath } from "node:url";
import { checkIcons } from "@wwchen/stack-fe/icons";
import { describe, expect, it } from "vitest";
import { APP_ICONS } from "@/components/app-icons";

describe("APP_ICONS", () => {
  // A glyph a component names but the sprite lacks renders as nothing, with no error anywhere.
  it("holds exactly the glyphs the app names, all from @lew-ds/open-icons", () => {
    const report = checkIcons({
      srcDir: fileURLToPath(new URL("../../src", import.meta.url)),
      appIcons: APP_ICONS,
    });
    expect(report).toEqual({ unknown: [], unused: [], notInOpenIcons: [] });
  });
});
