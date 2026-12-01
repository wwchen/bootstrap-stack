export type Theme = "light" | "dark";

export const THEME_COOKIE = "theme";

/**
 * The classes LDS needs on `<html>`: the product theme (its ramps, type, radii and shadows) and the
 * mode its dark rules key on (`.mode-dark .lds-tag`). Pure, so a root layout and Storybook write
 * the same thing. `extra` is appended (an app's `next/font` class).
 */
export function htmlClassName(theme: Theme, extra?: string): string {
  const base = `theme-product mode-${theme}`;
  return extra ? `${base} ${extra}` : base;
}

/**
 * The server-side theme read: the `theme` cookie, `light` unless it says `dark`. Dark mode is
 * correct in the FIRST server response, before any client script runs, because the root layout
 * calls this during render and writes the class onto `<html>`.
 *
 * `next/headers.js` is imported on call, not at the top: `@wwchen/stack/ui` also re-exports the
 * design system's components, and a client component importing a Button from it must not pull
 * `next/headers` into the client bundle.
 */
export async function resolveTheme(): Promise<Theme> {
  const { cookies } = await import("next/headers.js");
  const store = await cookies();
  return store.get(THEME_COOKIE)?.value === "dark" ? "dark" : "light";
}
