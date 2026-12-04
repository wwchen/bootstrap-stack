// The UI's imports onto `@wwchen/stack-fe`: `@wwchen/stack/ui`, its `/icons`, `/globals.css` and `/app.css` subpaths, and `@wwchen/stack/storybook`, found with the TypeScript compiler API. A comment or a string that names an old path is never changed; a string that is exactly one is pointed out on every run while it is there.
import type * as TS from "typescript";
import { FE, STACK } from "../modules.ts";
import { type FileChange, movePaths, NO_CHANGE, type Ts } from "../syntax.ts";

const OLD_UI = `${STACK}/ui`;
const OLD_STORYBOOK = `${STACK}/storybook`;
/** 0.11's stylesheets, each with the specifier that replaces it: the paths a CSS `@import` names. A Map, so no string matches an inherited property name. */
export const MOVED_CSS = new Map<string, string>([
  [`${OLD_UI}/globals.css`, `${FE}/globals.css`],
  [`${OLD_UI}/app.css`, `${FE}/app.css`],
]);
/** 0.11's UI paths, each with the specifier that replaces it. */
const MOVED = new Map<string, string>([
  [OLD_UI, FE],
  [`${OLD_UI}/icons`, `${FE}/icons`],
  ...MOVED_CSS,
  [OLD_STORYBOOK, `${FE}/storybook`],
]);

/** Whether a specifier is `@wwchen/stack/ui` or one of its subpaths. */
const isOldUiPath = (specifier: string) =>
  specifier === OLD_UI || specifier.startsWith(`${OLD_UI}/`);

/** Whether a specifier is `@wwchen/stack/ui`, `@wwchen/stack/storybook` or a subpath of either. */
export const isOldPath = (specifier: string) =>
  isOldUiPath(specifier) ||
  specifier === OLD_STORYBOOK ||
  specifier.startsWith(`${OLD_STORYBOOK}/`);

/** Moves every module reference (static, dynamic, side-effect, `import type`, `import x = require`, `vi.mock`) off the old UI paths. */
export function feImportsEdit(ts: Ts, sf: TS.SourceFile, path: string): FileChange {
  if (!sf.text.includes(OLD_UI) && !sf.text.includes(OLD_STORYBOOK)) return NO_CHANGE;
  return movePaths(ts, sf, path, {
    moved: MOVED,
    isOld: isOldPath,
    unknown: (name) =>
      `"${name}" is not a path ${STACK} or ${FE} exports; import it from "${FE}" or one of its subpaths (/icons, /storybook, /globals.css, /app.css)`,
  });
}
