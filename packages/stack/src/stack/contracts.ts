// The core's integration contracts: the values a package hands the core, through the app's `stack.config.ts` or its runtime wiring, and the names they share. None names a package or a domain concept. This module imports types only, so `stack.config.ts` and every package's `/stack` entry load it cheaply.
import type { z } from "zod";

/** The file that composes the app's packages. */
export const STACK_CONFIG_FILE = "stack.config.ts";
/** The built-in package's name, which its blocks' markers carry. */
export const BUILTIN_PACKAGE = "stack";
/** The core's npm name, which owns its files in the files record and in headers. */
export const CORE_PACKAGE = "@wwchen/stack";
/** The file recording which package owns each file `stack sync` writes. */
export const FILES_RECORD = "stack.files.json";
/** The modules `stack sync` generates from the packages' runtime pieces, relative to the app's root. */
export const GENERATED = {
  env: "src/stack/env.ts",
  health: "src/stack/health.ts",
  next: "src/stack/next.ts",
} as const;

/** The files `stack sync-blocks` writes packages' marked blocks into. */
export const BLOCK_FILES = {
  agents: "AGENTS.md",
  claude: "CLAUDE.md",
  gitignore: ".gitignore",
  envExample: ".env.example",
} as const;
export type BlockFile = (typeof BLOCK_FILES)[keyof typeof BLOCK_FILES];
/** A package's marked block: the file it goes in, and its text. */
export type Block = { file: BlockFile; source: URL };

/**
 * A package's blocks for `files`, each read from `dir` (the package's `blocks/` directory) under its file's name without the leading dot (`gitignore`, `env.example`), because npm leaves a `.gitignore` out of a published package.
 */
export const packageBlocks = (dir: URL, files: readonly BlockFile[]): Block[] =>
  files.map((file) => ({ file, source: new URL(file.replace(/^\./, ""), dir) }));

/** How much a `stack doctor` finding matters: an error fails the command. */
export const SEVERITY = { error: "error", warning: "warning", info: "info" } as const;
export type Severity = (typeof SEVERITY)[keyof typeof SEVERITY];

/** What `NODE_ENV` holds: tooling sets it (next dev and build, Vitest, Vercel's runtime). */
export const NODE_ENVS = {
  development: "development",
  test: "test",
  production: "production",
} as const;
export type NodeEnv = (typeof NODE_ENVS)[keyof typeof NODE_ENVS];

/** Vercel's environments, which a variable targets and `VERCEL_ENV` names. */
export const VERCEL_TARGET = {
  production: "production",
  preview: "preview",
  development: "development",
} as const;
export type VercelTarget = (typeof VERCEL_TARGET)[keyof typeof VERCEL_TARGET];

export type Env = Record<string, string | undefined>;
export type ExecResult = { stdout: string; code: number };
export type ExecOptions = {
  /** The child's environment; defaults to the CLI's own. */
  env?: Env;
  /** Hand the child this terminal (a dev server, a build) instead of capturing its stdout. */
  inherit?: boolean;
  /**
   * Written to the child's stdin, then closed: how a secret reaches another CLI without appearing in its arguments. Pass a value already held in full, never a stream still arriving: a CLI that reads stdin at start-up takes whatever is there, which may be nothing yet.
   */
  input?: string;
};

/** What a command receives from the `stack` CLI host. */
export type CommandContext = {
  cwd: string;
  env: Env;
  exec(command: string, args: string[], options?: ExecOptions): Promise<ExecResult>;
  log(message: string): void;
  error(message: string): void;
  /** Imports a file of the app by its root-relative path. */
  importApp(path: string): Promise<Record<string, unknown>>;
  /** Every composed package, the built-in one first. */
  packages: readonly StackPackage[];
};
/** A `stack` command; it resolves to the exit code. */
export type Command = (ctx: CommandContext, args: string[]) => Promise<number>;

/** A step run before `next build`; a throw fails the build. */
export type BuildStep = { name: string; run(ctx: CommandContext): Promise<void> };

export type Finding = { severity: Severity; message: string };

/** One Vercel environment variable, metadata only: there is deliberately no `value`. */
export type EnvVarMeta = {
  id: string;
  key: string;
  type: string;
  target: string[];
  gitBranch?: string;
  configurationId?: string;
  comment?: string;
};

