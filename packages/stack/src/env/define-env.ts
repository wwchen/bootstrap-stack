import { readFileSync } from "node:fs";
import { z } from "zod";
import { type EnvFragment, NODE_ENVS, VERCEL_TARGET } from "../stack/contracts.ts";

export type EnvSource = Record<string, string | undefined>;

export interface EnvProblem {
  variable: string;
  problem: string;
}

/**
 * Thrown by `defineEnv` with every problem found, not just the first. The message names each bad variable and says what is wrong with it; it never contains a variable's value, because values can be secrets.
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

/** What `defineEnv` validates: the fragments the app's packages give, plus the app's own variables. */
export interface EnvSpec<
  F extends readonly EnvFragment[] = readonly EnvFragment[],
  S extends z.ZodRawShape = z.ZodRawShape,
> {
  /** Each package's variables. A name may be defined once across the fragments and `schema`. */
  fragments?: F;
  /** The app's own variables. */
  schema?: S;
  /** The app's production requirements, on top of each fragment's. */
  productionRequired?: readonly string[];
  /** The app's all-or-none groups, on top of each fragment's. */
  groups?: Readonly<Record<string, readonly string[]>>;
}

type UnionToIntersection<U> = (U extends unknown ? (u: U) => void : never) extends (
  i: infer I,
) => void
  ? I
  : never;

/** A shape with no variables: the app's schema when it has none, and the fragments' when there are none. */
type NoShape = Record<never, never>;

/** Every fragment's schema, as one shape. */
export type MergedShape<F extends readonly EnvFragment[]> =
  UnionToIntersection<F[number]["schema"]> extends infer M extends z.ZodRawShape ? M : NoShape;

const TRAILING_NEWLINES = /[\r\n]+$/;

const isBlank = (value: string | undefined): boolean => value === undefined || value.trim() === "";

/**
 * Resolves one variable: the plain name, else the contents of `<NAME>_FILE`. Blank counts as absent, because `KEY=` in a `.env` file means "not set". Both set is a mistake.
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
 * On Vercel an unset APP_URL is derived from the platform's own hostnames, so a new project boots before anyone knows its domain. Deliberately not a schema default: the derived value is placed in the source, so it satisfies the production requirement on Vercel and nowhere else. An explicit APP_URL (or APP_URL_FILE) always wins.
 *
 * - Production: `VERCEL_PROJECT_PRODUCTION_URL`, the project's production domain (its shortest custom domain, else its `vercel.app` one). Never `VERCEL_URL`, which names one deployment, not the address people use.
 * - Preview: the branch alias first, the deployment URL only without one. Deployment Protection's Vercel sign-in is per hostname, so a magic link pointing at the other hostname makes the owner sign in to Vercel again first.
 */
function withVercelAppUrl(source: EnvSource): EnvSource {
  if (!isBlank(source.APP_URL) || !isBlank(source.APP_URL_FILE)) return source;
  const host =
    source.VERCEL_ENV === VERCEL_TARGET.production
      ? (source.VERCEL_PROJECT_PRODUCTION_URL ?? "").trim()
      : source.VERCEL_ENV === VERCEL_TARGET.preview
        ? (source.VERCEL_BRANCH_URL ?? "").trim() || (source.VERCEL_URL ?? "").trim()
        : "";
  return host === "" ? source : { ...source, APP_URL: `https://${host}` };
}

type Merged = {
  shape: Record<string, z.ZodRawShape[string]>;
  productionRequired: string[];
  groups: [group: string, members: readonly string[]][];
  placeholders: Record<string, string>;
};

/**
 * Merges the fragments and the app's own schema into one. A fragment is named by its `name` (`coreEnv`). A package's variable is the package's, its default included: the app sets its value in the environment and never defines it again. A variable defined twice, or a requirement or group member that nothing defines, is a mistake in the app's code, not its environment, so it throws a plain `Error` naming each one.
 */
