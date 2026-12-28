import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished } from "vitest";
import type { LaunchSeams } from "../../src/launch/index.ts";
import { type LaunchOptions, parseOptions } from "../../src/launch/options.ts";
import { createRun } from "../../src/launch/run.ts";
import { fakeContext } from "./context.ts";
import { git, type ServiceOptions, services } from "./services.ts";

/** A folder that holds an app's package.json, gone when the test ends. */
export function appFolder(name = "my-app"): string {
  const dir = mkdtempSync(join(tmpdir(), "launch-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name }));
  return dir;
}

/** Writes files under `dir`, by their paths. */
export function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** An app as the template leaves it: a repository on `main` with nothing committed, and files Git ignores beside those it does not. */
export function newApp(): string {
  const dir = appFolder();
  git(dir, "init", "--quiet", "--initial-branch", "main");
  writeFiles(dir, {
    ".gitignore": "node_modules\n.vercel\n.env*\n!.env.example\n",
    ".env": "DATABASE_URL=postgres://localhost/my-app\n",
    ".env.example": "# BEGIN:@wwchen/stack-db\nDATABASE_URL=\n# END:@wwchen/stack-db\n",
    "node_modules/next/index.js": "",
    "src/app/page.tsx": "export default () => null;\n",
  });
  return dir;
}

/** The app with its files committed on `main`, and `origin` when it is given. */
export function committedApp(origin?: string): string {
  const dir = newApp();
  git(dir, "add", "--all");
  git(dir, "commit", "--quiet", "--message", "chore: start");
  if (origin) git(dir, "remote", "add", "origin", origin);
  return dir;
}

/** The app linked to the Vercel project `prj_1`, which `services()` gives its first. */
export function linkedApp(): string {
  const dir = committedApp();
  const link = { projectId: "prj_1", orgId: "team_1", projectName: "my-app" };
  writeFiles(dir, { ".vercel/project.json": JSON.stringify(link) });
  return dir;
}

/** A linked app and services with its project, where `launch` finds nothing of infra's to do. */
export function readyApp(opts: Omit<ServiceOptions, "cwd" | "projects"> = {}) {
  const cwd = linkedApp();
  return { cwd, on: services({ cwd, projects: [{ name: "my-app" }], ...opts }) };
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
