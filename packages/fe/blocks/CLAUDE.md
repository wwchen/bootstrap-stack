<!-- Owned by @wwchen/stack-fe: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Design system

LDS, product theme (`@lew-ds/lds`) · Tailwind CSS v4 (layout only) · Storybook · `@wwchen/stack-fe` for the components, theme, styles and Storybook setup.

| Task | Command |
|---|---|
| Storybook | `pnpm storybook` (http://localhost:6006) · every story built, as CI does: `pnpm storybook:build` |

The design system is LDS (Lew Design System), product theme: `@lew-ds/lds`, `@lew-ds/lds-react` and `@lew-ds/open-icons`, pinned exactly. LDS paints through its own class names; the app never restyles them, and the app's `app.css` is the only place it fills a gap.

- Components come from `@lew-ds/lds-react`, imported through `@wwchen/stack-fe`. An icon-only action is `IconButton`. `<IconSprite>` in the root layout inlines the glyphs the app names and what LDS's components draw, nothing else; `checkIcons` guards it in a test.
- **Never hand-roll a pill, button, input, table or banner.** If LDS lacks something, fix it upstream in LDS, never at a call site.
- **Tailwind is for layout only.** Its colour, type, radius and shadow utilities resolve to LDS roles through `@wwchen/stack-fe/globals.css`. No raw hex or px in a component.
- Layouts respond to the width a component has (container queries), never to the device.
- Theme is a cookie (`theme-product mode-*`) read and written through `@wwchen/stack-fe`'s helpers.
- A design change lands in the component and its stories (narrow and wide) in the same change, and carries to every component that shows the same thing.
- Stories live beside their component as `*.stories.tsx` and render the real components from fixture data; a story never hand-builds a look. `PHONE` (390px) and `SMALL_PHONE` (320px) from `@wwchen/stack-fe/storybook` open a story narrow, and the toolbar switches light and dark.
