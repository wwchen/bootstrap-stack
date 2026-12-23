// The origins an app added to the Content-Security-Policy in a file `stack sync` writes over: under `withStack`'s option `cspConnectSrc`, which this release's `withStack` does not take, or in a policy written into the file. `stack sync` drops them and everything passes without them, so the upgrade, which runs before it, says where they go.
import type * as TS from "typescript";
import { NEXT_CONFIG, PROXY } from "../paths.ts";
import { lineOf, parse, type Ts } from "../syntax.ts";

const OPTION = "cspConnectSrc";
/** The policy's header. `Content-Security-Policy-Report-Only` is another, which refuses nothing. */
const POLICY_HEADER = "Content-Security-Policy";
const SETTING = "coreSettings({ allowedOrigins }) in stack.config.ts";

/** What holds origins: the name it goes by in code, and the line that says where they go. */
type Holder = { is(name: string): boolean; said: string };

const option: Holder = {
  is: (name) => name === OPTION,
  said: `stack sync writes over this file: list the origins in \`${OPTION}\` under \`connect\` in ${SETTING}`,
};
const policy: Holder = {
  // Header names have no case.
  is: (name) => name.toLowerCase() === POLICY_HEADER.toLowerCase(),
  said: `stack sync writes over this file, and the ${POLICY_HEADER} in it goes: list its origins in ${SETTING}`,
};

/** The owned files whose code can widen or replace the policy, each with what is looked for in it. */
const FILES: readonly [path: string, holders: readonly Holder[]][] = [
  [NEXT_CONFIG, [option, policy]],
  [PROXY, [policy]],
];

/** The lines to do by hand for the origins in the files `owned` names, which `stack sync` writes: one for each file and holder, at the first place that names it. A file `owned` does not name is not written over: one at an owned path has a line that says so, and `stack check` names a policy in any other. */
export function policyTodos(
  ts: Ts,
  read: (path: string) => string | undefined,
  owned: ReadonlySet<string>,
): string[] {
  return FILES.flatMap(([path, holders]) => {
    const text = owned.has(path) ? read(path) : undefined;
    if (text === undefined) return [];
    const sf = parse(ts, path, text);
    return holders.flatMap(({ is, said }) => {
      const at = firstNamed(ts, sf, is);
      return at ? [`${path}:${lineOf(text, at.getStart(sf))}: ${said}`] : [];
    });
  });
}

/** The first identifier or string whose whole text `is` accepts. A comment is neither. */
function firstNamed(ts: Ts, sf: TS.SourceFile, is: (name: string) => boolean): TS.Node | undefined {
  const visit = (node: TS.Node): TS.Node | undefined =>
    (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && is(node.text)
      ? node
      : ts.forEachChild(node, visit);
  return visit(sf);
}
