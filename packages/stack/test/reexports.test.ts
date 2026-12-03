import { describe, expect, it } from "vitest";
import * as mail from "../src/mail/index.ts";

describe("@wwchen/stack/mail", () => {
  it("@wwchen/stack/mail still exports what it did", () => {
    expect(Object.keys(mail)).toEqual(
      expect.arrayContaining([
        "createMailer",
        "mailerFromEnv",
        "countSinkLines",
        "waitForMagicLink",
      ]),
    );
  });
});
