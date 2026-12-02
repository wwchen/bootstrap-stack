import { readFileSync } from "node:fs";
import { z } from "zod";

export type EnvSource = Record<string, string | undefined>;

export interface EnvProblem {
  variable: string;
  problem: string;
}

/**
 * Thrown by `defineEnv` with every problem found, not just the first. The message names each bad
 * variable and says what is wrong with it; it never contains a variable's value, because values
 * can be secrets.
 */
export class ConfigError extends Error {
  readonly problems: EnvProblem[];

  constructor(problems: EnvProblem[]) {
    super(
      `Invalid environment configuration: ${problems
        .map(({ variable, problem }) => `${variable} ${problem}`)
        .join("; ")}`,
    );
    this.name = "ConfigError";
    this.problems = problems;
  }
}

export interface EnvSpec<S extends z.ZodRawShape> {
  schema: S;
  /** Required (non-blank, no default) when NODE_ENV is production. */
  productionRequired?: readonly (keyof S & string)[];
  /** Named all-or-none groups: either every member is set or none is. */
  groups?: Readonly<Record<string, readonly (keyof S & string)[]>>;
}

/** Stands in for a connection string during a build, which never opens a connection. */
const BUILD_PLACEHOLDER_DATABASE_URL = "postgres://unused:unused@127.0.0.1:1/unused";

const TRAILING_NEWLINES = /[\r\n]+$/;

const isBlank = (value: string | undefined): boolean => value === undefined || value.trim() === "";

/**
 * Resolves one variable: the plain name, else the contents of `<NAME>_FILE`. Blank counts as
 * absent, because `KEY=` in a `.env` file means "not set". Both set is a mistake.
 */
function resolve(name: string, source: EnvSource, problems: EnvProblem[]): string | undefined {
  const direct = isBlank(source[name]) ? undefined : source[name];
  const fileVariable = `${name}_FILE`;
  const file = source[fileVariable];
  if (isBlank(file)) return direct;
  if (direct !== undefined) {
    problems.push({ variable: name, problem: `and ${fileVariable} are both set; set one` });
    return undefined;
  }
  let contents: string;
  try {
    contents = readFileSync(file as string, "utf8");
  } catch {
    problems.push({ variable: fileVariable, problem: "names a file that cannot be read" });
    return undefined;
  }
  const value = contents.replace(TRAILING_NEWLINES, "");
  if (isBlank(value)) {
    problems.push({ variable: fileVariable, problem: "names an empty file" });
    return undefined;
  }
  return value;
}

/**
 * On Vercel an unset APP_URL is derived from the platform's own hostnames, so a new project boots
 * before anyone knows its domain. Deliberately not a schema default: the derived value is placed in
 * the source, so it satisfies the production requirement on Vercel and nowhere else. An explicit
 * APP_URL (or APP_URL_FILE) always wins.
 *
 * - Production: `VERCEL_PROJECT_PRODUCTION_URL`, the project's production domain (its shortest
 *   custom domain, else its `vercel.app` one). Never `VERCEL_URL`, which names one deployment, not
 *   the address people use.
 * - Preview: the branch alias first, the deployment URL only without one. Deployment Protection's
 *   Vercel sign-in is per hostname, so a magic link pointing at the other hostname makes the owner
 *   sign in to Vercel again first.
 */
function withVercelAppUrl(source: EnvSource): EnvSource {
  if (!isBlank(source.APP_URL) || !isBlank(source.APP_URL_FILE)) return source;
  const host =
    source.VERCEL_ENV === "production"
      ? (source.VERCEL_PROJECT_PRODUCTION_URL ?? "").trim()
      : source.VERCEL_ENV === "preview"
        ? (source.VERCEL_BRANCH_URL ?? "").trim() || (source.VERCEL_URL ?? "").trim()
        : "";
  return host === "" ? source : { ...source, APP_URL: `https://${host}` };
}

/**
 * Validates `source` (default `process.env`, the only place the package reads it) against `schema`.
 *
 * - Blank values are absent; `<NAME>_FILE` is read when `<NAME>` is unset (both set is an error).
 * - Production requirements are checked against the resolved value before defaults apply, so a
 *   development default can never satisfy one.
 * - During a Next build (`NEXT_PHASE=phase-production-build`) or with `SKIP_ENV_VALIDATION=1`, a
 *   build is not a boot: production requirements, groups and a missing `DATABASE_URL` are not
 *   enforced (a placeholder stands in), but defaults still apply. With `NODE_ENV=production`,
 *   `SKIP_ENV_VALIDATION` is ignored outside the build phase.
 * - When the schema has `APP_URL` and it is unset, it is derived on Vercel: from
 *   VERCEL_PROJECT_PRODUCTION_URL in production, from VERCEL_BRANCH_URL / VERCEL_URL on a preview,
 *   so apps that extend the stack schema get it for free.
 * - Throws one `ConfigError` listing every problem.
 */
export function defineEnv<S extends z.ZodRawShape>(
  spec: EnvSpec<S>,
  rawSource: EnvSource = process.env,
): z.infer<z.ZodObject<S>> {
  const source = "APP_URL" in spec.schema ? withVercelAppUrl(rawSource) : rawSource;
  const problems: EnvProblem[] = [];
  const resolved: EnvSource = {};
  for (const name of Object.keys(spec.schema)) {
    resolved[name] = resolve(name, source, problems);
  }

  // SKIP_ENV_VALIDATION is for builds and tooling. A production server that inherited it would
  // boot on development defaults (a public BETTER_AUTH_SECRET), so production honours it only in
  // the build phase.
  const building = source.NEXT_PHASE === "phase-production-build";
  const skipValidation =
    building || (source.SKIP_ENV_VALIDATION === "1" && source.NODE_ENV !== "production");
  if (skipValidation && "DATABASE_URL" in spec.schema) {
    resolved.DATABASE_URL ??= BUILD_PLACEHOLDER_DATABASE_URL;
  }

  const parsed = z.object(spec.schema).safeParse(resolved);
  // One problem per variable: a bad `_FILE` also leaves its plain name unset, and a missing
  // production secret may also fail the schema.
  const reported = new Set(problems.flatMap((p) => [p.variable, p.variable.replace(/_FILE$/, "")]));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const variable = String(issue.path[0] ?? "(root)");
      if (reported.has(variable)) continue;
      reported.add(variable);
      problems.push({ variable, problem: issue.message });
    }
  }

  if (!skipValidation) {
    for (const [group, members] of Object.entries(spec.groups ?? {})) {
      const present = members.filter((name) => resolved[name] !== undefined);
      if (present.length === 0 || present.length === members.length) continue;
      for (const name of members.filter((member) => resolved[member] === undefined)) {
        problems.push({
          variable: name,
          problem: `must be set together with ${present.join(", ")} (group ${group}: all or none)`,
        });
      }
    }

    if (resolved.NODE_ENV === "production") {
      for (const name of spec.productionRequired ?? []) {
        if (resolved[name] === undefined && !reported.has(name)) {
          problems.push({ variable: name, problem: "is required when NODE_ENV is production" });
        }
      }
    }
  }

  if (problems.length > 0 || !parsed.success) throw new ConfigError(problems);
  return parsed.data;
}
