import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished } from "vitest";
import type { LaunchSeams } from "../../src/launch/index.ts";
import { type LaunchOptions, parseOptions } from "../../src/launch/options.ts";
import { createRun } from "../../src/launch/run.ts";
import { fakeContext } from "./context.ts";
import { git, type ServiceOptions, services, type VercelProject } from "./services.ts";

/** The address of the app's repository on GitHub. */
export const ORIGIN = "https://github.com/you/my-app.git";

/** What a Vercel project has when it is connected to that repository. */
export const CONNECTED: Partial<VercelProject> = {
  link: { type: "github", org: "you", repo: "my-app" },
};

/** An owner's Vercel teams, for a run that has to tell accounts apart. */
export const TWO_TEAMS = [
  { id: "team_1", slug: "mine", name: "Mine" },
  { id: "team_2", slug: "work", name: "Work" },
];

/** What a run changes at the end for an app that has no repository. */
export const REPOSITORY_MADE = [
  "github repository you/my-app",
  "github push main",
  "vercel connect you/my-app",
];

/** What a run says of the repository once it is in place. */
export const REPOSITORY_DONE = "github.com/you/my-app: a push to main now deploys";

/** What a run ends with when a line of it names the runbook. */
export const RUNBOOK_AT =
  "docs/runbook.md is at https://github.com/wwchen/bootstrap-stack/blob/main/docs/runbook.md";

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
    ".gitignore":
      "node_modules\n.vercel\n.env*\n!.env.example\n.neon\n.local-db\n.magic-links.log\n",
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

/** The app linked to the Vercel project `prj_1`, which `services()` gives its first. Its `origin` is ORIGIN, or `origin`, or none with null. */
export function linkedApp(origin: string | null = ORIGIN): string {
  const dir = committedApp(origin ?? undefined);
  const link = { projectId: "prj_1", orgId: "team_1", projectName: "my-app" };
  writeFiles(dir, { ".vercel/project.json": JSON.stringify(link) });
  return dir;
}

/** A linked app and services with its project, which deploys from the app's repository. Production has run, so `launch` finds nothing of infra's to do; not with `live: false`, where the deploy is left. */
export function readyApp({
  live = true,
  project,
  ...opts
}: Omit<ServiceOptions, "cwd" | "projects"> & {
  live?: boolean;
  /** What its Vercel project has besides its name. */
  project?: Partial<VercelProject>;
} = {}) {
  const cwd = linkedApp();
  const projects = [{ name: "my-app", ...CONNECTED, ...project, ...(live && { live }) }];
  return { cwd, on: services({ cwd, projects, ...opts }) };
}

/** Seams that reach nothing: a test that waits or fetches gives its own. */
const noSeams: LaunchSeams = {
  fetch: () => Promise.reject(new Error("a request no test expects")),
  wait: () => Promise.reject(new Error("a wait no test expects")),
};

/** Seams for a whole run: the site answers as an app with no health check of its own does. */
export const siteUp = (more: Partial<LaunchSeams> = {}): LaunchSeams => ({
  ...noSeams,
  fetch: async () => Response.json({ ok: true }),
  ...more,
});

/** What a run says last when the app answers and nothing is left to do. */
export const liveEnding = (project = "my-app") => [
  "Checked: the site answers; setup check: no errors, no warnings",
  `Live: https://${project}.vercel.app`,
];

/** What it says there when something is left, ahead of what that is. */
export const unfinishedEnding = () => {
  const [checked = "", live] = liveEnding();
  return [checked, `${live}, but not finished.`];
};

/** A `LaunchRun` over a fake context, in an app's folder of its own, started with `args`. */
export async function fakeRun(
  opts: Parameters<typeof fakeContext>[0] & {
    args?: string[];
    name?: string;
    seams?: Partial<LaunchSeams>;
  } = {},
) {
  const { args = [], name, seams, ...context } = opts;
  const fake = fakeContext({ cwd: appFolder(name), ...context });
  const options: LaunchOptions = parseOptions(args);
  return { ...fake, run: await createRun(fake.ctx, options, { ...noSeams, ...seams }) };
}
