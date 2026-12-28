import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import type { LaunchSeams } from "../../src/launch/index.ts";
import { type LaunchOptions, parseOptions } from "../../src/launch/options.ts";
import { createRun } from "../../src/launch/run.ts";
import { fakeContext } from "./context.ts";

/** A folder that holds an app's package.json, gone when the test ends. */
export function appFolder(name = "my-app"): string {
  const dir = mkdtempSync(join(tmpdir(), "launch-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name }));
  return dir;
}

/** Seams that reach nothing: a test that waits or fetches gives its own. */
const noSeams: LaunchSeams = {
  fetch: () => Promise.reject(new Error("a request no test expects")),
  wait: () => Promise.reject(new Error("a wait no test expects")),
};

/** A `LaunchRun` over a fake context, in an app's folder of its own, started with `args`. */
export async function fakeRun(
  opts: Parameters<typeof fakeContext>[0] & { args?: string[]; name?: string } = {},
) {
  const { args = [], name, ...context } = opts;
  const fake = fakeContext({ cwd: appFolder(name), ...context });
  const options: LaunchOptions = parseOptions(args);
  return { ...fake, run: await createRun(fake.ctx, options, noSeams) };
}
