// Which Neon project is the app's, for `stack launch` in a folder that is linked to none: one its owner names, before one to create.
import type { LaunchRun } from "@wwchen/stack";
import {
  type NewProject,
  type Organization,
  type Project,
  readOrganizations,
  readProject,
  readProjects,
} from "./cli/projects.ts";

/** The variable that names the project where the folder's `.neon` does not. */
const PROJECT_VARIABLE = "NEON_PROJECT_ID";

/** Where a project is made: beside the region Vercel runs functions in by default. */
const REGION = "aws-us-east-1";

/** The projects `answer` names: the one that has it for an id, else those that have it for a name. */
function matching(projects: Project[], answer: string): Project[] {
  const byId = projects.filter(({ id }) => id === answer);
  return byId.length > 0 ? byId : projects.filter(({ name }) => name === answer);
}

/** Why `answer` does not say which project it is; undefined when it names one, or none. */
function ambiguity(projects: Project[], answer: string): string | undefined {
  const ids = matching(projects, answer).map(({ id, within }) => id + within);
  return ids.length > 1
    ? `${ids.length} Neon projects are named ${answer}. Give the id of one: ${ids.join(", ")}.`
    : undefined;
}

/** What a question offers: each by its label, with its id where two have the same. */
const choicesOf = (offered: { id: string; label: string }[]) =>
  offered.map(({ id, label }) => {
    const alike = offered.filter((other) => other.label === label).length > 1;
    return { value: id, label: alike ? `${label} (${id})` : label };
  });

/** The project whose id `source` gives. One the account cannot see stops the run: taking it for none would make the app a second database. */
export async function projectNamedBy(
  run: LaunchRun,
  source: string,
  id: string,
  otherwise: string,
): Promise<Project> {
  try {
    return await readProject(run, id);
  } catch (error) {
    throw new Error(
      `${source} names the Neon project ${id}, and ${(error as Error).message} If another Neon account has it, sign in to that one; ${otherwise}. Then run this again.`,
    );
  }
}

/** Finds the Neon project of a folder that is linked to none, before one to create. A name that only matches is never taken over. */
export function projectChooser(run: LaunchRun, hasDatabase: () => boolean) {
  // Whether the project the variable names is this app's, once that was asked.
  let exportedIsOurs: boolean | undefined;

  /** Asked when there is more than one. */
  async function chooseOrganization(all: Organization[]): Promise<Organization> {
    const [first] = all;
    if (!first) {
      throw new Error("this Neon account is in no organization, and a project needs one.");
    }
    if (all.length === 1 && run.option("neon-org") === undefined) return first;
    const id = await run.answer({
      question: "Which Neon organization is this app's?",
      option: "neon-org",
      choices: choicesOf(all.map(({ id, name }) => ({ id, label: name }))),
    });
    return all.find((organization) => organization.id === id) ?? first;
  }

  const withinOf = ({ name }: Organization, all: Organization[]) =>
    all.length > 1 ? ` in ${name}` : "";

  /** The organization `--neon-org` gives, else every one of the account's. */
  const givenOrganizations = async (all: Organization[]) =>
    run.option("neon-org") === undefined ? all : [await chooseOrganization(all)];

  /** The projects of `searched`, some of the account's organizations. */
  async function readIn(searched: Organization[], all: Organization[]): Promise<Project[]> {
    const lists: Project[][] = [];
    for (const org of searched) lists.push(await readProjects(run, org, withinOf(org, all)));
    return lists.flat();
  }

  /** The project `--neon-project` names, by its id or its name. It never names one to create, because another account may have it. */
  async function findNamed(given: string): Promise<Project> {
    const all = await readOrganizations(run);
    let projects: Project[] = [];
    // One that `--neon-org` leaves out is found too, so that the run can say that the two options differ.
    for (const searched of [await givenOrganizations(all), all]) {
      projects = await readIn(searched, all);
      const problem = ambiguity(projects, given);
      if (problem) throw new Error(`--neon-project: ${problem}`);
      const [found] = matching(projects, given);
      if (found) return found;
    }
    const { name } = run.app;
    const taken = projects.some((there) => there.name === name);
    const asks = taken ? ` at a terminal, where another name than ${name} can be typed` : "";
    const otherwise = `if this app has none, leave the option out${asks}`;
    return projectNamedBy(run, "--neon-project", given, otherwise);
  }

  /** Asks whether the project the variable names is this app's. */
  async function confirm(exported: Project): Promise<boolean> {
    const says = `${PROJECT_VARIABLE} names the Neon project ${exported.name}.`;
    const question = `${says} Which Neon project is this app's?`;
    const answer =
      (await run.ask(`  ${says} Is it this app's? [y/N] `)) ??
      // With no terminal this throws, and the run says that it needs the option.
      (await run.answer({ question, option: "neon-project" }));
    return /^(y|yes)$/i.test(answer.trim());
  }

  /** Which project Production's database is in, `refused` left out. */
  async function chooseProductions(refused: Project | undefined): Promise<Project> {
    const all = await readOrganizations(run);
    const there = await readIn(await givenOrganizations(all), all);
    const projects = there.filter(({ id }) => id !== refused?.id);
    const offered = projects.map(({ id, name, within }) => ({ id, label: name + within }));
    const answer =
      projects.length > 0 &&
      (await run.answer({
        question: "Production has a database. Which Neon project is it?",
        option: "neon-project",
        choices: [...choicesOf(offered), { value: "", label: "None of these" }],
      }));
    const found = projects.find(({ id }) => id === answer);
    if (!found) {
      throw new Error(
        "Production has a database, and `launch` makes no second one. Sign in to the Neon account that has it, or give its project's id with --neon-project, then run this again.",
      );
    }
    return found;
  }

  return {
    chooseOrganization,

    async choose(): Promise<Project | NewProject> {
      const given = run.option("neon-project");
      if (given !== undefined) return findNamed(given);

      const id = run.given(PROJECT_VARIABLE);
      let refused: Project | undefined;
      if (id !== undefined) {
        const otherwise = `if it is not this app's, unset ${PROJECT_VARIABLE}`;
        const exported = await projectNamedBy(run, PROJECT_VARIABLE, id, otherwise);
        exportedIsOurs ??= await confirm(exported);
        if (exportedIsOurs) return exported;
        run.unused(PROJECT_VARIABLE);
        refused = exported;
      }
      if (hasDatabase()) return chooseProductions(refused);

      const all = await readOrganizations(run);
      const org = await chooseOrganization(all);
      const region = run.option("region") ?? REGION;
      const wanted = { name: run.app.name, orgId: org.id, region, within: withinOf(org, all) };
      // In every organization: a run cut short may have made the project in another.
      const projects = await readIn(all, all);
      const places = projects.filter(({ name }) => name === wanted.name).map((p) => p.within);
      const taken = places.length > 0;
      if (!taken && !refused) return wanted;
      const where = [...new Set(places)].join(" and");
      const answer = await run.answer({
        // With no terminal this asks for the option, which cannot name a project to create.
        question: taken
          ? `Neon already has ${wanted.name}${where}. Type it again to use that one, or, at a terminal, another name:`
          : "Which Neon project is this app's? Type its name or its id, or a name for one to create:",
        option: "neon-project",
        ...(!taken && { suggested: wanted.name }),
        problem: (typed) => ambiguity(projects, typed),
      });
      return matching(projects, answer)[0] ?? { ...wanted, name: answer };
    },
  };
}
