import { describe, expect, it } from "vitest";
import { resolveSignUp } from "../src/better-auth/sign-up.ts";

describe("resolveSignUp", () => {
  it("resolves absent and { open: false } to null", () => {
    expect(resolveSignUp(undefined)).toBeNull();
    expect(resolveSignUp({ open: false })).toBeNull();
  });

  it("fills the defaults", () => {
    expect(resolveSignUp({ open: true })).toEqual({ linksPerAddress: 3, linksPerDay: 50 });
  });

  it("keeps the caps an app sets", () => {
    expect(resolveSignUp({ open: true, linksPerAddress: 5, linksPerDay: 200 })).toEqual({
      linksPerAddress: 5,
      linksPerDay: 200,
    });
  });

  it.each([0, -1, 1.5, Number.NaN])(
    "refuses a cap that is not a positive integer, naming it (%s)",
    (bad) => {
      expect(() => resolveSignUp({ open: true, linksPerAddress: bad })).toThrow("linksPerAddress");
      expect(() => resolveSignUp({ open: true, linksPerDay: bad })).toThrow("linksPerDay");
    },
  );
});
