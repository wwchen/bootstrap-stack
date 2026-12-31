import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { terminalAsk } from "../src/cli/ask.ts";

/** A terminal over two streams: what is typed, everything shown, and whether it is left in raw mode, in which it shows nothing typed. */
function terminal(tty: { input?: boolean; output?: boolean } = {}) {
  let raw = false;
  const input = Object.assign(new PassThrough(), {
    isTTY: tty.input ?? true,
    setRawMode: (mode: boolean) => {
      raw = mode;
    },
  });
  const output = Object.assign(new PassThrough(), { isTTY: tty.output ?? true });
  let shown = "";
  output.on("data", (chunk) => {
    shown += chunk;
  });
  return {
    ask: terminalAsk({
      input: input as unknown as NodeJS.ReadStream,
      output: output as unknown as NodeJS.WriteStream,
    }),
    type: (keys: string) => input.write(keys),
    shown: () => shown,
    raw: () => raw,
  };
}

describe("terminalAsk", () => {
  it("asks and answers with the line typed", async () => {
    const t = terminal();
    const answer = t.ask("Name? ");
    t.type("my-app\r");
    expect(await answer).toBe("my-app");
    expect(t.shown()).toContain("Name? ");
    // One line end, readline's own.
    expect(t.shown()).toMatch(/my-app\r\n$/);
  });

  it("shows the question and never a hidden answer", async () => {
    const t = terminal();
    const answer = t.ask("Key? ", { hidden: true });
    t.type("s3cret\r");
    expect(await answer).toBe("s3cret");
    expect(t.shown()).toContain("Key? ");
    expect(t.shown()).not.toContain("s3cret");
    // Readline writes one character at a time, so no single one may show either: only the question and the line's end.
    expect(t.shown()).toBe("Key? \n");
  });

  it("is undefined, and prints nothing, when either side is not a terminal", async () => {
    for (const side of [{ input: false }, { output: false }]) {
      const t = terminal(side);
      expect(await t.ask("Name? ")).toBeUndefined();
      expect(await t.ask("Key? ", { hidden: true })).toBeUndefined();
      expect(t.shown()).toBe("");
    }
  });

  it("stops on Ctrl-C and on the end of input, and shows typing again", async () => {
    for (const key of ["\u0003", "\u0004"]) {
      const t = terminal();
      const hidden = t.ask("Key? ", { hidden: true });
      expect(t.raw()).toBe(true);
      t.type(key);
      await expect(hidden).rejects.toThrow("Stopped: nothing more was done.");
      expect(t.raw()).toBe(false);
      // The message that follows starts on a line of its own.
      expect(t.shown()).toBe("Key? \n");
      const next = t.ask("Name? ");
      t.type("shown\r");
      expect(await next).toBe("shown");
      expect(t.shown()).toContain("shown");
    }
  });
});
