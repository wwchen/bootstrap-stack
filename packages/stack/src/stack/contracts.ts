// The core's integration contracts: the values a package hands the core, through its `./stack` entry or its runtime wiring, and the names they share. None names a package or a domain concept. Its one import is a type, so `stack.config.ts` and every package's `/stack` entry load it cheaply; a starter-file check loads `node:fs` only when it runs.
import type { z } from "zod";

/** The file that gives the app's packages their settings. */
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
  settings: "src/stack/settings.ts",
} as const;

/** The files a package gives marked blocks for, which `stack sync` writes them into. */
export const BLOCK_FILES = {
  agents: "AGENTS.md",
  claude: "CLAUDE.md",
  gitignore: ".gitignore",
  envExample: ".env.example",
} as const;
export type BlockFile = (typeof BLOCK_FILES)[keyof typeof BLOCK_FILES];
/** The file that names what a deploy to Vercel leaves out: Vercel's CLI, which uploads the app's folder, never reads `.gitignore`. `stack sync` writes each package's `.gitignore` block into it as it is, so a package gives no block for it, and an app may link one file to the other. A directory's pattern in a `.gitignore` block has no trailing slash: the CLI asks about a directory by its bare name, which a pattern with the slash does not match, and then lists the directory, though none of its files, in the upload. */
export const VERCEL_IGNORE = ".vercelignore";
/** Every file that holds packages' marked blocks, in the order `stack sync` reports them. */
export const MARKED_FILES = [...Object.values(BLOCK_FILES), VERCEL_IGNORE] as const;
export type MarkedFile = (typeof MARKED_FILES)[number];
/** A package's marked block: the file it goes in, and the URL of the file its text is read from. */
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
/** `stderr` is there for a `quiet` call: what the child wrote there and nobody saw. */
export type ExecResult = { stdout: string; code: number; stderr?: string };
export type ExecOptions = {
  /** The child's environment; defaults to the CLI's own. */
  env?: Env;
  /** Hand the child this terminal (a dev server, a build) instead of capturing its stdout. */
  inherit?: boolean;
  /**
   * Written to the child's stdin, then closed: how a secret reaches another CLI without appearing in its arguments. Pass a value already held in full, never a stream still arriving: a CLI that reads stdin at start-up takes whatever is there, which may be nothing yet.
   */
  input?: string;
  /** Show none of the child's stderr, and hand it back in the result: for a lookup whose failure is an answer, or a tool that writes much when all is well. With `inherit` nothing is captured. */
  quiet?: boolean;
};

/** What a command receives from the `stack` CLI host. */
export type CommandContext = {
  cwd: string;
  env: Env;
  exec(command: string, args: string[], options?: ExecOptions): Promise<ExecResult>;
  log(message: string): void;
  error(message: string): void;
  /** Asks at the terminal and resolves to the line typed; undefined, with nothing printed, when there is no terminal. `hidden` shows nothing of what is typed. */
  ask(question: string, options?: { hidden?: boolean }): Promise<string | undefined>;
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

/** What a package's `./stack` entry gives the `stack` CLI. */
export type StackPackage = {
  /** The package's npm name (`@scope/name`; the built-in package is `stack`), which its factory returns as its package.json names it: its blocks' markers, the owner `stack.files.json` records for its files, its settings' key in `stack.config.ts`, and how `stack` names it in the usage and in a failure. */
  name: string;
  /** Each command's loader, called only when that command runs. */
  commands?: Record<string, () => Promise<Command>>;
  buildSteps?: BuildStep[];
  doctorChecks?: DoctorCheck[];
  /** The marked blocks `sync` writes. */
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
    /** The package's resolved settings, for `src/stack/settings.ts`. */
    settings?: SettingsExport;
  };
  /** The package's part in `stack launch`, called once a run, before any tool runs. */
  launch?: (run: LaunchRun) => Promise<LaunchPart>;
};

/** What a package brings to `stack launch`: the tools it needs, the variables it sets on Vercel and the steps it does. */
export type LaunchPart = {
  tools?: LaunchTool[];
  variables?: LaunchVariable[];
  /** Done in the order the packages are composed in, each after the ones it needs, so a step can rely on what a package it depends on has done. Of those before the settings, the ones with `asks` come first. */
  steps?: LaunchStep[];
};

export type LaunchTool = {
  /** The service, as its owner knows it: "Neon". */
  service: string;
  command: string;
  /** The line that installs it. */
  install: string;
  minimum: string;
  /** The arguments that sign in. */
  signIn: string[];
  /** The account it is signed in to, "" when the tool cannot say whose; undefined when it is not signed in. */
  account(exec: CommandContext["exec"]): Promise<string | undefined>;
};

export type LaunchVariable = {
  name: string;
  environments: readonly VercelTarget[];
  /** Stored so the project's members can read it in the dashboard; any other value is a secret Vercel never shows again. */
  readable?: true;
  /** "made" is 32 random bytes, base64, one for each environment. A function is called only for an environment that lacks the variable, and answers undefined when it has no value. */
  value: "made" | ((environment: VercelTarget) => Promise<string | undefined>);
  /** With no value it is not missing. */
  optional?: true;
};

export type LaunchOwner = { is: "owner"; what: string; where?: string; pause?: true };
export type LaunchState =
  | { is: "done"; detail?: string }
  /** `line` is what the list says; `byHand` is what an app that is already live is told. `live`: still done once production has run. */
  | { is: "todo"; line: string; byHand: string; live?: true }
  /** Only the owner can. With `pause` the run waits for Enter, looks again, and can go on without it. */
  | LaunchOwner;

