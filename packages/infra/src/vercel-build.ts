// `stack vercel-build` — Vercel's build command. Runs every composed package's build steps, in the order the `stack` CLI composes them (the built-in package first, then the packages `package.json` lists, each after the ones it needs), then `next build`. A step that throws fails the build, naming the step, and `next build` never runs: the deployment never goes live on what a step refused or could not finish.
import type { CommandContext } from "@wwchen/stack";

export async function vercelBuild(ctx: CommandContext): Promise<number> {
  for (const pkg of ctx.packages) {
    for (const step of pkg.buildSteps ?? []) {
      try {
        await step.run(ctx);
      } catch (error) {
        ctx.error(
          `[build] ${step.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return 1;
      }
    }
  }
  return (await ctx.exec("pnpm", ["exec", "next", "build"], { env: ctx.env, inherit: true })).code;
}