function merge(spec: EnvSpec<readonly EnvFragment[], z.ZodRawShape>): Merged {
  const app: EnvFragment = {
    name: "the app's schema",
    schema: spec.schema ?? {},
    productionRequired: spec.productionRequired,
    groups: spec.groups,
  };
  const sources: { label: string; whose: string; fragment: EnvFragment }[] = [
    ...(spec.fragments ?? []).map((fragment, i) => {
      // A fragment from plain JavaScript may lack its name; its position names it then.
      const label = fragment.name || `fragment ${i + 1}`;
      return { label, whose: `${label}'s`, fragment };
    }),
    { label: "the app's schema", whose: "the app's", fragment: app },
  ];

  const mistakes: string[] = [];
  const definedBy = new Map<string, string>();
  const merged: Merged = { shape: {}, productionRequired: [], groups: [], placeholders: {} };
  for (const { label, fragment } of sources) {
    for (const [name, type] of Object.entries(fragment.schema)) {
      const first = definedBy.get(name);
      if (first === undefined) {
        definedBy.set(name, label);
        merged.shape[name] = type;
      } else {
        mistakes.push(
          fragment === app
            ? `${name} is defined by ${first}: remove it from the app's schema, and set its value in the environment`
            : `${name} is defined twice: by ${first} and ${label}`,
        );
      }
    }
    merged.productionRequired.push(...(fragment.productionRequired ?? []));
    merged.groups.push(...Object.entries(fragment.groups ?? {}));
    Object.assign(merged.placeholders, fragment.buildPlaceholders);
  }

  for (const { whose, fragment } of sources) {
    const named = [
      ...(fragment.productionRequired ?? []).map((name) => ({ name, by: "productionRequired" })),
      ...Object.entries(fragment.groups ?? {}).flatMap(([group, members]) =>
        members.map((name) => ({ name, by: `group ${group}` })),
      ),
    ];
    for (const { name, by } of named) {
      if (definedBy.has(name)) continue;
      mistakes.push(
        `${name} is named by ${whose} ${by}, but no fragment or the app's schema defines it`,
      );
    }
  }
  if (mistakes.length > 0) throw new Error(`defineEnv: ${mistakes.join("; ")}`);
  return merged;
}

/**
 * Validates `source` (default `process.env`, the only place the package reads it) against the fragments' schemas and the app's own `schema`, merged.
 *
 * - A variable defined by two fragments, or by a fragment and the app's schema, throws an `Error` naming both.
 * - Blank values are absent; `<NAME>_FILE` is read when `<NAME>` is unset (both set is an error).
 * - Production requirements are checked against the resolved value before defaults apply, so a development default can never satisfy one.
 * - During a Next build (`NEXT_PHASE=phase-production-build`) or with `SKIP_ENV_VALIDATION=1`, a build is not a boot: production requirements and groups are not enforced, and an unset variable with a fragment's build placeholder takes it, but defaults still apply. With `NODE_ENV=production`, `SKIP_ENV_VALIDATION` is ignored outside the build phase.
 * - When the merged schema has `APP_URL` and it is unset, it is derived on Vercel: from VERCEL_PROJECT_PRODUCTION_URL in production, from VERCEL_BRANCH_URL / VERCEL_URL on a preview.
 * - Throws one `ConfigError` listing every problem.
 */
export function defineEnv<
  const F extends readonly EnvFragment[] = [],
  S extends z.ZodRawShape = NoShape,
>(
  spec: EnvSpec<F, S>,
  rawSource: EnvSource = process.env,
): z.infer<z.ZodObject<MergedShape<F> & S>> {
  const { shape, productionRequired, groups, placeholders } = merge(spec);
  const source = "APP_URL" in shape ? withVercelAppUrl(rawSource) : rawSource;
  const problems: EnvProblem[] = [];
  const resolved: EnvSource = {};
  for (const name of Object.keys(shape)) {
    resolved[name] = resolve(name, source, problems);
  }

  // SKIP_ENV_VALIDATION is for builds and tooling. A production server that inherited it would boot on development defaults (a public development secret), so production honours it only in the build phase.
  const building = source.NEXT_PHASE === "phase-production-build";
  const skipValidation =
    building || (source.SKIP_ENV_VALIDATION === "1" && source.NODE_ENV !== NODE_ENVS.production);
  if (skipValidation) {
    for (const [name, placeholder] of Object.entries(placeholders)) resolved[name] ??= placeholder;
  }

  const parsed = z.object(shape).safeParse(resolved);
  // One problem per variable: a bad `_FILE` also leaves its plain name unset, and a missing production secret may also fail the schema.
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
    for (const [group, members] of groups) {
      const present = members.filter((name) => resolved[name] !== undefined);
      if (present.length === 0 || present.length === members.length) continue;
      for (const name of members.filter((member) => resolved[member] === undefined)) {
        problems.push({
          variable: name,
          problem: `must be set together with ${present.join(", ")} (group ${group}: all or none)`,
        });
      }
    }

    if (resolved.NODE_ENV === NODE_ENVS.production) {
      for (const name of productionRequired) {
        if (resolved[name] === undefined && !reported.has(name)) {
          problems.push({ variable: name, problem: "is required when NODE_ENV is production" });
        }
      }
    }
  }

  if (problems.length > 0 || !parsed.success) throw new ConfigError(problems);
  return parsed.data as z.infer<z.ZodObject<MergedShape<F> & S>>;
}
