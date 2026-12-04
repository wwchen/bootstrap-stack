// The app's Biome config (`biome.json`, or `biome.jsonc` where there is no `biome.json`) extends fe's config right after the core's: the UI's Biome settings (Storybook's build output ignored, Tailwind's directives parsed in CSS) are fe's, and the core's config holds none. Only an `extends` list of strings that names the core's config gets it; a config that does not extend the core's holds the app's own settings, and keeps them.
import type * as TS from "typescript";
import { biomeConfig, FE, STACK } from "../modules.ts";
import {
  applyEdits,
  findProperty,
  hasConflictMarkers,
  lineOf,
  syntaxError,
  type Ts,
} from "../syntax.ts";

const CORE = biomeConfig(STACK);
const FE_CONFIG = biomeConfig(FE);

/** The app's Biome config, `file`, with fe's config after the core's: `text` only when it changed the file, `todo` when it cannot read it. Comments and layout stay as they are; the app's Biome formats the file. */
export function biomeConfigEdit(
  ts: Ts,
  file: string,
  text: string,
): { text?: string; todo?: string } {
  if (hasConflictMarkers(text)) {
    return { todo: `${file}: resolve the merge conflict, then run the upgrade again` };
  }
  const sf = ts.parseJsonText(file, text);
  const broken = syntaxError(ts, sf);
  if (broken) {
    return {
      todo: `${file}:${lineOf(text, broken.pos)}: does not parse (${broken.message}); fix it, then run the upgrade again`,
    };
  }
  const root = sf.statements[0]?.expression;
  const extended =
    root && ts.isObjectLiteralExpression(root) ? findProperty(ts, root, "extends") : undefined;
  const list = extended && ts.isPropertyAssignment(extended) ? extended.initializer : undefined;
  if (!list || !ts.isArrayLiteralExpression(list)) return {};
  const names = list.elements.map((element) =>
    ts.isStringLiteral(element) ? element.text : undefined,
  );
  const at = names.indexOf(CORE);
  if (at === -1 || names.includes(undefined) || names.includes(FE_CONFIG)) return {};
  const end = (list.elements[at] as TS.StringLiteral).end;
  return { text: applyEdits(text, [{ start: end, end, text: `, "${FE_CONFIG}"` }]) };
}
