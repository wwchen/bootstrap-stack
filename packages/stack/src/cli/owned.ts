import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BLOCK_FILES,
  BUILTIN_PACKAGE,
  CORE_PACKAGE,
  FILES_RECORD,
  type StackPackage,
} from "../stack/contracts.ts";
import { CliError } from "./context.ts";

/** A file `stack sync` writes whole: its path relative to the app's root, the package that owns it (an npm name) and its text. */
export type Output = { path: string; owner: string; text: string };

/** The name a package owns files under: the built-in package is the core. */
export const ownerOf = (pkg: StackPackage): string =>
  pkg.name === BUILTIN_PACKAGE ? CORE_PACKAGE : pkg.name;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Each package's `files`, read from their sources and made by their `render` where they have one, in package order. */
export function ownedOutputs(packages: readonly StackPackage[]): Output[] {
  return packages.flatMap((pkg) =>
    (pkg.files ?? []).map(({ path, source, render }) => {
      let text: string;
      try {
        text = readFileSync(fileURLToPath(source), "utf8");
      } catch (error) {
        throw new CliError(
          `${ownerOf(pkg)}: its file ${path} cannot be read from ${source.href} (${messageOf(error)}). Reinstall the package; nothing was changed.`,
        );
      }
      if (render === undefined) return { path, owner: ownerOf(pkg), text };
      try {
        return { path, owner: ownerOf(pkg), text: render(text) };
      } catch (error) {
        throw new CliError(
          `${ownerOf(pkg)}: its file ${path} cannot be written from its source (${messageOf(error)}). Reinstall the package; nothing was changed.`,
        );
      }
    }),
  );
}

/** Whether `path` stays under the app's root: relative, `/`-separated, with no empty, `.` or `..` segment. */
const isSafePath = (path: string) =>
  path !== "" &&
  !path.includes("\\") &&
  !/^[A-Za-z]:/.test(path) &&
  path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");

/** What is at `file`, without following a link: nothing, a regular file, or anything else. */
function kindOf(file: string): "absent" | "file" | "other" {
  try {
    return lstatSync(file).isFile() ? "file" : "other";
  } catch {
    return "absent";
  }
}

/** What a sync of the owned files does, planned before anything is written. */
export type FilePlan = {
  /** The files to write, whole. */
  writes: Output[];
  /** The recorded files to delete, with their recorded owners. */
  deletes: { path: string; owner: string }[];
  /** The record's text after the sync; null when no file is owned and the record goes. */
  record: string | null;
  /** Whether the record on disk differs from `record`. */
  recordChanged: boolean;
};

/** The paths the plan changes, each named once, in the order they are applied. */
export const changedPaths = (plan: FilePlan): string[] => [
  ...plan.writes.map((w) => w.path),
  ...plan.deletes.map((d) => d.path),
  ...(plan.recordChanged ? [FILES_RECORD] : []),
];

/** The record on disk: path to owner; empty when there is none. */
function readRecord(cwd: string, problems: string[]): Record<string, string> {
  const path = join(cwd, FILES_RECORD);
  if (!existsSync(path)) return {};
  const fix = "Restore it from version control, or delete it and every file it names.";
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { files?: unknown } | null;
    const files = parsed?.files;
    const entries =
      typeof files === "object" && files !== null && !Array.isArray(files)
        ? Object.entries(files)
        : undefined;
    if (!entries || entries.some(([, owner]) => typeof owner !== "string")) {
      problems.push(`${FILES_RECORD} has no "files" object of paths to package names. ${fix}`);
      return {};
    }
    return Object.fromEntries(entries) as Record<string, string>;
  } catch (error) {
    problems.push(`${FILES_RECORD} cannot be read (${messageOf(error)}). ${fix}`);
    return {};
  }
}

/**
 * Plans the owned files against the app's disk and its record: writes a path only when it is absent or recorded, deletes every recorded path no output claims, and refuses, with nothing planned, an unsafe path, a path two packages own and an existing file the record does not name. Every refusal is reported together.
 */
export function planFiles(cwd: string, outputs: readonly Output[]): FilePlan {
  const problems: string[] = [];
  const recorded = readRecord(cwd, problems);

  const claimed = new Map<string, string>();
  for (const { path, owner } of outputs) {
    const first = claimed.get(path);
    if (first !== undefined) {
      problems.push(`${path} is owned by both ${first} and ${owner}: a path has one owner.`);
    } else if (path === FILES_RECORD) {
      problems.push(
        `${owner}: ${FILES_RECORD} is the stack's own record, so no package can own it.`,
      );
    } else if ((Object.values(BLOCK_FILES) as string[]).includes(path)) {
      problems.push(
        `${owner}: ${path} holds the stack's marked blocks, so no package can own it whole.`,
      );
    } else if (!isSafePath(path)) {
      problems.push(
        `${owner}: its file ${path} is not a path the stack can own: give a path under the app's root, with / separators and no "." or ".." segment.`,
      );
    } else {
      claimed.set(path, owner);
    }
  }

  const writes: Output[] = [];
  for (const output of outputs) {
    if (claimed.get(output.path) !== output.owner) continue;
    const file = join(cwd, output.path);
    const kind = kindOf(file);
    if (kind === "absent") {
      writes.push(output);
    } else if (kind === "other") {
      problems.push(
        `${output.path} is a link, a directory or another file that is not a regular file, and the stack writes only regular files: move it out of the way, then run \`stack sync\`.`,
      );
    } else if (!(output.path in recorded)) {
      problems.push(
        `${output.path} exists and the stack does not own it: move your code out of it or delete it, then run \`stack sync\`.`,
      );
    } else if (readFileSync(file, "utf8") !== output.text) {
      writes.push(output);
    }
  }

  const deletes: FilePlan["deletes"] = [];
  for (const [path, owner] of Object.entries(recorded)) {
    if (claimed.has(path)) continue;
    if (path === FILES_RECORD || !isSafePath(path)) {
      problems.push(
        `${FILES_RECORD} records ${path}, which is not a path the stack can own. Remove that entry.`,
      );
    } else if (kindOf(join(cwd, path)) === "other") {
      problems.push(
        `${path} is recorded as owned by ${owner} but is a link, a directory or another file that is not a regular file: move it out of the way, then run \`stack sync\`.`,
      );
    } else {
      deletes.push({ path, owner });
    }
  }
  if (problems.length > 0) throw new CliError([...problems, "Nothing was run."].join("\n"));

  const now = Object.fromEntries([...claimed].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const record = claimed.size > 0 ? `${JSON.stringify({ files: now }, null, 2)}\n` : null;
  const file = join(cwd, FILES_RECORD);
  const onDisk = existsSync(file) ? readFileSync(file, "utf8") : null;
  return { writes, deletes, record, recordChanged: record !== onDisk };
}

/** Applies a plan: writes the files, deletes the recorded ones, then writes or removes the record. */
export function applyFiles(cwd: string, plan: FilePlan): void {
  for (const { path, text } of plan.writes) {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  for (const { path } of plan.deletes) rmSync(join(cwd, path), { force: true });
  if (plan.record === null) rmSync(join(cwd, FILES_RECORD), { force: true });
  else if (plan.recordChanged) writeFileSync(join(cwd, FILES_RECORD), plan.record);
}
