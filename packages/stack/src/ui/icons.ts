import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COMPONENT_ICONS } from "@lew-ds/lds";
import * as lds from "@lew-ds/lds-react";
import names from "@lew-ds/open-icons/names.json" with { type: "json" };

/**
 * The page's icon sprite holds the app's icons plus what LDS's components draw on their own. A
 * glyph a component names but the sprite lacks renders as nothing, with no error anywhere, so this
 * reads every glyph name the app's source hands an LDS component and checks it is in the sprite.
 */

export interface IconReport {
  /** Named in source, in neither the app's icons nor LDS's component icons. */
  unknown: string[];
  /** In the app's icons, named nowhere in source. */
  unused: string[];
  /** In the app's icons, not a glyph `@lew-ds/open-icons` ships. */
  notInOpenIcons: string[];
}

/** The components `@lew-ds/lds-react` exports: only their icon props name glyphs. */
const LDS_COMPONENTS = new Set(Object.keys(lds).filter((name) => /^[A-Z]/.test(name)));

/** The icon props of an LDS element; `name` counts only on `<Icon>`. */
const ICON_PROP = /(?<![\w-])(iconStart|iconEnd|icon|name)=/g;

/** A string that could be a glyph name: lower-case words joined by hyphens. */
const GLYPH = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** A file that imports the design system, where `icon: "…"` in an object is an option's glyph. */
const IMPORTS_LDS = /from "(?:@wwchen\/stack\/ui|@lew-ds\/lds-react)"/;

/** An icon named as data: `icon: "home"` (or `iconStart`/`iconEnd`) in an object literal. */
const ICON_DATA = /\b(?:icon|iconStart|iconEnd):\s*"([^"]+)"/g;

/**
 * Whether the file renders an LDS component, however it imports it: an app's own re-export
 * (`@/components/ui/lds`) is as much LDS as `@wwchen/stack/ui`. A file that does is where a glyph
 * listed as data (`{ href: "/", icon: "home" }`, handed on as `<Icon name={view.icon} />`) is drawn.
 */
function rendersLds(text: string): boolean {
  for (const tag of text.matchAll(/<([A-Z]\w*)/g)) {
    if (LDS_COMPONENTS.has(tag[1] as string)) return true;
  }
  return false;
}

/** The text of a `{…}` attribute value starting at `open`, braces balanced. */
function braced(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/**
 * Whether the tag opened at `from` is still open at `to`: no `>` outside braces and quotes between
 * them. A `=>` or `>` inside a `{…}` value or a string does not close it.
 */
function tagOpenAt(text: string, from: number, to: number): boolean {
  let depth = 0;
  let quote = "";
  for (let i = from; i < to; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === ">" && depth === 0) return false;
  }
  return true;
}

/** The name of the tag whose opening `<…>` the prop at `at` sits inside, or undefined. */
function enclosingTag(text: string, at: number): string | undefined {
  const opens = [...text.slice(0, at).matchAll(/<([A-Za-z]\w*)/g)];
  for (const open of opens.reverse()) {
    if (tagOpenAt(text, open.index ?? 0, at)) return open[1];
  }
  return undefined;
}

/**
 * Every glyph name a JSX source hands an LDS component: a literal (`iconStart="edit"`) or any
 * string in an expression (`iconStart={open ? "chevron-up" : "chevron-down"}`), except an
 * attribute value nested inside it (`type="button"` on an element passed as the icon). Also an
 * `icon: "…"` in an object literal (a SegmentedControl option, a nav's list of views), in a file
 * that imports LDS or renders an LDS component.
 */
function glyphNamesIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(ICON_PROP)) {
    const at = match.index ?? 0;
    const owner = enclosingTag(text, at);
    if (!owner || !LDS_COMPONENTS.has(owner)) continue;
    if (match[1] === "name" && owner !== "Icon") continue;
    const start = at + match[0].length;
    if (text[start] === '"') {
      found.push(text.slice(start + 1, text.indexOf('"', start + 1)));
    } else if (text[start] === "{") {
      for (const literal of braced(text, start).matchAll(/(=)?"([^"]*)"/g)) {
        if (!literal[1] && GLYPH.test(literal[2] ?? "")) found.push(literal[2] as string);
      }
    }
  }
  if (IMPORTS_LDS.test(text) || rendersLds(text)) {
    for (const option of text.matchAll(ICON_DATA)) found.push(option[1] as string);
  }
  return found;
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => join(dir, file));
}

export function checkIcons(opts: { srcDir: string; appIcons: readonly string[] }): IconReport {
  const inSprite = new Set<string>([...opts.appIcons, ...COMPONENT_ICONS]);
  const used = new Set(tsxFiles(opts.srcDir).flatMap((f) => glyphNamesIn(readFileSync(f, "utf8"))));
  const shipped = new Set<string>(names);
  return {
    unknown: [...used].filter((name) => !inSprite.has(name)),
    unused: opts.appIcons.filter((name) => !used.has(name)),
    notInOpenIcons: opts.appIcons.filter((name) => !shipped.has(name)),
  };
}
