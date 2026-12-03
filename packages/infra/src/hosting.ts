// The linked Vercel project's facts for `stack doctor`, and infra's own checks of them. The project link, the API calls and the variables' metadata come from the stack's Vercel reader (`@wwchen/stack/vercel`), which never asks the API to decrypt and drops every value the moment the response is parsed.
import { join } from "node:path";
import type { DoctorFacts, Finding } from "@wwchen/stack";
import {
  linkedProject,
  listEnvs,
  readJsonFile,
  type VercelContext,
  vercelApi,
} from "@wwchen/stack/vercel";

/** A non-empty string field of an API answer, or undefined. */
const field = (answer: Record<string, unknown>, key: string): string | undefined => {
  const value = answer[key];
  return typeof value === "string" && value !== "" ? value : undefined;
};

/** Infra's checks: the framework preset, and whether every variable was read. */
export function hostingChecks(h: DoctorFacts): Finding[] {
  const findings: Finding[] = [];
  const preset = h.framework ?? "Other";
  if (h.vercelJsonFramework !== undefined && h.vercelJsonFramework !== "nextjs") {
    findings.push({
      severity: "error",
      message: `vercel.json sets "framework": ${JSON.stringify(h.vercelJsonFramework)}, which overrides the project's preset; set it to "nextjs".`,
    });
  } else if (h.framework !== "nextjs") {
    if (h.vercelJsonFramework === "nextjs") {
      findings.push({
        severity: "info",
        message: `The project's framework preset is ${preset}, but vercel.json's "framework": "nextjs" overrides it.`,
      });
    } else {
      findings.push({
        severity: "error",
        message:
          `The project's framework preset is ${preset}, not Next.js, and vercel.json sets no framework: ` +
          'Vercel will not serve the app as Next.js. Add "framework": "nextjs" to vercel.json ' +
          "(or set the preset in Project Settings, Build and Deployment).",
      });
    }
  }
  if (h.truncated) {
    findings.push({
      severity: "info",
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
    project: field(project, "name") ?? linked.id,
    framework: field(project, "framework") ?? null,
    vercelJsonFramework:
      "framework" in vercelJson ? ((vercelJson.framework as string | null) ?? null) : undefined,
    envs,
    truncated,
  };
}
