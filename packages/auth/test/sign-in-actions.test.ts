import { beforeEach, describe, expect, it, vi } from "vitest";
import { inServerAction, thrownBy } from "./helpers/server-action.ts";

/**
 * The owned sign-in and sign-out actions, as `stack sync` writes them into an app, over a stand-in `@/lib/auth` whose sign-in page is at `/login`. `assume-actions.test.ts` covers the module's actions for acting.
 */

const app = vi.hoisted(() => ({ calls: [] as unknown[], results: {} as Record<string, unknown> }));
vi.mock("@/lib/auth", () => ({
  auth: {
    signInPath: "/login",
    requestMagicLink: async (input: object) => {
      app.calls.push(input);
      return app.results.requestMagicLink ?? { ok: true };
    },
    startGoogleSignIn: async (next: string) => {
      app.calls.push(next);
      return app.results.startGoogleSignIn ?? { ok: true, redirect: "https://idp.example/start" };
    },
    signOut: async () => {
      app.calls.push("signOut");
    },
  },
}));

const ACTIONS = new URL("../files/src/app/(auth)/actions.ts", import.meta.url).href;
/** The actions module. A path tsc does not follow: the module imports the app's `@/` paths, which only an app resolves. */
const actions = (): Promise<Record<string, (form?: FormData) => Promise<void>>> => import(ACTIONS);

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

/** Where `fn`, run as a server action, redirected. */
const landing = (fn: () => Promise<unknown>) =>
  thrownBy(() => inServerAction({ "next-action": "x" }, fn));

beforeEach(() => {
  app.calls.length = 0;
  app.results = {};
});

describe("the sign-in page's actions", () => {
  it("a request for a link goes back to the sign-in page's address with its code", async () => {
    const { requestMagicLink } = await actions();
    expect(await landing(() => requestMagicLink(form({ email: "pat@example.com" })))).toBe(
      "redirect:/login?sent=1&next=%2F",
    );
    expect(app.calls).toEqual([{ email: "pat@example.com", next: "/" }]);

    app.results.requestMagicLink = { ok: false, code: "invalid_email" };
    expect(await landing(() => requestMagicLink(form({ email: "pat", next: "/things?x=1" })))).toBe(
      "redirect:/login?failed=invalid_email&next=%2Fthings%3Fx%3D1",
    );
  });

  it("Google sign-in goes to Google, or back to the address with its code", async () => {
    const { startGoogleSignIn } = await actions();
    expect(await landing(() => startGoogleSignIn(form({ next: "/things" })))).toBe(
      "redirect:https://idp.example/start",
    );
    app.results.startGoogleSignIn = { ok: false, code: "unavailable" };
    expect(await landing(() => startGoogleSignIn(form({ next: "/things" })))).toBe(
      "redirect:/login?failed=unavailable&next=%2Fthings",
    );
  });

  it("signing out ends the session and goes to the address", async () => {
    const { signOut } = await actions();
    expect(await landing(() => signOut())).toBe("redirect:/login");
    expect(app.calls).toEqual(["signOut"]);
  });
});
