import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import type { CommandContext } from "../stack/contracts.ts";
import { CliError } from "./context.ts";

/**
 * A command's `ask` over a terminal's two streams. Each question opens a readline interface of its own, so a hidden answer is in no history that a later question could bring back. Ctrl-C, or the end of the input before a line, rejects with the one line the CLI prints.
 */
export function terminalAsk({
  input,
  output,
}: {
  input: NodeJS.ReadStream;
  output: NodeJS.WriteStream;
}): CommandContext["ask"] {
  return async (question, { hidden = false } = {}) => {
    if (!input.isTTY || !output.isTTY) return undefined;
    // Readline writes the question and what is typed to the output it is given: for a hidden answer that is one that drops both, and the question is written here, once readline has turned the terminal's own echo off.
    const rl = createInterface({ input, output: hidden ? nowhere() : output, terminal: true });
    if (hidden) output.write(question);
    return new Promise((resolve, reject) => {
      let answer: string | undefined;
      rl.on("SIGINT", () => rl.close());
      rl.on("close", () => {
        // Readline has ended the line only of an answer it showed, and whatever is printed next starts on a line of its own.
        if (hidden || answer === undefined) output.write("\n");
        if (answer === undefined) reject(new CliError("Stopped: nothing more was done."));
        else resolve(answer);
      });
      rl.question(question, (line) => {
        answer = line;
        rl.close();
      });
    });
  };
}

/** An output that keeps nothing. */
const nowhere = () => new Writable({ write: (_chunk, _encoding, done) => done() });
