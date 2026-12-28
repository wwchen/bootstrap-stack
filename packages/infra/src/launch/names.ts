import type { Run } from "./run.ts";

/**
 * The name to use at a service, and whether something there has it: the one the option gives; else `wanted`, when nothing has it; else the owner's answer. One the owner gave or typed that exists is one to use: a name that only matches is never taken over.
 */
export async function takenName(
  run: Run,
  q: {
    option: string;
    service: string;
    wanted: string;
    exists(name: string): Promise<boolean>;
    /** Why a name will not do. */
    problem?(name: string): string | undefined;
  },
): Promise<{ name: string; exists: boolean }> {
  const given = run.options.answers[q.option];
  if (given === undefined && !(await q.exists(q.wanted))) return { name: q.wanted, exists: false };
  const question = `${q.service} already has ${q.wanted}. Type it again to use that one, or another name:`;
  const name = await run.answer({ question, option: q.option, problem: q.problem });
  return { name, exists: await q.exists(name) };
}
