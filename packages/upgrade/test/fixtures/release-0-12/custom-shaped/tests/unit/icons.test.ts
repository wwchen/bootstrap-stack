import { fileURLToPath } from "node:url";
import { checkIcons } from "@wwchen/stack/ui/icons";
import { expect, it } from "vitest";
import { ICONS } from "../../src/components/ui/lds.tsx";

it("names only glyphs the sprite has", () => {
  const srcDir = fileURLToPath(new URL("../../src", import.meta.url));
  expect(checkIcons({ srcDir, appIcons: ICONS }).unknown).toEqual([]);
});
