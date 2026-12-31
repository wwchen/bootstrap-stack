import type { LaunchQuestion } from "@wwchen/stack";
import { describe, expect, it } from "vitest";
import { Unanswered } from "../src/launch/run.ts";
import { fakeRun } from "./helpers/launch.ts";

const mailFrom: LaunchQuestion = {
  question: "Send mail from?",
  option: "mail-from",
  problem: (answer) => (answer.includes("@") ? undefined : "write an address"),
};
const googleSecret: LaunchQuestion = {
  question: "Google's client secret:",
  secret: "GOOGLE_CLIENT_SECRET",
};
const organization: LaunchQuestion = {
  question: "Which Neon organization?",
  option: "neon-org",
  choices: [
    { value: "org-1", label: "Mine" },
    { value: "org-2", label: "Work" },
  ],
};

describe("an answer", () => {
  it("takes the option ahead of asking", async () => {
    const { run, asked } = await fakeRun({ args: ["--mail-from", "a@example.com"], typed: [] });
    expect(await run.answer(mailFrom)).toBe("a@example.com");
    expect(asked).toEqual([]);
  });

  it("says what an option gives, and asks nothing when it gives nothing", async () => {
    const { run, asked } = await fakeRun({ args: ["--region", "aws-eu-central-1"], typed: [] });
    expect(run.option("region")).toBe("aws-eu-central-1");
    expect(run.option("neon-project")).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it("asks once a run", async () => {
    const { run, asked } = await fakeRun({ typed: ["a@example.com", ""] });
    expect(await run.answer(mailFrom)).toBe("a@example.com");
    expect(await run.answer({ ...mailFrom, question: "And again?" })).toBe("a@example.com");
    // A blank answer is remembered as well.
    const own: LaunchQuestion = { question: "STRIPE_KEY:", secret: "STRIPE_KEY", optional: true };
    expect(await run.answer(own)).toBe("");
    expect(await run.answer(own)).toBe("");
    expect(asked).toHaveLength(2);
  });

  it("takes the suggestion on Enter", async () => {
    const { run, asked } = await fakeRun({ typed: [""] });
    expect(await run.answer({ ...mailFrom, suggested: "My App <a@example.com>" })).toBe(
      "My App <a@example.com>",
    );
    expect(asked).toEqual([{ question: "  Send mail from? [My App <a@example.com>] " }]);
  });

  it("asks again when the answer will not do, and stops when an option will not", async () => {
    const { run, asked, out } = await fakeRun({ typed: ["my-app", "", "a@example.com"] });
    expect(await run.answer(mailFrom)).toBe("a@example.com");
    expect(asked).toHaveLength(3);
    expect(out).toEqual(["  write an address"]);

    const given = await fakeRun({ args: ["--mail-from=my-app"], typed: [] });
    await expect(given.run.answer(mailFrom)).rejects.toThrow("--mail-from: write an address");
  });

  it("trims an answer, typed or given", async () => {
    const pasted = " GOCSPX-abc\n";
    const typed = await fakeRun({ typed: [pasted] });
    expect(await typed.run.answer(googleSecret)).toBe("GOCSPX-abc");
    const env = await fakeRun({ env: { GOOGLE_CLIENT_SECRET: pasted }, typed: [] });
    expect(await env.run.answer(googleSecret)).toBe("GOCSPX-abc");
    const option = await fakeRun({ args: ["--mail-from", " a@example.com "], typed: [] });
    expect(await option.run.answer(mailFrom)).toBe("a@example.com");
  });

  it("reads a secret from the variable of its name, and lists the name", async () => {
    const { run, asked } = await fakeRun({
      env: { GOOGLE_CLIENT_SECRET: "GOCSPX-abc", STRIPE_KEY: " " },
      typed: ["sk_live"],
    });
    expect(await run.answer(googleSecret)).toBe("GOCSPX-abc");
    expect(run.given("GOOGLE_CLIENT_SECRET")).toBe("GOCSPX-abc");
    expect(asked).toEqual([]);
    // A blank variable is no answer, and is not listed as one.
    expect(await run.answer({ question: "STRIPE_KEY:", secret: "STRIPE_KEY" })).toBe("sk_live");
    expect(run.taken).toEqual(["GOOGLE_CLIENT_SECRET"]);
  });

  it("lists no variable that is not used, until it is given again", async () => {
    const env = { NEON_PROJECT_ID: "p-1", GOOGLE_CLIENT_ID: "id" };
    const { run } = await fakeRun({ env });
    run.unused("NEON_PROJECT_ID");
    expect(run.taken).toEqual([]);
    const { taken } = run;
    for (const name of Object.keys(env)) run.given(name);
    run.unused("NEON_PROJECT_ID");
    expect(run.taken).toEqual(["GOOGLE_CLIENT_ID"]);
    expect(taken).toBe(run.taken);
    run.given("NEON_PROJECT_ID");
    expect(run.taken).toEqual(["GOOGLE_CLIENT_ID", "NEON_PROJECT_ID"]);
  });

  it("asks for a secret with hidden typing", async () => {
    const { run, asked, out } = await fakeRun({ typed: ["GOCSPX-abc", "a@example.com"] });
    expect(await run.answer(googleSecret)).toBe("GOCSPX-abc");
    await run.answer(mailFrom);
    expect(asked).toEqual([
      { question: "  Google's client secret: ", options: { hidden: true } },
      { question: "  Send mail from? " },
    ]);
    expect(out).toEqual([]);
  });

  it("picks from choices by number", async () => {
    const { run, asked, out } = await fakeRun({ typed: ["3", "0", "Work", "", "2"] });
    expect(await run.answer(organization)).toBe("org-2");
    expect(asked[0]?.question).toBe(
      "  Which Neon organization?\n    1. Mine\n    2. Work\n  Type a number: ",
    );
    expect(asked).toHaveLength(5);
    expect(out).toEqual(Array(3).fill("  type a number from 1 to 2"));

    const suggested = await fakeRun({ typed: [""] });
    expect(await suggested.run.answer({ ...organization, suggested: "org-2" })).toBe("org-2");
    expect(suggested.asked[0]?.question).toMatch(/Type a number: \[2\] $/);
  });

  it.each(["org-2", "Work"])(
    "takes a choice an option gives by value or label: %s",
    async (given) => {
      const { run } = await fakeRun({ args: ["--neon-org", given] });
      expect(await run.answer(organization)).toBe("org-2");
    },
  );

  it("stops at an option that is none of the choices, and names them", async () => {
    const { run } = await fakeRun({ args: ["--neon-org", "acme"] });
    await expect(run.answer(organization)).rejects.toThrow(
      "--neon-org: choose one of Mine (org-1), Work (org-2)",
    );
  });

  // A service may hold two projects of one name, and the wrong one must not be taken over.
  it("stops at a label two choices share, which only a value tells apart", async () => {
    const choices = ["org-1", "org-2"].map((value) => ({ value, label: "Mine" }));
    const { run } = await fakeRun({ args: ["--neon-org", "Mine"] });
    await expect(run.answer({ ...organization, choices })).rejects.toThrow(
      "--neon-org: choose one of Mine (org-1), Mine (org-2)",
    );
  });

  it("with no terminal, throws Unanswered, and an optional question is blank", async () => {
    const { run } = await fakeRun({ env: { STRIPE_KEY: "" } });
    const thrown = async (question: LaunchQuestion) => {
      const error = await run.answer(question).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Unanswered);
      return (error as Error).message;
    };
    expect(await thrown({ ...mailFrom, suggested: "a@example.com" })).toBe(
      "--mail-from: Send mail from?",
    );
    expect(await thrown(googleSecret)).toBe("GOOGLE_CLIENT_SECRET: Google's client secret");
    expect(await thrown(organization)).toBe(
      "--neon-org: Which Neon organization? One of Mine (org-1), Work (org-2)",
    );
    expect(
      await run.answer({ question: "STRIPE_KEY:", secret: "STRIPE_KEY", optional: true }),
    ).toBe("");
  });

  it("leaves a choice with a blank value to the terminal", async () => {
    const choices = [
      { value: "one", label: "one (in web)" },
      { value: "", label: "None of these" },
    ];
    const question = { ...organization, choices };
    const typed = await fakeRun({ typed: ["2"] });
    expect(await typed.run.answer(question)).toBe("");
    const given = await fakeRun({ args: ["--neon-org", "None of these"] });
    await expect(given.run.answer(question)).rejects.toThrow(
      /^--neon-org: choose one of one \(in web\)$/,
    );
    const nobody = await fakeRun();
    await expect(nobody.run.answer(question)).rejects.toThrow(/One of one \(in web\)$/);
  });

  it("asks nothing more once a question found no terminal", async () => {
    let questions = 0;
    const { ctx, run } = await fakeRun();
    ctx.ask = async () => {
      questions += 1;
      return undefined;
    };
    expect(await run.ask("Name? ")).toBeUndefined();
    await expect(run.answer(mailFrom)).rejects.toThrow(Unanswered);
    expect(questions).toBe(1);
  });
});

describe("the app", () => {
  it("names the app", async () => {
    const { run } = await fakeRun({
      name: "@me/My_App",
      modules: { "next.config.app.ts": { default: { basePath: "/app" } } },
    });
    expect(run.app).toEqual({ name: "my-app", title: "My App", basePath: "/app" });
    const root = await fakeRun({ modules: { "next.config.app.ts": { default: {} } } });
    expect(root.run.app).toEqual({ name: "my-app", title: "My App", basePath: "" });
  });

  it("refuses a package.json with no name to use", async () => {
    await expect(fakeRun({ name: "@me/" })).rejects.toThrow("package.json has no name");
  });
});
