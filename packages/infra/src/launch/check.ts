// What lets `launch` say "Live": production answers as the app, no health check says otherwise, and `stack doctor` finds no error. The token of the health route goes to production's origin alone, and no message of a failed request is shown, because one can hold the token.
import { SEVERITY, VERCEL_TARGET } from "@wwchen/stack";
import { audit, plural } from "../doctor.ts";
import { messageOf, type Run } from "./run.ts";

const TRIES = 24;
const TRY_EVERY_MS = 5_000;
const LONGEST_REQUEST_MS = 10_000;
const MOST_REDIRECTS = 3;

/** The values of a health check that is not well. */
const NOT_WELL: unknown[] = ["down", "pending", "unknown"];

/** What the health route answered, or why it is not the app that did. */
type Site = { body: Record<string, unknown> } | { problem: string };

/** The token's header; none without a token, or with one that no header can hold. */
function headersWith(token: string | undefined): Headers {
  try {
    return new Headers(token ? { authorization: `Bearer ${token}` } : undefined);
  } catch {
    return new Headers();
  }
}

/** Where a redirect leads when that is on the origin that was asked; undefined for any other answer. */
function redirectWithin(response: Response, url: string): string | undefined {
  const location = response.headers.get("location");
  if (response.status < 300 || response.status > 399 || !location) return undefined;
  const target = URL.parse(location, url);
  return target?.origin === new URL(url).origin ? target.href : undefined;
}

/** Asks once. Next answers `/api/health` with a redirect to `/api/health/` in an app that sets `trailingSlash`. */
async function request(run: Run, url: string, headers: Headers) {
  let at = url;
  for (let followed = 0; ; followed += 1) {
    const signal = AbortSignal.timeout(LONGEST_REQUEST_MS);
    const response = await run.fetch(at, { headers, redirect: "manual", signal });
    const next = redirectWithin(response, at);
    if (!next || followed === MOST_REDIRECTS) {
      return { status: response.status, text: await response.text() };
    }
    at = next;
  }
}

/** The health route's answer; undefined for a text that is not one. */
function healthOf(text: string): Record<string, unknown> | undefined {
  try {
    const body = JSON.parse(text);
    return body?.ok === true ? body : undefined;
  } catch {
    return undefined;
  }
}

/** Whether an answer can come from before the deployment is served: Vercel says 404 at an address it has not yet pointed at it. */
const isEarly = (status: number) => status === 404 || status >= 500;

/** Asks until something answers, which the first requests after a deploy may not. */
async function askSite(run: Run, url: string, headers: Headers): Promise<Site> {
  for (let tries = 1; ; tries += 1) {
    const answer = await request(run, url, headers).catch(() => undefined);
    if (answer && !isEarly(answer.status)) {
      const body = healthOf(answer.text);
      if (body) return { body };
      return {
        problem: `${url} answered ${answer.status}, not the app: if Vercel asks for a sign-in there, turn Deployment Protection off for production.`,
      };
    }
    if (tries === TRIES) {
      const said = answer ? `answered ${answer.status}` : "did not answer";
      return { problem: `After ${TRIES} tries, ${url} ${said}.` };
    }
    await run.wait(TRY_EVERY_MS);
  }
}

/** What the packages with a health check call it: `databaseCheck` is the database's. */
const checkNames = (run: Run) =>
  run.packages.flatMap(({ runtime }) => runtime?.health?.name.replace(/Check$/, "") ?? []);

/** What the answer says is not well, and what says that no check was made. The answer does not say whose a field is, so a check goes by its name only when it is the one there is. */
function readHealth(run: Run, { ok: _ok, ...fields }: Record<string, unknown>) {
  const names = checkNames(run);
  const only = names.length === 1 ? names[0] : undefined;
  const problems = Object.entries(fields)
    .filter(([, value]) => NOT_WELL.includes(value))
    .map(([field, value]) => `${only ?? "health"} check: ${field} is ${value}`);
  // The route makes no check for a request without the deployment's own token.
  const made = names.length === 0 || Object.keys(fields).length > 0;
  if (made) return { problems };
  return {
    problems,
    unmade: only ? `the ${only} was not checked` : "the health checks were not made",
  };
}

const counted = (n: number, word: string) => (n === 0 ? `no ${word}s` : plural(n, word));

/** What `stack doctor` finds. */
async function checkSetup(run: Run): Promise<{ said: string; problems: string[]; ok: boolean }> {
  let audited: Awaited<ReturnType<typeof audit>>;
  try {
    audited = await audit(run);
  } catch (error) {
    return { said: `setup check: ${messageOf(error)}`, problems: [], ok: false };
  }
  const { findings, failed } = audited;
  const errors = findings.filter(({ severity }) => severity === SEVERITY.error);
  const warnings = findings.filter(({ severity }) => severity === SEVERITY.warning);
  const counts = [counted(errors.length, "error"), counted(warnings.length, "warning")];
  if (failed.length > 0) counts.push(`${plural(failed.length, "check")} failed`);
  const problems = [...errors.map(({ message }) => message), ...failed];
  return {
    said: `setup check: ${counts.join(", ")}`,
    problems: problems.map((problem) => `setup check: ${problem}`),
    ok: problems.length === 0,
  };
}

/** Whether the app may be called live, and what was found. */
export async function check(run: Run): Promise<{ ok: boolean; lines: string[] }> {
  const address = await run.address();
  if (!address) throw new Error("the Vercel project has no address that serves production.");
  const token = await run.read("HEALTH_TOKEN", VERCEL_TARGET.production);
  const url = `${address}${run.app.basePath}/api/health`;
  const site = await askSite(run, url, headersWith(token));
  const setup = await checkSetup(run);
  if ("problem" in site) {
    return { ok: false, lines: [site.problem, setup.said, ...setup.problems] };
  }
  const { problems, unmade } = readHealth(run, site.body);
  const said = ["the site answers", unmade, setup.said].filter((part) => part !== undefined);
  return {
    ok: setup.ok && problems.length === 0,
    lines: [`Checked: ${said.join("; ")}`, ...problems, ...setup.problems],
  };
}
