import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cookieValue = vi.hoisted(() => ({ current: undefined as string | undefined }));
vi.mock("next/headers.js", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "theme" && cookieValue.current ? { value: cookieValue.current } : undefined,
  }),
}));

import {
  Button,
  htmlClassName,
  IconButton,
  Link,
  Row,
  resolveTheme,
  StackRoot,
  THEME_COOKIE,
} from "../src/ui/index.tsx";

describe("next/link bindings", () => {
  it("renders an anchor with the href for Button", () => {
    expect(renderToStaticMarkup(<Button href="/x">Go</Button>)).toContain('href="/x"');
  });

  it("renders a plain button when Button has no href", () => {
    const html = renderToStaticMarkup(<Button>Go</Button>);
    expect(html).toContain("<button");
    expect(html).not.toContain("<a");
  });

  it("renders Link with an href and Link without one", () => {
    expect(renderToStaticMarkup(<Link href="/y">Y</Link>)).toContain('href="/y"');
    expect(() => renderToStaticMarkup(<Link>Y</Link>)).not.toThrow();
  });

  it("renders Row and IconButton with an href", () => {
    expect(renderToStaticMarkup(<Row href="/r" title="R" />)).toContain('href="/r"');
    expect(renderToStaticMarkup(<IconButton icon="add" label="Add" href="/a" />)).toContain(
      'href="/a"',
    );
  });
});

describe("theme", () => {
  beforeEach(() => {
    cookieValue.current = undefined;
  });

  it("builds the html class", () => {
    expect(htmlClassName("dark", "font-x")).toBe("theme-product mode-dark font-x");
    expect(htmlClassName("light")).toBe("theme-product mode-light");
  });

  it("reads the theme cookie, defaulting to light", async () => {
    expect(THEME_COOKIE).toBe("theme");
    expect(await resolveTheme()).toBe("light");
    cookieValue.current = "dark";
    expect(await resolveTheme()).toBe("dark");
    cookieValue.current = "purple";
    expect(await resolveTheme()).toBe("light");
  });
});

describe("StackRoot", () => {
  it("renders the inline sprite with the app icons before its children", () => {
    const html = renderToStaticMarkup(
      <StackRoot icons={["add"]}>
        <p>child</p>
      </StackRoot>,
    );
    expect(html).toMatch(/^<svg[^>]*data-icon-sprite/);
    // "add" is the glyph for a plus in @lew-ds/open-icons; there is no glyph named "plus".
    expect(html).toContain('id="add"');
    expect(html.indexOf('id="add"')).toBeLessThan(html.indexOf("<p>child</p>"));
  });
});

describe("globals.css", () => {
  const css = readFileSync(new URL("../src/ui/globals.css", import.meta.url), "utf8");

  it("sets the layer order and imports lew-ds in layer(lds)", () => {
    expect(css).toContain("@layer theme, base, lds, components, utilities;");
    expect(css).toContain('@import "@lew-ds/lds/css/lds" layer(lds);');
    expect(css).toContain('@import "@lew-ds/lds/css/themes/product" layer(lds);');
    expect(css).toContain('@import "./app.css" layer(lds);');
  });

  it("maps the shared tokens and drops app-specific ones", () => {
    for (const token of [
      "--color-bg",
      "--color-fg",
      "--color-fg-subdued",
      "--color-border",
      "--text-copy",
      "--text-headline",
      "--spacing",
      "--radius-card",
      "--shadow-panel",
    ]) {
      expect(css).toContain(`${token}:`);
    }
    expect(css).not.toContain("--meter");
    expect(css).not.toContain("--row-");
    expect(css).not.toContain("--art");
  });
});
