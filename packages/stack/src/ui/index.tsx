import {
  type ButtonProps,
  type IconButtonProps,
  Button as LdsButton,
  IconButton as LdsIconButton,
  Link as LdsLink,
  Row as LdsRow,
  type LinkProps,
  type RowProps,
} from "@lew-ds/lds-react";
import { IconSprite } from "@lew-ds/lds-react/icon-sprite";
import NextLink from "next/link.js";
import type { ReactNode } from "react";

/**
 * The design system, as an app imports it: `@lew-ds/lds-react` (server components, but for the
 * five stateful ones, which carry their own `"use client"`), with one thing bound. Every component
 * that can take an `href` (Button, IconButton, Link, Row) renders it through `next/link`, so moving
 * between pages is a client navigation rather than a full reload. LDS takes the router's link as
 * `as`; a call site can still pass its own.
 *
 * Import every LDS component from here, never from the package directly, so no link forgets `as`.
 * This module has no `"use client"`: a server component can import it, and so can a client one.
 */
export * from "@lew-ds/lds-react";
export type { Theme } from "./theme.ts";
export { htmlClassName, resolveTheme, THEME_COOKIE } from "./theme.ts";

export function Button(props: ButtonProps) {
  return <LdsButton as={NextLink} {...props} />;
}

/** IconButton renders the package's own Button inside its Tooltip, so it needs the binding too. */
export function IconButton(props: IconButtonProps) {
  return <LdsIconButton as={NextLink} {...props} />;
}

/**
 * LDS's Link renders an anchor even with no `href` (a placeholder link), which `next/link` refuses:
 * the router's link only stands in when there is somewhere to go.
 */
export function Link(props: LinkProps) {
  return <LdsLink as={props.href === undefined ? undefined : NextLink} {...props} />;
}

export function Row(props: RowProps) {
  return <LdsRow as={NextLink} {...props} />;
}

/**
 * The root of an app's `<body>`: the inline icon sprite, then the page. Masked glyphs draw blank
 * from an external sprite in Chromium, so the sprite is in the document. `icons` is the app's own
 * glyphs (see `checkIcons`); LDS adds the ones its components draw.
 */
export function StackRoot({ icons, children }: { icons: readonly string[]; children: ReactNode }) {
  return (
    <>
      <IconSprite icons={icons} />
      {children}
    </>
  );
}
