import ts from "typescript";
import { describe, expect, it } from "vitest";
import { keepHeaderAgainstImports } from "../src/app.ts";
import { exec, sayTodos } from "../src/index.ts";
import { relocate } from "../src/relocate.ts";
import { lineOf, parse } from "../src/syntax.ts";

// A file before and after the app's Biome formats it: the import's names sorted, JSX broken over lines with a `{" "}` added, parentheses added around it, and a union broken with a leading `|`.
const before = `import { b, a } from "./x.ts";
export const A = ({ name }: { name: string }) => <p>Hello there, a long sentence that wraps well beyond the width of eighty columns <b>{a}</b> and {b} <i>x</i> {name}</p>;
type T = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" | "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
export const go = (x: T) => call(x);
`;
const after = `import { a, b } from "./x.ts";
export const A = ({ name }: { name: string }) => (
  <p>
    Hello there, a long sentence that wraps well beyond the width of eighty columns <b>{a}</b> and{" "}
    {b} <i>x</i> {name}
  </p>
);
type T =
  | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  | "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
export const go = (x: T) => call(x);
`;
const PATH = "src/a.tsx";

/** The line in `after` of the position of `needle`'s `nth` occurrence in `before`. */
function lineAfter(needle: string, nth = 0, to = after): number | undefined {
  let pos = -1;
  for (let i = 0; i <= nth; i++) pos = before.indexOf(needle, pos + 1);
  const at = relocate(ts, parse(ts, PATH, before), parse(ts, PATH, to), pos);
  return at === undefined ? undefined : lineOf(to, at);
}

describe("finding a position again once Biome has formatted the file", () => {
  it("follows sorted names, JSX broken over lines, added parentheses and a leading |", () => {
    expect(lineAfter("a }")).toBe(1);
    expect(lineAfter("{name}</p>")).toBe(5);
    expect(lineAfter("<i>")).toBe(5);
    expect(lineAfter('"bbbb')).toBe(10);
    expect(lineAfter("call(")).toBe(11);
  });

  it("keeps a position in a comment with the statement under it, when an import moves above them", () => {
    const commented = `import { z } from "zod";
import { fragments } from "../stack/env.ts";

// The app's env.
/**
 * Reword this comment.
 */
export const env = defineEnv({ fragments, schema: { A: z.string() } });
`;
    const sorted = commented.replace(
      'import { z } from "zod";\nimport { fragments } from "../stack/env.ts";',
      'import { fragments } from "../stack/env.ts";\nimport { z } from "zod";',
    );
    const at = (needle: string, to: string) => {
      const pos = relocate(
        ts,
        parse(ts, PATH, commented),
        parse(ts, PATH, to),
        commented.indexOf(needle),
      );
      return pos === undefined ? undefined : lineOf(to, pos);
    };
    expect(at("/**", sorted)).toBe(5);
    expect(at("Reword", sorted)).toBe(6);
    expect(at("// The app's env.", sorted)).toBe(4);
    // A comment that is no longer at the same place among the statement's is found by its text, where it occurs once.
    const added = sorted.replace("// The app's env.\n", "// The app's env.\n// Added.\n");
    expect(at("Reword", added)).toBe(7);
  });

  it("finds nothing where the tokens are gone", () => {
    expect(lineAfter("call(", 0, after.replace("call(x)", "other(x)"))).toBeUndefined();
  });

  it("says a line it could not find is counted before formatting", () => {
    const pos = before.indexOf("call(");
    const file = {
      text: before,
      suite: false,
      release: true,
      todos: [{ pos, say: (line: number) => `${PATH}:${line}: check it` }],
    };
    expect(sayTodos(ts, PATH, file, after, true)).toEqual([`${PATH}:11: check it`]);
    expect(sayTodos(ts, PATH, file, after.replace("call(x)", "other(x)"), true)).toEqual([
      `${PATH}:4: check it (line 4 is counted before Biome formatted the file; it may have moved)`,
    ]);
  });

  it("says a whileChanging line only on a run that changes the app", () => {
    const file = {
      text: before,
      suite: false,
      release: false,
      todos: [{ pos: 0, whileChanging: true, say: (line: number) => `${PATH}:${line}: check it` }],
    };
    expect(sayTodos(ts, PATH, file, before, true)).toEqual([`${PATH}:1: check it`]);
    expect(sayTodos(ts, PATH, file, before, false)).toEqual([]);
  });
});

describe("running a program with input", () => {
  it("hands it the input and keeps what it said", async () => {
    const node = process.execPath;
    const result = await exec(
      node,
      ["-e", "process.stdin.pipe(process.stdout); process.stderr.write('said')"],
      { input: "text" },
    );
    expect(result).toEqual({ stdout: "text", stderr: "said", code: 0 });
  });

  it("fails, with the reason, when the program exits without reading its input", async () => {
    const result = await exec(process.execPath, ["-e", "process.exit(0)"], {
      input: "x".repeat(8 * 1024 * 1024),
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/did not read its input: .*(EPIPE|ECONNRESET)/);
  });
});

describe("a file's opening comments, once Biome has sorted its imports", () => {
  const sorted =
    'import { a } from "@wwchen/stack-auth";\nimport { b } from "@wwchen/stack-connections";\n';
  const moved =
    'import { b } from "@wwchen/stack-connections";\nimport { a } from "@wwchen/stack-auth";\n';

  it("stay directly above the first import when Biome puts a blank line under them", () => {
    for (const header of [
      "// The app's schema.\n",
      "// One.\n// Two.\n",
      "/**\n * A block.\n */\n",
    ]) {
      expect(keepHeaderAgainstImports(header + moved, `${header}\n${sorted}`)).toBe(
        header + sorted,
      );
    }
  });

  it("keep a blank line that was there before", () => {
    const header = "// The app's schema.\n\n";
    expect(keepHeaderAgainstImports(header + moved, header + sorted)).toBe(header + sorted);
  });

  it("leave a file that opens with no comment, or with no import under it, as Biome wrote it", () => {
    expect(keepHeaderAgainstImports(moved, sorted)).toBe(sorted);
    const code = "// A note.\nexport const x = 1;\n";
    expect(keepHeaderAgainstImports(code, `// A note.\n\nexport const x = 1;\n`)).toBe(
      "// A note.\n\nexport const x = 1;\n",
    );
  });
});
