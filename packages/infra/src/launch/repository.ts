// `launch`'s last step: the app's private repository on GitHub, with its main branch, and the Vercel project's connection to it. Last, so that until production has run nothing but this command starts a build. It pushes only to a repository with no branches, and connects only a project that is connected to nothing, because Vercel's tool replaces a connection without asking.
import type { LaunchOwner, LaunchState, LaunchStep } from "@wwchen/stack";
import { takenName } from "./names.ts";
import { lookUp, mainBranch, originAddress, repositoryAt } from "./project.ts";
import { mustWork, type Run, showSaid, withoutSignIn } from "./run.ts";

/** Where the owner chooses what Vercel's GitHub app can see. */
const INSTALLATIONS = "https://github.com/apps/vercel/installations/select_target";

/** An address on GitHub: over https, or over ssh in either of its forms, which ssh.github.com answers too. */
const ON_GITHUB = /^(?:[a-z+]+:\/\/)?(?:[^/]*@)?(?:www\.|ssh\.)?github\.com[:/]/i;

/** A repository's name, with its owner or without. */
const NAME = /^(?:[\w-]+\/)?[\w.-]+$/;

/** What Vercel's tool says of a repository that Vercel cannot see. */
const NOT_SEEN = /Couldn't find (?:the )?Git repository|Install the Vercel GitHub App/i;

/** What GitHub says of a push that holds workflow files, to a sign-in that may not push them. */
const WORKFLOWS_REFUSED = /refusing to allow .* to create or update workflow/i;

/** Git's options for a call that reaches GitHub: it signs in as `gh` does. The first drops the helpers Git has for GitHub, which it would ask before `gh`. */
const AS_GH = [
  "-c",
  "credential.https://github.com.helper=",
  "-c",
  "credential.https://github.com.helper=!gh auth git-credential",
];

/** A state with nothing in it for `launch` to do. */
type Settled = Exclude<LaunchState, { is: "todo" }>;

/** What GitHub says of a repository: `open` when everyone can read it. */
type Found = { open: boolean };

/** What there is to do for `repository`, "owner/name" on GitHub. */
type Work = {
  repository: string;
  /** What `origin` is, or is to be, without a sign-in. */
  address: string;
  main: string;
  /** How a folder without an `origin` gets it. */
  origin?: "create" | "add";
  /** Whether everyone can read the one that is there, as the list is to say of a push. */
  open?: boolean;
  push: boolean;
  connect: boolean;
};

/** GitHub's names are the same in either case. */
const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

const httpsAddress = (repository: string) => `https://github.com/${repository}.git`;

/** The "owner/name" of an address on GitHub; undefined for one elsewhere. */
const nameOnGitHub = (address: string) =>
  ON_GITHUB.test(address) ? repositoryAt(address) : undefined;

/** A name without the ending it has in an address, which is no part of it. */
const withoutEnding = (name: string) => name.replace(/\.git$/, "");

/** The names of `origin`'s branches. */
async function originBranches(run: Run): Promise<string[]> {
  const args = [...AS_GH, "ls-remote", "--heads", "origin"];
  const listed = await run.exec("git", args, { quiet: true });
  mustWork(run, "git ls-remote", listed);
  // Each line is a commit, a tab and the branch.
  return listed.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/^\S+\s+refs\/heads\//, ""));
}

/** Whether a push to `origin` goes to `repository` and nowhere else. Git pushes to every push address `origin` has, and those can be others than the one it reads from. */
async function pushesOnlyTo(run: Run, repository: string): Promise<boolean> {
  const listed = await lookUp(run, ["remote", "get-url", "--push", "--all", "origin"]);
  const addresses = (listed ?? "").split("\n");
  return addresses.every((address) => same(nameOnGitHub(address) ?? "", repository));
}

/** What GitHub says of a repository, undefined when it has none of the name. Only its 404 says that: `gh` exits in the same way when it cannot ask, or is refused. */
async function findOnGitHub(run: Run, repository: string): Promise<Found | undefined> {
  const path = `repos/${repository}`;
  const asked = await run.exec("gh", ["api", path], { quiet: true });
  if (asked.code !== 0 && /\bHTTP 404\b/.test(asked.stderr ?? "")) return undefined;
  mustWork(run, `gh api ${path}`, asked);
  return { open: JSON.parse(asked.stdout).private !== true };
}

/** Whether a repository that is not `origin` has a branch. */
async function hasBranches(run: Run, repository: string): Promise<boolean> {
  const path = `repos/${repository}/branches`;
  const asked = await run.exec("gh", ["api", path], { quiet: true });
  mustWork(run, `gh api ${path}`, asked);
  const branches: unknown = JSON.parse(asked.stdout);
  if (!Array.isArray(branches)) throw new Error(`gh api ${path} did not answer with a list.`);
  return branches.length > 0;
}

