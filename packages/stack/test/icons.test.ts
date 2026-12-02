import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkIcons } from "../src/ui/icons.ts";

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "stack-icons-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

describe("checkIcons", () => {
  it("is clean when the sprite and the source agree", () => {
    const srcDir = project({
      "a.tsx": `<Button iconStart="add" /><Icon size={16} name="clock" />`,
    });
    expect(checkIcons({ srcDir, appIcons: ["add", "clock"] })).toEqual({
      unknown: [],
      unused: [],
      notInOpenIcons: [],
    });
  });

  it("reads every string in an icon expression, recursing into directories", () => {
    const srcDir = project({
      "nested/b.tsx": `<Button iconEnd={open ? "chevron-up" : "chevron-down"} />`,
    });
    const report = checkIcons({ srcDir, appIcons: ["chevron-up"] });
    expect(report.unknown).toEqual(["chevron-down"]);
  });

  it("reports an unknown glyph, an unused app icon, and a name open-icons lacks", () => {
    const srcDir = project({
      "a.tsx": `<Button iconStart="no-such-glyph" /><Icon name="add" />`,
    });
    expect(checkIcons({ srcDir, appIcons: ["add", "clock", "not-a-real-icon"] })).toEqual({
      unknown: ["no-such-glyph"],
      unused: ["clock", "not-a-real-icon"],
      notInOpenIcons: ["not-a-real-icon"],
    });
  });

  it("skips non-LDS components and nested attribute values", () => {
    const srcDir = project({
      "a.tsx": `<StateIcon icon="captured" /><Tag icon={<Icon name="info" aria-label="Info" />}>x</Tag>`,
    });
    expect(checkIcons({ srcDir, appIcons: ["info"] }).unknown).toEqual([]);
  });

  it("counts an icon in an object literal only when the file imports lew-ds", () => {
    const srcDir = project({
      "with.tsx": `import { SegmentedControl } from "@wwchen/stack/ui";\nconst o = [{ icon: "add" }];`,
      "without.tsx": `const o = [{ icon: "zzz-nope" }];`,
    });
    expect(checkIcons({ srcDir, appIcons: ["add"] }).unknown).toEqual([]);
  });

  it("counts icons listed as data in a file that renders LDS through the app's own re-export", () => {
    const srcDir = project({
      "nav.tsx": `import { Icon } from "@/components/ui/lds";
export const VIEWS = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/things", label: "Things", iconStart: "zzz-missing" },
];
export const Nav = () => VIEWS.map((v) => <Icon name={v.icon} />);`,
      "plain.tsx": `const o = [{ icon: "zzz-not-lds" }];
export const P = () => <div>{o.length}</div>;`,
    });
    expect(checkIcons({ srcDir, appIcons: ["home"] })).toEqual({
      unknown: ["zzz-missing"],
      unused: [],
      notInOpenIcons: [],
    });
  });

  it("does not read native elements' name or icon attributes after an LDS tag", () => {
    const srcDir = project({
      "a.tsx": `<Icon name="add" />
<input name="email" /><select name="kind" /><form name="signup"></form>
<div icon="nope" iconStart="nope2" />`,
    });
    expect(checkIcons({ srcDir, appIcons: ["add"] }).unknown).toEqual([]);
  });

  it("refuses data-icon and aria-icon attributes", () => {
    const srcDir = project({
      "a.tsx": `<Button data-icon="nope" aria-icon="nope2" iconStart="add" />`,
    });
    expect(checkIcons({ srcDir, appIcons: ["add"] }).unknown).toEqual([]);
  });

  it("detects a multi-line tag and a prop after a nested icon element", () => {
    const srcDir = project({
      "a.tsx": `<Icon
  name="add"
/>
<Tag icon={<Icon name="clock" />} iconEnd="no-such-end">x</Tag>`,
    });
    expect(checkIcons({ srcDir, appIcons: [] }).unknown).toEqual(["add", "clock", "no-such-end"]);
  });
});
