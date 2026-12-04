import type { Command } from "../stack/contracts.ts";
import { CliError } from "./context.ts";
import { ownerOf, syncCommand } from "./sync.ts";

/** What a thrown value says: an Error's message, anything else as text. */
const messageOf = (thrown: unknown) => (thrown instanceof Error ? thrown.message : String(thrown));

/**
 * `stack check`: `stack sync --check`, then every composed package's checks in package order, all of them even after a failure. Each failure prints as `<package>: <check>: <message>` on stderr; exit 1 when any failed.
 */
export const checkCommand: Command = async (ctx, args) => {
  if (args.length > 0) throw new CliError(`check: unknown argument ${args[0]}`);
  const failures: string[] = [];
  const core = ownerOf(ctx.packages[0] ?? { name: "stack" });

  try {
    if ((await syncCommand(ctx, ["--check"])) !== 0) {
      failures.push(`${core}: sync --check: files are stale: run \`stack sync\``);
    }
  } catch (error) {
    failures.push(`${core}: sync --check: ${messageOf(error)}`);
  }

  for (const pkg of ctx.packages) {
    for (const check of pkg.checks ?? []) {
      try {
        await check.run(ctx);
      } catch (error) {
        failures.push(`${ownerOf(pkg)}: ${check.name}: ${messageOf(error)}`);
      }
    }
  }

  if (failures.length === 0) {
    ctx.log("stack check: all passed");
    return 0;
  }
  for (const failure of failures) ctx.error(failure);
  ctx.error(`stack check: ${failures.length} failed`);
  return 1;
};