/** Gives the folder its `origin`: a repository this creates, or an empty one that is there. */
async function addOrigin(run: Run, { repository, address, origin }: Work): Promise<void> {
  if (origin === "create") {
    const args = ["repo", "create", repository, "--private", "--source", ".", "--remote", "origin"];
    mustWork(run, "gh repo create", await run.exec("gh", args, { quiet: true }));
  } else {
    const args = ["remote", "add", "origin", address];
    mustWork(run, "git remote add", await run.exec("git", args, { quiet: true }));
  }
}

async function push(run: Run, main: string): Promise<void> {
  const args = [...AS_GH, "push", "--set-upstream", "origin", main];
  const pushed = await run.exec("git", args, { quiet: true });
  if (pushed.code === 0) return;
  showSaid(run, pushed);
  // A sign-in to `gh` that `launch` did not make may lack the scope.
  const scope = WORKFLOWS_REFUSED.test(pushed.stderr ?? "")
    ? " If GitHub refused the workflow files, run `gh auth refresh --scopes workflow`."
    : "";
  throw new Error(`git push failed (exit ${pushed.code}): what it said is above.${scope}`);
}

/** Connects the project to `origin`, whose address the tool is given: in a folder with two remotes it asks which one, whatever its options. Any refusal is the owner's to see to, and Enter tries again. */
async function connect(run: Run, { repository, address }: Work): Promise<LaunchOwner | undefined> {
  const args = ["git", "connect", address, "--yes"];
  const connected = await run.exec("vercel", args, { quiet: true });
  if (connected.code === 0) {
    await run.refresh();
    return undefined;
  }
  showSaid(run, connected);
  // The address is in `what`, because the ending repeats nothing else.
  const what = NOT_SEEN.test([connected.stderr, connected.stdout].join("\n"))
    ? `let Vercel see the repository ${repository}:\n${INSTALLATIONS}`
    : `connect ${repository} to the Vercel project: \`vercel git connect\` could not (exit ${connected.code}), and what it said is above.`;
  return { is: "owner", what, pause: true };
}

/** What the list says. */
function lineOf({ repository, main, origin, open, push, connect }: Work): string {
  if (origin === "create") {
    return `create the private repository ${repository}, push, and connect it to Vercel`;
  }
  if (!push) return `connect ${repository} to Vercel`;
  const named = open ? `the public repository ${repository}` : repository;
  if (origin === "add") {
    return `push ${main} to ${named}, which is there and empty, and connect it to Vercel`;
  }
  return `push ${main} to ${named}${connect ? " and connect it to Vercel" : ""}`;
}

