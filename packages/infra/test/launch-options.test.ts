import { describe, expect, it } from "vitest";
import { launch } from "../src/launch/index.ts";
import { parseOptions } from "../src/launch/options.ts";
import { fakeContext } from "./helpers/context.ts";
import { appFolder } from "./helpers/launch.ts";

describe("launch's options", () => {
  it("reads each option in both spellings", () => {
    const given = {
      repo: "you/my-app",
      team: "acme",
      project: "my-app",
      "neon-org": "org-1",
      "neon-project": "my-app",
      region: "aws-eu-central-1",
      "mail-from": "My App <login@mail.example.com>",
      admin: "you@example.com",
    };
    const apart = Object.entries(given).flatMap(([name, value]) => [`--${name}`, value]);
    const joined = Object.entries(given).map(([name, value]) => `--${name}=${value}`);
    expect(parseOptions(apart)).toEqual({ answers: given, yes: false });
    expect(parseOptions([...joined, "--yes"])).toEqual({ answers: given, yes: true });
    expect(parseOptions([])).toEqual({ answers: {}, yes: false });
  });

  it.each([
    ["an option it does not have", ["--google-client-secret=GOCSPX-abc"]],
    ["a word that is no option", ["my-app"]],
    ["an option with no value at the end", ["--yes", "--repo"]],
    ["an option with no value before another", ["--repo", "--yes"]],
    ["an option with an empty value", ["--repo="]],
    ["an option with a blank value", ["--repo", " "]],
    ["a value for --yes", ["--yes=no"]],
  ])(
    "refuses an option it does not have, and one with no value, with the usage: %s",
    async (_, args) => {
      const { ctx, calls, out, err } = fakeContext({ cwd: appFolder() });
      expect(await launch(ctx, args)).toBe(2);
      expect(err).toEqual([expect.stringMatching(/^usage: stack launch .*--mail-from <address>/)]);
      // What was typed is not repeated: it may be a secret.
      expect(err.join()).not.toContain("GOCSPX-abc");
      expect(out).toEqual([]);
      expect(calls).toEqual([]);
    },
  );
});
