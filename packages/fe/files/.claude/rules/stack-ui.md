---
description: LDS design system, layout and accessibility conventions for pages and components (owned by @wwchen/stack-fe)
paths:
  - "src/app/**"
  - "src/components/**"
---

<!-- Owned by @wwchen/stack-fe: `stack sync` writes this file. Put this app's own UI rules in another file under .claude/rules/. -->

# UI conventions (stack)

- **LDS is the design system**: `@lew-ds/lds` and its React binding `@lew-ds/lds-react`. Import every component from `@wwchen/stack-fe`, never from the package directly: that module routes `Button`, `IconButton`, `Link` and `Row` hrefs through `next/link`. Components emit LDS's own markup and LDS's stylesheet paints them. **Never hand-roll a pill, badge, button, input, table or banner**, and never restyle an `lds-*` class from a call site. If LDS lacks something, fix it upstream in LDS.
- **Tailwind is for layout** (flex, grid, gap, width, alignment, truncation). Colour, type, radius and shadow utilities exist only as LDS roles, from `@wwchen/stack-fe/globals.css`: `bg-bg`, `bg-surface`, `border-border`, `border-border-subdued`, `text-fg`, `text-fg-subdued`, `text-icon`, `text-accent`, `text-link`, `text-danger`; `text-micro` · `text-secondary` · `text-small` · `text-copy` · `text-emphasis` · `text-section` · `text-headline`; `rounded-card`, `shadow-panel`. No raw hex or px in a component.
- Which component: an action is a **Button** (one `emphasis="strong"` per view for the main action; `variant="tertiary"` for quiet and cancel); an icon-only action is an **IconButton**, whose one `label` is both its `aria-label` and its Tooltip. Navigation is a **Link**. A list of like things is **Row**s; tabular data is a **Table** with a `<caption>` or `aria-label`. A condition the page states until it changes is a **Banner**; a one-line status beside a control is **Inline** (`role="alert"` for an error).
- **Icons:** a glyph the app names must be in `APP_ICONS` (`src/components/app-icons.ts`); only those, plus what LDS's components draw, are inlined into the page by `StackRoot`. The icons test (`checkIcons`) keeps the list exact.
- **Dark mode** is `theme-product mode-dark` on `<html>`, written by the server from the theme cookie in the first response (`resolveTheme`, `htmlClassName`). No client-side theme fix-up. The Tailwind `dark:` variant keys on `.mode-dark`.
- Every list and async surface specifies loading, empty and error. The empty state names the next action, never "No data".
- **Storybook** shows every UI state from fixtures: stories sit beside their component as `*.stories.tsx` and render the real components, never a hand-built look. A design change lands in the component and its stories (narrow and wide) in the same change. Check a changed story wide and narrow (`PHONE` and `SMALL_PHONE` from `@wwchen/stack-fe/storybook`), in light and dark; CI's `pnpm storybook:build` only proves every story compiles.
- Server components by default; `"use client"` on the smallest leaf that needs state or an event handler, never on a layout.
- Content: sentence case, specific verbs on actions, errors that state the fix.
- `font-variant-numeric: tabular-nums` (`data-numeric`) on every money and count figure.
- **Layouts respond to the width a component has (container queries), never to the device.** No user-agent checks; prefer a fluid layout (wrap, `minmax`) to a hard switch.
- Accessibility is a build gate, not polish: one `h1` per page, landmarks on every layout, a visible focus ring at 3:1 or more, a label on every input, errors as text and not colour alone, 24×24 minimum pointer targets, usable at 200% zoom and 320 CSS px wide with no horizontal scroll.
- Never render free text from a URL. A page reads short codes from the query (`?sent=1`) and says its own fixed sentence.
