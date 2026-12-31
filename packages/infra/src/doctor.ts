// `stack doctor` — a read-only audit of the linked Vercel project's hosting setup. Infra checks the framework preset; every composed package checks its own variables through its `doctorChecks`. Prints the findings, errors first, and exits non-zero when any is an error or a check fails. Changes nothing.
//
// It hands the checks metadata only (`readHosting`), never a value. Whether Preview's DATABASE_URL is production's database can only be told from its value, so that one is left to `stack vercel-build`'s build steps, which refuse it at build time.
import {
  type CommandContext,
  type DoctorCheck,
  type DoctorFacts,
  type Finding,
  SEVERITY,
  type Severity,
} from "@wwchen/stack";
import { hostingChecks, readHosting } from "./hosting.ts";

/** Errors first: each severity's place in the report. */
const RANK: Record<Severity, number> = {
  [SEVERITY.error]: 0,
  [SEVERITY.warning]: 1,
  [SEVERITY.info]: 2,
};

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A check's name for a failure line: its function's name, else its place in the package's `doctorChecks`. */
const checkName = (check: DoctorCheck, index: number) => check.name || `check ${index + 1}`;

/** What the audit finds, errors first, and each check that failed: its package, its name and why. */
export async function audit(
  ctx: CommandContext,
): Promise<{ facts: DoctorFacts; findings: Finding[]; failed: string[] }> {
  const facts = await readHosting(ctx);
  const findings: Finding[] = hostingChecks(facts);
  // A check that throws is a failed check, as a build step that throws is a failed step: it is named with its package, and the others still run.
  const failed: string[] = [];
  for (const pkg of ctx.packages) {
    for (const [index, check] of (pkg.doctorChecks ?? []).entries()) {
      try {
        findings.push(...(await check(facts)));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failed.push(`${pkg.name}: ${checkName(check, index)}: ${message}`);
      }
    }
  }
  findings.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  return { facts, findings, failed };
}

export async function doctor(ctx: CommandContext): Promise<number> {
  const { facts, findings, failed } = await audit(ctx);

  ctx.log(`[doctor] ${facts.project}: ${facts.envs.length} environment variables checked`);
  for (const { severity, message } of findings) ctx.log(`${severity.padEnd(7)} ${message}`);
  for (const line of failed) ctx.error(`[doctor] ${line}`);
  const count = (s: Severity) => findings.filter((f) => f.severity === s).length;
  const errors = count(SEVERITY.error);
  const warnings = count(SEVERITY.warning);
  const summary = `[doctor] ${plural(errors, SEVERITY.error)}, ${plural(warnings, SEVERITY.warning)}`;
  if (failed.length > 0) {
    ctx.log(
      `${summary}, ${plural(failed.length, "check")} failed: fix what failed and the errors before the next deploy.`,
    );
  } else {
    ctx.log(summary + (errors > 0 ? ": fix the errors before the next deploy." : "."));
  }
  return errors > 0 || failed.length > 0 ? 1 : 0;
}
