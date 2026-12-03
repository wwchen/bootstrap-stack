// `stack doctor` — a read-only audit of the linked Vercel project's hosting setup. Infra checks the framework preset; every composed package checks its own variables through its `doctorChecks`. Prints the findings, errors first, and exits non-zero when any is an error. Changes nothing.
//
// It hands the checks metadata only (`readHosting`), never a value. Whether Preview's DATABASE_URL is production's database can only be told from its value, so that one is left to `stack vercel-build`'s build steps, which refuse it at build time.
import type { CommandContext, Finding, Severity } from "@wwchen/stack";
import { hostingChecks, readHosting } from "./hosting.ts";

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export async function doctor(ctx: CommandContext): Promise<number> {
  const facts = await readHosting(ctx);
  const findings: Finding[] = hostingChecks(facts);
  for (const pkg of ctx.packages) {
    for (const check of pkg.doctorChecks ?? []) findings.push(...(await check(facts)));
  }
  findings.sort((a, b) => RANK[a.severity] - RANK[b.severity]);

  ctx.log(`[doctor] ${facts.project}: ${facts.envs.length} environment variables checked`);
  for (const { severity, message } of findings) ctx.log(`${severity.padEnd(7)} ${message}`);
  const count = (s: Severity) => findings.filter((f) => f.severity === s).length;
  const errors = count("error");
  const warnings = count("warning");
  ctx.log(
    `[doctor] ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}` +
      (errors > 0 ? ": fix the errors before the next deploy." : "."),
  );
  return errors > 0 ? 1 : 0;
}
