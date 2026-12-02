import type { Preview } from "@storybook/nextjs-vite";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { type ReactNode, useEffect } from "react";
import { MINIMAL_VIEWPORTS } from "storybook/viewport";
import { StackRoot } from "../ui/index.tsx";
import { htmlClassName, type Theme } from "../ui/theme.ts";

/**
 * An app's Storybook, set up the way its root layout sets up a page: the same classes on `<html>` (theme, mode and font), the same inline icon sprite, and a router for `useRouter()`. An app's `.storybook/preview.tsx` imports its own stylesheet and font and spreads `stackPreview(...)`.
 *
 * Storybook's packages are optional peers: only an app's Storybook imports this module.
 */
export type StackPreviewOptions = {
  /** The app's `APP_ICONS`: the glyphs its components name, inlined as the root layout does. */
  icons: readonly string[];
  /** The `next/font` class the root layout passes to `htmlClassName` (`inter.variable`). */
  fontVariable?: string;
  /** The classes the root layout puts on `<body>`, added to Storybook's own `<body>` beside its layout classes. */
  bodyClassName?: string;
};

/** The toolbar's light/dark switch, as a story global. Anything but `"dark"` is light. */
export function storyTheme(value: unknown): Theme {
  return value === "dark" ? "dark" : "light";
}

/**
 * Writes what the root layout writes on the server. Storybook has no request, so the theme comes from the toolbar instead of the cookie, and the classes are set on the live document. `<html>` is the stack's alone; `<body>` also carries Storybook's layout classes, so the app's are added beside them.
 */
export function applyStoryTheme(
  document: {
    documentElement: { className: string };
    body: { classList: { add(...tokens: string[]): void } };
  },
  theme: Theme,
  options: Pick<StackPreviewOptions, "fontVariable" | "bodyClassName"> = {},
): void {
  document.documentElement.className = htmlClassName(theme, options.fontVariable);
  const body = options.bodyClassName?.split(/\s+/).filter(Boolean) ?? [];
  if (body.length > 0) document.body.classList.add(...body);
}

/**
 * The router `useRouter()` reads in a story. Storybook's own app-router mode does not render under Next 16.4 (its RedirectBoundary reads a context it never sets), so stories get Next's context directly. A navigation or refresh is logged to the browser console instead of happening.
 */
export const storyRouter: AppRouterInstance = {
  refresh: () => console.info("[storybook] router.refresh()"),
  push: (href: string) => console.info("[storybook] router.push", href),
  replace: (href: string) => console.info("[storybook] router.replace", href),
  back: () => console.info("[storybook] router.back()"),
  forward: () => console.info("[storybook] router.forward()"),
  prefetch: () => {},
  bfcacheId: "story",
};

const { mobile1, ...minimalViewports } = MINIMAL_VIEWPORTS;

/**
 * The viewport toolbar: a current phone (390 × 844, the width phone layouts are checked at), the 320px floor every page must fit with no horizontal scroll, then Storybook's minimal set. Storybook's own 320px entry is the stack's `smallPhone`, so it is listed once, under a name the stack owns.
 */
export const STORY_VIEWPORTS = {
  phone: { name: "Phone", styles: { width: "390px", height: "844px" }, type: "mobile" },
  smallPhone: { name: "Small phone", styles: mobile1.styles, type: "mobile" },
  ...minimalViewports,
} as const;

/** A story's `globals` that open it at a phone's width: `export const Narrow = { globals: PHONE }`. */
export const PHONE = { viewport: { value: "phone", isRotated: false } } as const;

/** A story's `globals` that open it at the 320px floor: `export const Narrowest = { globals: SMALL_PHONE }`. */
export const SMALL_PHONE = { viewport: { value: "smallPhone", isRotated: false } } as const;

function StoryRoot({
  theme,
  options,
  children,
}: {
  theme: Theme;
  options: StackPreviewOptions;
  children: ReactNode;
}) {
  const { fontVariable, bodyClassName } = options;
  useEffect(() => {
    applyStoryTheme(document, theme, { fontVariable, bodyClassName });
  }, [theme, fontVariable, bodyClassName]);
  return (
    <AppRouterContext.Provider value={storyRouter}>
      <StackRoot icons={options.icons}>{children}</StackRoot>
    </AppRouterContext.Provider>
  );
}

/**
 * The stack's part of an app's `.storybook/preview.tsx`: the theme toolbar (light and dark), the viewports, and a decorator that renders every story inside the root layout's set-up. Spread it, then add the app's own parameters or decorators.
 */
export function stackPreview(options: StackPreviewOptions): Preview {
  return {
    parameters: {
      layout: "padded",
      viewport: { options: STORY_VIEWPORTS },
    },
    globalTypes: {
      theme: {
        description: "Light or dark",
        toolbar: { title: "Theme", icon: "mirror", items: ["light", "dark"], dynamicTitle: true },
      },
    },
    initialGlobals: { theme: "light" },
    decorators: [
      (Story, context) => (
        <StoryRoot theme={storyTheme(context.globals.theme)} options={options}>
          <Story />
        </StoryRoot>
      ),
    ],
  };
}
