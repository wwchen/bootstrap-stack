import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** `inherit`: the child shares this process's terminal. `input`: written to the child's stdin, its stderr kept in the result. */
export type ExecOptions = { inherit?: boolean; input?: string };
/** `stderr` is there when the child was given `input`. */
export type ExecResult = { stdout: string; stderr?: string; code: number };

/**
 * Everything the upgrade touches outside its own process, so a test can replace it. Only the entry point reads `process.env`: it passes it in as `env`. `exec` runs a program with an argument array, never a shell string.
 */
export type UpgradeDeps = {
  /** The app's root. */
  cwd: string;
  exec(command: string, args: string[], options?: ExecOptions): Promise<ExecResult>;
  log(message: string): void;
  error(message: string): void;
  env: Record<string, string | undefined>;
};

/** This package's own version. Its package.json sits one level above both `src/` and `dist/`. */
export const OWN_VERSION = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

/** A refusal the upgrade reports as one line and exit 1, with no stack trace. */
export class UpgradeError extends Error {}

/**
 * The app's files as the upgrade leaves them. A read sees every write and deletion made so far; nothing reaches the disk until `commit`, so every edit is worked out before any file is written.
 */
export class AppFiles {
  readonly #root: string;
  /** Each path's text as the upgrade leaves it; null for a file it deletes. */
  readonly #written = new Map<string, string | null>();

  constructor(root: string) {
    this.#root = root;
  }

  #onDisk(path: string): string | undefined {
    const full = join(this.#root, path);
    return existsSync(full) ? readFileSync(full, "utf8") : undefined;
  }

  read(path: string): string | undefined {
    const written = this.#written.get(path);
    return written === null ? undefined : (written ?? this.#onDisk(path));
  }

  write(path: string, text: string): void {
    if (text === this.#onDisk(path)) this.#written.delete(path);
    else this.#written.set(path, text);
  }

  delete(path: string): void {
    if (this.#onDisk(path) === undefined) this.#written.delete(path);
    else this.#written.set(path, null);
  }

  /** Whether `path` reads differently from the disk. */
  changed(path: string): boolean {
    return this.#written.has(path);
  }

  /** Every path written or deleted, sorted. */
  paths(): string[] {
    return [...this.#written.keys()].sort();
  }

  commit(): void {
    for (const [path, text] of this.#written) {
      const full = join(this.#root, path);
      if (text === null) rmSync(full);
      else {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
      }
    }
  }
}
