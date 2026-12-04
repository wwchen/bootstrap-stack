# @wwchen/stack-fe

The front end for an app on [`@wwchen/stack`](../stack): the lew-ds (LDS) wiring, the theme cookie, the icon sprite and its usage check, the Tailwind and LDS stylesheets, and the Storybook preview.

Peers, all required and pinned exactly: [`@wwchen/stack`](../stack) at this package's version, `next`, `react`, `react-dom`, `@lew-ds/lds`, `@lew-ds/lds-react`, `@lew-ds/open-icons`, `tailwindcss`, `@tailwindcss/postcss`, `@tailwindcss/vite`, `storybook` and `@storybook/nextjs-vite`.

## Entry points

| Import | What it gives you |
|---|---|
| `@wwchen/stack-fe` | the lew-ds components, `StackRoot` (the root of the page's `<body>`: the inline icon sprite, then the page), and the theme cookie helpers (`resolveTheme`, `htmlClassName`) |
| `@wwchen/stack-fe/icons` | `checkIcons({ srcDir, appIcons })`: the usage check that keeps an app's icon list exact |
| `@wwchen/stack-fe/globals.css` | the layer order, LDS's tokens and the Tailwind theme that maps colour, type, radius and shadow utilities onto LDS roles; imported first in the app's stylesheet, then `tailwindcss` |
| `@wwchen/stack-fe/app.css` | the CSS partial `globals.css` imports for what LDS leaves to the app |
| `@wwchen/stack-fe/storybook` | an app's Storybook set up as its root layout sets up a page: `stackPreview({ icons, fontVariable, bodyClassName })` (the `<html>` theme classes with a light/dark toolbar, the icon sprite, a logging stand-in for the App Router's `useRouter()`, the viewports), and `PHONE` and `SMALL_PHONE` story globals |

`@wwchen/stack-fe/stack` is the entry the `stack` CLI composes: `stack sync` writes the front end's agent blocks (the Design system section and the Storybook command) and its `.gitignore` entry for `storybook-static`, and owns three files: `.claude/rules/stack-ui.md` (the UI conventions for `src/app/**` and `src/components/**`), `.storybook/main.ts` (Storybook's config, with Tailwind's Vite plugin) and `storybook-deploy/vercel.json` (the Storybook preview's Vercel config). `@wwchen/stack-fe/configs/biome.json` is the Biome config an app extends after the core's: it excludes `storybook-static` and parses Tailwind's directives in CSS.

## What an app writes

These files are the app's own; the template writes each one.

`src/app/globals.css`:

```css
/* The stack's layer order and LDS wiring come first, then Tailwind (for layout). */
@import "@wwchen/stack-fe/globals.css";
@import "tailwindcss";
```

`postcss.config.mjs`:

```js
// Tailwind 4 runs as a PostCSS plugin; `src/app/globals.css` imports the stack's layer order first.
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
```

`src/components/app-icons.ts`, the glyphs the app names (`icon="…"`, `iconStart="…"`), which `StackRoot` inlines into every page; LDS adds the ones its own components draw:

```ts
export const APP_ICONS = ["log-out", "mail"] as const;
```

`tests/unit/icons.test.ts`, which keeps that list exact:

```ts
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
```

`.storybook/preview.tsx`, the app's own Storybook setup:

```tsx
import type { Preview } from "@storybook/nextjs-vite";
import { stackPreview } from "@wwchen/stack-fe/storybook";
import { Inter } from "next/font/google";
import { APP_ICONS } from "../src/components/app-icons.ts";
import "../src/app/globals.css";

// The root layout's face and classes, so a story looks as the page does (src/app/layout.tsx).
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

const preview: Preview = {
  ...stackPreview({
    icons: APP_ICONS,
    fontVariable: inter.variable,
    bodyClassName: "min-h-dvh bg-bg font-sans text-copy text-fg antialiased",
  }),
};

export default preview;
```

`package.json`: `@wwchen/stack-fe` in `dependencies` at the stack's version, with `next`, `react`, `react-dom`, `@lew-ds/lds`, `@lew-ds/lds-react` and `@lew-ds/open-icons`; `tailwindcss`, `@tailwindcss/postcss`, `@tailwindcss/vite`, `storybook`, `@storybook/nextjs-vite` and `vite` (which Storybook's and Tailwind's Vite packages peer on) in `devDependencies`. Each peer is at the exact version this package names, and `vite` at the version the template's `package.json` names. The scripts are `"storybook": "storybook dev -p 6006 --no-open"` and `"storybook:build": "storybook build"`; the shared CI runs `pnpm storybook:build` in every app.

`tsconfig.json`'s `include` names Storybook's config, `".storybook/**/*.ts"` and `".storybook/**/*.tsx"`: `**` skips dot-folders.
