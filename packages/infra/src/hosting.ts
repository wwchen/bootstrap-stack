// The linked Vercel project's facts for `stack doctor`, and infra's own checks of them. The project link, the API calls and the variables' metadata come from the stack's Vercel reader (`@wwchen/stack/vercel`): the calls made here never ask the API to decrypt, and drop every value the moment the response is parsed.
import { join } from "node:path";
import { type DoctorFacts, type Finding, SEVERITY } from "@wwchen/stack";
import {
  linkedProject,
  listEnvs,
  nonEmptyString,
  readJsonFile,
  type VercelContext,
  vercelApi,
} from "@wwchen/stack/vercel";

/** Vercel's framework preset for Next.js, as the project and `vercel.json` name it. */
const NEXTJS = "nextjs";

/** Infra's checks: the framework preset, and whether every variable was read. */
export function hostingChecks(h: DoctorFacts): Finding[] {
  const findings: Finding[] = [];
  const preset = h.framework ?? "Other";
  if (h.vercelJsonFramework !== undefined && h.vercelJsonFramework !== NEXTJS) {
    findings.push({
      severity: SEVERITY.error,
      message: `vercel.json sets "framework": ${JSON.stringify(h.vercelJsonFramework)}, which overrides the project's preset; set it to "${NEXTJS}".`,
    });
  } else if (h.framework !== NEXTJS) {
    if (h.vercelJsonFramework === NEXTJS) {
      findings.push({
        severity: SEVERITY.info,
        message: `The project's framework preset is ${preset}, but vercel.json's "framework": "${NEXTJS}" overrides it.`,
      });
    } else {
      findings.push({
        severity: SEVERITY.error,
        message:
          `The project's framework preset is ${preset}, not Next.js, and vercel.json sets no framework: ` +
          `Vercel will not serve the app as Next.js. Add "framework": "${NEXTJS}" to vercel.json ` +
          "(or set the preset in Project Settings, Build and Deployment).",
      });
    }
  }
  if (h.truncated) {
    findings.push({
      severity: SEVERITY.info,
      message: "The project has more variables than one API page; only the first was checked.",
    });
  }
  return findings;
}

/**
 * The linked project (`.vercel/project.json`, written by `vercel link`), its preset and its variables' metadata from the Vercel API, and the app's `vercel.json`.
 */
export async function readHosting(ctx: VercelContext): Promise<DoctorFacts> {
  const linked = linkedProject(ctx);
  const project = await vercelApi(
    ctx,
    `/v9/projects/${encodeURIComponent(linked.id)}${linked.query}`,
  );
  const { envs, truncated } = await listEnvs(ctx, linked);
  const vercelJson = readJsonFile(join(ctx.cwd, "vercel.json")) ?? {};
  return {
    project: nonEmptyString(project.name) ?? linked.id,
    framework: nonEmptyString(project.framework) ?? null,
    vercelJsonFramework:
      "framework" in vercelJson ? ((vercelJson.framework as string | null) ?? null) : undefined,
    envs,
    truncated,
  };
}