export type LaunchStep = {
  name: string;
  when: "before-settings" | "after-deploy";
  /** Needs the owner at the keyboard: runs ahead of the steps that do not. */
  asks?: true;
  /** Called more than once a run: what it asks goes through `answer`, which keeps the answer, or it keeps the answer itself. */
  look(): Promise<LaunchState>;
  /** A throw stops the run. What only the owner can do is returned. */
  do(): Promise<LaunchOwner | undefined>;
};

export type LaunchQuestion = {
  question: string;
  /** Offered in brackets; Enter takes it. */
  suggested?: string;
  /** One with a blank value is picked at the terminal alone: no option can name it. */
  choices?: readonly { value: string; label: string }[];
  /** A blank answer is an answer, "". */
  optional?: true;
  /** Why an answer will not do. */
  problem?(answer: string): string | undefined;
} & (
  | {
      /** Answers it up front: `mail-from` is `--mail-from`. The options `launch` takes are the ones the package it is in lists: a question that names any other is answered at the terminal alone. */
      option: string;
      secret?: undefined;
    }
  | {
      /** Not shown when typed; the variable of this name in launch's own environment answers it. */
      secret: string;
      option?: undefined;
    }
);

/** What a package's part in `stack launch` works with. `env` is without the variables that point at another app, and `exec` takes them out of a call's own `env` too. */
export type LaunchRun = CommandContext & {
  /** package.json's name without its scope (`my-app`), the same in words (`My App`), and Next's `basePath` or "". */
  app: { name: string; title: string; basePath: string };
  /** Production has run. */
  readonly live: boolean;
  /** Production's origin, `https://my-app.vercel.app`; undefined until there is a Vercel project. */
  address(): Promise<string | undefined>;
  /** Whether Vercel has the variable for the whole environment, from metadata. */
  has(name: string, environment: VercelTarget): boolean;
  /** A value Vercel can show; undefined when it is unset or a secret. */
  read(name: string, environment: VercelTarget): Promise<string | undefined>;
  /** A variable of launch's own environment. The list names each one taken. `env` is without the variables the parts set, so a child has one only when the call's own `env` does. */
  given(name: string): string | undefined;
  /** Says that what `given` gave is not used, so that the list does not name it. */
  unused(name: string): void;
  /** What an option says up front, `region` for `--region`; undefined when it was not given. For a choice that is not asked about. */
  option(name: string): string | undefined;
  /** Asks once a run; a second call has the same answer. */
  answer(question: LaunchQuestion): Promise<string>;
  /** A line for the ending that is not something left to do. */
  note(text: string): void;
};

/** A step of `stack check`; a throw fails it. */
export type Check = { name: string; run(ctx: CommandContext): Promise<void> };
/** A whole file `stack sync` owns: its path relative to the app's root and the URL of the file it is written from. Its text is the same in every app: one that follows a setting imports it from `src/stack/settings.ts`. */
export type OwnedFile = { path: string; source: URL };
/** An import specifier and an export name. */
export type Export = { from: string; name: string };
/** What a package's settings resolve to, defaults included, for the code that serves requests: the export's name in `src/stack/settings.ts` (`authConfig`), its type and its value. The value is plain data, which `stack sync` can write as JSON, and holds no secret: the module is committed, and a page may import it. */
export type SettingsExport = { name: string; type: Export; value: object };

/**
 * `stack check`'s checks that the app has each of `paths`: files of the app's own that a package's owned files or commands read, which `pkg`'s README shows under `section`. One check per file, named by its path, so each missing file fails on a line of its own with where to find it.
 */
export function starterFileChecks(pkg: string, section: string, paths: readonly string[]): Check[] {
  return paths.map((path) => ({
    name: path,
    async run(ctx) {
      const { existsSync } = await import("node:fs");
      if (!existsSync(`${ctx.cwd}/${path}`)) {
        throw new Error(`missing: write it as ${pkg}'s README shows it, under "${section}".`);
      }
    },
  }));
}

/** A package's `./stack` entry's default export: the package, from the app's settings for it (undefined when `stack.config.ts` gives none). It throws, naming the setting, when it needs settings and has none. */
export type StackFactory<S = never> = (settings: S | undefined) => StackPackage;

/** A package's settings in `stack.config.ts`, made by that package's helper (`authSettings({ … })`). */
export type PackageSettings<S = unknown> = { package: string; settings: S };

/** The app's `stack.config.ts`: the settings it gives the packages its package.json lists. */
export type StackConfig = { settings: PackageSettings[] };

/** The default export of the app's `stack.config.ts`. Throws on two settings for one package; the `stack` CLI refuses settings for a package package.json does not list. */
export function defineStack(config: { settings: PackageSettings[] }): StackConfig {
  const seen = new Set<string>();
  for (const entry of config.settings ?? []) {
    const name: unknown = (entry as Partial<PackageSettings> | null)?.package;
    if (typeof name !== "string") continue;
    if (seen.has(name)) throw new Error(`${STACK_CONFIG_FILE}: two settings for ${name}`);
    seen.add(name);
  }
  return config;
}

export type GateResult<P> = { ok: true; principal: P } | { ok: false; status: 401 | 403 | 404 };
/** Decides who a request is, given its headers and method; `apiHandler` answers 401, 403 and 404 with its own envelopes. A gate that needs only the headers may declare only them. */
export type Gate<P> = (headers: Headers, request: { method: string }) => Promise<GateResult<P>>;
/** A health probe; its fields join the health response. */
export type HealthCheck = { name: string; check(): Promise<Record<string, string>> };
/** A fragment's variable names: a name checked against them (`"SOME_NAME" satisfies VariableOf<typeof someEnv>`) fails the typecheck when the fragment drops it. */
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
