import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { useContext } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyStoryTheme,
  PHONE,
  SMALL_PHONE,
  STORY_VIEWPORTS,
  stackPreview,
  storyRouter,
  storyTheme,
} from "../src/storybook/index.tsx";

const fakeDocument = () => {
  const body = new Set(["sb-main-padded"]);
  return {
    documentElement: { className: "stale" },
    body: {
      classList: {
        add: (...tokens: string[]) => {
          for (const token of tokens) body.add(token);
        },
      },
    },
    bodyClasses: () => [...body],
  };
};

describe("the story theme", () => {
  it("is dark only for the toolbar's dark", () => {
    expect(storyTheme("dark")).toBe("dark");
    for (const value of ["light", undefined, "", "Dark", 1])
      expect(storyTheme(value)).toBe("light");
  });

  it("writes the root layout's <html> classes, font included, for light and dark", () => {
    const doc = fakeDocument();
    applyStoryTheme(doc, "dark", { fontVariable: "font-x" });
    expect(doc.documentElement.className).toBe("theme-product mode-dark font-x");
    applyStoryTheme(doc, "light", { fontVariable: "font-x" });
    expect(doc.documentElement.className).toBe("theme-product mode-light font-x");
    applyStoryTheme(doc, "light");
    expect(doc.documentElement.className).toBe("theme-product mode-light");
  });

  it("adds the app's body classes beside Storybook's own, and only when given", () => {
    const doc = fakeDocument();
    applyStoryTheme(doc, "light");
    expect(doc.bodyClasses()).toEqual(["sb-main-padded"]);
    applyStoryTheme(doc, "light", { bodyClassName: " bg-bg  text-fg " });
    expect(doc.bodyClasses()).toEqual(["sb-main-padded", "bg-bg", "text-fg"]);
  });
});

describe("the story router", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs every navigation instead of making it", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    storyRouter.push("/a");
    storyRouter.replace("/b");
    storyRouter.refresh();
    storyRouter.back();
    storyRouter.forward();
    storyRouter.prefetch("/c");
    expect(info.mock.calls).toEqual([
      ["[storybook] router.push", "/a"],
      ["[storybook] router.replace", "/b"],
      ["[storybook] router.refresh()"],
      ["[storybook] router.back()"],
      ["[storybook] router.forward()"],
    ]);
  });
});

describe("viewports", () => {
  it("lists a phone, the 320px floor, then Storybook's minimal set, each once", () => {
    expect(Object.keys(STORY_VIEWPORTS)).toEqual([
      "phone",
      "smallPhone",
      "mobile2",
      "tablet",
      "desktop",
    ]);
    expect(STORY_VIEWPORTS.phone.styles).toEqual({ width: "390px", height: "844px" });
    expect(STORY_VIEWPORTS.smallPhone.styles.width).toBe("320px");
  });

  it("opens a story at a viewport the toolbar has", () => {
    for (const globals of [PHONE, SMALL_PHONE]) {
      expect(Object.keys(STORY_VIEWPORTS)).toContain(globals.viewport.value);
    }
  });
});

describe("stackPreview", () => {
  const preview = stackPreview({ icons: ["add"], fontVariable: "font-x" });

  it("adds a light/dark toolbar that starts light, and the viewports", () => {
    expect(preview.globalTypes?.theme?.toolbar?.items).toEqual(["light", "dark"]);
    expect(preview.initialGlobals).toEqual({ theme: "light" });
    expect(preview.parameters?.viewport).toEqual({ options: STORY_VIEWPORTS });
  });

  it("renders a story after the icon sprite, inside the story router", () => {
    function Probe() {
      return <p>{useContext(AppRouterContext) === storyRouter ? "routed" : "no router"}</p>;
    }
    const [decorator] = preview.decorators as ((
      story: () => React.ReactNode,
      context: { globals: Record<string, unknown> },
    ) => React.ReactNode)[];
    const html = renderToStaticMarkup(decorator(() => <Probe />, { globals: { theme: "dark" } }));
    expect(html).toMatch(/^<svg[^>]*data-icon-sprite/);
    expect(html).toContain('id="add"');
    expect(html).toContain("<p>routed</p>");
    expect(html.indexOf('id="add"')).toBeLessThan(html.indexOf("<p>routed</p>"));
  });
});