/** The linked Vercel project's metadata, never a secret value. */
export type DoctorFacts = {
  project: string;
  /** The project's framework preset; null is Vercel's "Other". */
  framework: string | null;
  /** `vercel.json`'s `framework`, which overrides the preset; undefined when it sets none. */
  vercelJsonFramework?: string | null;
  envs: EnvVarMeta[];
  /** The API had more pages of variables than were read. */
  truncated?: boolean;
};
export type DoctorCheck = (facts: DoctorFacts) => Promise<Finding[]>;

/** What a package's `/stack` entry gives the app's `stack.config.ts`. */
export type StackPackage = {
  /** A composed package's npm name (`@scope/name`; the built-in package is `stack`): its blocks' markers, and how the host tells an installed package from a composed one. */
  name: string;
  /** Each command's loader, called only when that command runs. */
  commands?: Record<string, () => Promise<Command>>;
  buildSteps?: BuildStep[];
  doctorChecks?: DoctorCheck[];
  /** The marked blocks `sync-blocks` writes. */
  blocks?: Block[];
  /** Checks `stack check` runs, which CI runs. */
  checks?: Check[];
  /** Whole files `stack sync` owns in the app. */
  files?: OwnedFile[];
  /** The pieces `stack sync` wires into the app's generated modules. */
  runtime?: {
    /** An `EnvFragment`, for `src/stack/env.ts`. */
    env?: Export;
    /** A `(env) => HealthCheck`, for `src/stack/health.ts`. */
    health?: Export;
    /** Files a route reads at run time, by route, for `src/stack/next.ts`. */
    tracing?: Record<string, string[]>;
  };
};

/** A step of `stack check`; a throw fails it. */
export type Check = { name: string; run(ctx: CommandContext): Promise<void> };
/** A whole file `stack sync` owns: its path relative to the app's root, and its text. */
export type OwnedFile = { path: string; source: URL };
/** An import specifier and an export name. */
export type Export = { from: string; name: string };

/** A package's `./stack` entry's default export: the package, from the app's settings for it (undefined when `stack.config.ts` gives none). It throws, naming the setting, when it needs settings and has none. */
export type StackFactory<S = never> = (settings: S | undefined) => StackPackage;

/** A package's settings in `stack.config.ts`, made by that package's helper (`authSettings({ … })`). */
export type PackageSettings<S = unknown> = { package: string; settings: S };

export type StackConfig = { packages: StackPackage[] };

/** A function has `call`, so a package's factory listed without its call (`infra` for `infra()`) is a type error in `defineStack`. */
type NotAFactory = { call?: never };

/** The app's composition, the default export of its `stack.config.ts`. Throws on two packages with one name; the `stack` CLI refuses an entry that is not a package. */
export function defineStack(config: { packages: (StackPackage & NotAFactory)[] }): StackConfig {
  const seen = new Set<string>();
  for (const entry of config.packages) {
    const name: unknown = (entry as Partial<StackPackage> | null)?.name;
    if (typeof name !== "string") continue;
    if (seen.has(name)) throw new Error(`${STACK_CONFIG_FILE}: two packages are named ${name}`);
    seen.add(name);
  }
  return config;
}

export type GateResult<P> = { ok: true; principal: P } | { ok: false; status: 401 | 404 };
/** Decides who a request is; `apiHandler` answers 401 and 404 with its own envelopes. */
export type Gate<P> = (headers: Headers) => Promise<GateResult<P>>;
/** A health probe; its fields join the health response. */
export type HealthCheck = { name: string; check(): Promise<Record<string, string>> };
/** A fragment's variable names: a name checked against them (`"DATABASE_URL" satisfies VariableOf<typeof dbEnv>`) fails the typecheck when the fragment drops it. */
export type VariableOf<F extends EnvFragment> = keyof F["schema"] & string;
/** A package's share of the app's env schema, which the app merges in `defineEnv({ fragments })`. */
export type EnvFragment<S extends z.ZodRawShape = z.ZodRawShape> = {
  /** The fragment's export name (`coreEnv`), by which `defineEnv` names it in a mistake. */
  name: string;
  schema: S;
  /** Required (non-blank, no default) when NODE_ENV is production. */
  productionRequired?: readonly (keyof S & string)[];
  /** Named all-or-none groups: either every member is set or none is. */
  groups?: Readonly<Record<string, readonly (keyof S & string)[]>>;
  /** Values an unset variable takes during a build or with validation skipped, where nothing connects to what it names. */
  buildPlaceholders?: Partial<Record<keyof S & string, string>>;
  /** Values `stackVitestConfig` puts in `test.env`. */
  testValues?: Partial<Record<keyof S & string, string>>;
};