export function repositoryStep(run: Run): LaunchStep {
  // Chosen by the first look, so that `do` makes what the list said and a second look asks nothing.
  let chosen: { repository: string; found: Found | undefined } | undefined;

  /** "owner/name" for a name as the owner gives it, which may end as an address does, and may lack its owner, who is then the one `gh` is signed in as. */
  async function fullName(given: string): Promise<string> {
    const name = withoutEnding(given);
    if (name.includes("/")) return name;
    const asked = await run.exec("gh", ["api", "user", "--jq", ".login"], { quiet: true });
    mustWork(run, "gh api user", asked);
    return `${asked.stdout.trim()}/${name}`;
  }

  /** The repository a folder without an `origin` is to have, and what GitHub says of it. */
  async function chooseRepository() {
    if (!chosen) {
      let found: Found | undefined;
      const { name } = await takenName(run, {
        option: "repo",
        service: "GitHub",
        wanted: await fullName(run.app.name),
        async exists(wanted) {
          found = await findOnGitHub(run, await fullName(wanted));
          return found !== undefined;
        },
        problem: (answer) =>
          NAME.test(withoutEnding(answer))
            ? undefined
            : "type a name, or owner/name, of letters, digits, hyphens, dots and underscores alone",
      });
      chosen = { repository: await fullName(name), found };
    } else if (!chosen.found && (await findOnGitHub(run, chosen.repository))) {
      throw new Error(
        `GitHub did not have ${chosen.repository} when this run looked, and has it now.`,
      );
    }
    return chosen;
  }

  /** Stops the run when `--repo` names something else than `origin`, which is the app's one claim. */
  async function checkOption(repository: string | undefined): Promise<void> {
    const given = run.options.answers.repo;
    if (given === undefined) return;
    if (repository && same(await fullName(given), repository)) return;
    throw new Error(
      `--repo ${given}: this folder's \`origin\` is ${repository ?? "not on github.com"}. Run this again without the option to go on with that one.`,
    );
  }

  /** What a folder without an `origin` needs. */
  async function lookWithout(): Promise<Work | Settled> {
    const deploysFrom = run.project?.repository;
    if (deploysFrom) {
      // A folder that lost its remote is not a new app.
      const lost = deploysFrom.includes("/") ? httpsAddress(deploysFrom) : "<its address>";
      return {
        is: "owner",
        what: `run \`git remote add origin ${lost}\`: the Vercel project deploys from ${deploysFrom}, and this folder has no \`origin\`.`,
      };
    }
    const { repository, found } = await chooseRepository();
    const address = httpsAddress(repository);
    if (found && (await hasBranches(run, repository))) {
      return {
        is: "owner",
        what: `run \`git remote add origin ${address}\` if ${repository} is this app's, then run this again, or name another with --repo: it holds something, and \`stack launch\` pushes only to an empty repository.`,
      };
    }
    const main = await mainBranch(run);
    const origin = found ? "add" : "create";
    return { repository, address, main, origin, open: found?.open, push: true, connect: true };
  }

  /** What a folder with an `origin` needs, which is at `address`. */
  async function lookAtOrigin(address: string): Promise<Work | Settled> {
    const deploysFrom = run.project?.repository;
    const repository = nameOnGitHub(address);
    await checkOption(repository);
    if (!repository) {
      if (deploysFrom) return { is: "done" };
      return {
        is: "owner",
        what: `push ${await mainBranch(run)} to \`origin\`, and connect that repository in the Vercel project's settings, under Git: its address is not one on github.com, where \`stack launch\` does both.`,
      };
    }

    const deploys = deploysFrom !== undefined && same(deploysFrom, repository);
    // One that was renamed looks the same, so this is not something left to do.
    if (deploysFrom && !deploys) {
      run.note(`Repository: the Vercel project deploys from ${deploysFrom}, not ${repository}.`);
    }
    const [branches, main] = [await originBranches(run), await mainBranch(run)];
    // Ahead of the next state, because the push that one asks of the owner would go there too.
    if (!branches.includes(main) && !(await pushesOnlyTo(run, repository))) {
      return {
        is: "owner",
        what: `make \`origin\` push to ${repository} alone, then run this again: it pushes to another repository than it reads from. \`git remote get-url --push --all origin\` shows where.`,
      };
    }
    if (branches.length > 0 && !branches.includes(main)) {
      return {
        is: "owner",
        what: `run \`git push --set-upstream origin ${main}\`, then run this again: ${repository} has other branches and no ${main}, and \`stack launch\` pushes only to an empty repository.`,
      };
    }
    const [push, connect] = [branches.length === 0, !deploysFrom];
    if (push || connect) {
      return { repository, address: withoutSignIn(address), main, push, connect };
    }
    const place = `github.com/${repository}`;
    return { is: "done", detail: deploys ? `${place}: a push to ${main} now deploys` : place };
  }

  /** What there is to do, or the state that leaves nothing to do. */
  async function survey(): Promise<Work | Settled> {
    const address = await originAddress(run);
    const found = await (address === undefined ? lookWithout() : lookAtOrigin(address));
    // Until production has run, the commit is the first step's to make.
    if ("is" in found || !found.push || !run.live) return found;
    const head = ["rev-parse", "--verify", "--quiet", `refs/heads/${found.main}`];
    if ((await lookUp(run, head)) !== undefined) return found;
    return {
      is: "owner",
      what: `commit this app's files on ${found.main}, then run this again: there is nothing yet to push to ${found.repository}.`,
    };
  }

  return {
    name: "repository",
    when: "after-deploy",

    async look(): Promise<LaunchState> {
      const found = await survey();
      if ("is" in found) return found;
      // Git, which `origin` is asked with, does not say whether everyone can read it. One that GitHub does not show `gh` is not public.
      if (found.push && !found.origin) {
        found.open = (await findOnGitHub(run, found.repository))?.open;
      }
      return {
        is: "todo",
        line: lineOf(found),
        byHand: "This app has no repository that Vercel deploys from: docs/runbook.md, §1 and §3.",
        // Neither the push nor the connection changes what the app runs on.
        live: true,
      };
    },

    async do() {
      // The steps before this one have passed since Vercel was read.
      await run.refresh();
      let found = await survey();
      if (!("is" in found) && found.origin) {
        await addOrigin(run, found);
        found = await survey();
      }
      if ("is" in found) return found.is === "owner" ? found : undefined;
      if (found.push) await push(run, found.main);
      if (!found.connect) return undefined;
      // The push took a while.
      await run.refresh();
      return run.project?.repository ? undefined : connect(run, found);
    },
  };
}
