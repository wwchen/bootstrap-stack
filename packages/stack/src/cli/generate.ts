import { CORE_PACKAGE, GENERATED, type StackPackage } from "../stack/contracts.ts";
import type { Output } from "./owned.ts";

const HEADER =
  "// Owned by @wwchen/stack: `stack sync` writes this file from the packages in package.json.\n";
/** Biome's line width, which the modules are formatted to. */
const WIDTH = 100;

type Named = { from: string; name: string };

/** The names each module exports, sorted by module, so Biome's import order finds nothing to change. */
function importLines(imports: readonly Named[], types: readonly Named[] = []): string[] {
  const group = (list: readonly Named[], keyword: "import" | "import type") => {
    const byModule = new Map<string, Set<string>>();
    for (const { from, name } of list)
      byModule.set(from, (byModule.get(from) ?? new Set()).add(name));
    return [...byModule].map(([from, names]) => ({
      from,
      line: `${keyword} { ${[...names].sort().join(", ")} } from "${from}";`,
    }));
  };
  return [...group(imports, "import"), ...group(types, "import type")]
    .sort((a, b) => importOrder(a.from, b.from))
    .map(({ line }) => line);
}

/** Biome's import order for bare specifiers: segment by segment, ASCII, case-insensitively, so `@wwchen/stack/env` comes before `@wwchen/stack-db/env`. */
const importOrder = (a: string, b: string): number => {
  const [x, y] = [a.toLowerCase().split("/"), b.toLowerCase().split("/")];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const [p, q] = [x[i] as string, y[i] as string];
    if (p !== q) return p < q ? -1 : 1;
  }
  return x.length - y.length;
};

/** `prefix` + `[a, b]` + `suffix`, on one line when it fits and otherwise one element a line. */
function list(prefix: string, items: readonly string[], suffix: string, indent = ""): string {
  const oneLine = `${indent}${prefix}[${items.join(", ")}]${suffix}`;
  if (oneLine.length <= WIDTH) return oneLine;
  return [
    `${indent}${prefix}[`,
    ...items.map((item) => `${indent}  ${item},`),
    `${indent}]${suffix}`,
  ].join("\n");
}

const packageRuntimes = (packages: readonly StackPackage[]) =>
  packages.flatMap((pkg) => (pkg.runtime ? [pkg.runtime] : []));

function envModule(packages: readonly StackPackage[]): string {
  const fragments = packageRuntimes(packages).flatMap((r) => (r.env ? [r.env] : []));
  const lines = [
    HEADER.trimEnd(),
    "",
    ...importLines(fragments),
    "",
    list(
      "export const fragments = ",
      fragments.map(({ name }) => name),
      " as const;",
    ),
  ];
  return `${lines.join("\n")}\n`;
}

function healthModule(packages: readonly StackPackage[]): string {
  const checks = packageRuntimes(packages).flatMap((r) => (r.health ? [r.health] : []));
  const types = [{ from: "@wwchen/stack", name: "HealthCheck" }];
  const lines = [HEADER.trimEnd(), "", ...importLines(checks, types), ""];
  if (checks.length === 0) {
    lines.push("export const healthChecks = (_env: object): HealthCheck[] => [];");
    return `${lines.join("\n")}\n`;
  }
  const parts = checks.map(({ name }) => `Parameters<typeof ${name}>[0]`);
  const oneLine = `type HealthEnv = ${parts.join(" & ")};`;
  lines.push(
    oneLine.length <= WIDTH
      ? oneLine
      : `type HealthEnv = ${parts.map((part, i) => (i === 0 ? part : `  ${part}`)).join(" &\n")};`,
    "",
    list(
      "export const healthChecks = (env: HealthEnv): HealthCheck[] => ",
      checks.map(({ name }) => `${name}(env)`),
      ";",
    ),
  );
  return `${lines.join("\n")}\n`;
}

function nextModule(packages: readonly StackPackage[]): string {
  const tracing = new Map<string, string[]>();
  for (const { tracing: byRoute } of packageRuntimes(packages)) {
    for (const [route, globs] of Object.entries(byRoute ?? {})) {
      const merged = tracing.get(route) ?? [];
      for (const glob of globs) if (!merged.includes(glob)) merged.push(glob);
      tracing.set(route, merged);
    }
  }
  const head = `${HEADER}\nexport const tracing: Record<string, string[]> =`;
  if (tracing.size === 0) return `${head} {};\n`;
  const entries = [...tracing].map(([route, globs]) =>
    list(
      `${JSON.stringify(route)}: `,
      globs.map((glob) => JSON.stringify(glob)),
      ",",
      "  ",
    ),
  );
  return `${head} {\n${entries.join("\n")}\n};\n`;
}

/**
 * The modules `stack sync` generates from the packages' `runtime` pieces, owned by the core and written in Biome's format: the env fragments, the health checks and the tracing, each in package order.
 */
export function generatedModules(packages: readonly StackPackage[]): Output[] {
  return [
    { path: GENERATED.env, text: envModule(packages) },
    { path: GENERATED.health, text: healthModule(packages) },
    { path: GENERATED.next, text: nextModule(packages) },
  ].map((module) => ({ ...module, owner: CORE_PACKAGE }));
}
