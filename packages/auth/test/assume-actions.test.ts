import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { inServerAction, thrownBy } from "./helpers/server-action.ts";

/**
 * The owned sign-in actions for acting, as `stack sync` writes them into an app, over a stand-in `@/lib/auth`.
 *
 * Each start and stop ends in `redirect()`, never in anything that renders again in the same request (`revalidatePath`, `refresh`): Next keeps the `next-action` header visible to `headers()` through such a render, so in see-only mode the `(app)` layout's `requireSession` would throw `ReadOnlySessionError`. A redirect makes the next page a request of its own.
 */

const app = vi.hoisted(() => ({ calls: [] as string[], results: {} as Record<string, unknown> }));
const calls = app.calls;
vi.mock("@/lib/auth", () => ({
  auth: {
    assume: {
      impersonate: async (email: string) => {
        app.calls.push(`impersonate ${email}`);
        return app.results.impersonate ?? { ok: true };
      },
      viewAsUser: async () => {
        app.calls.push("viewAsUser");
        return app.results.viewAsUser ?? { ok: true };
      },
      stop: async () => {
        app.calls.push("stop");
      },
    },
  },
}));

const ACTIONS = new URL("../files/src/app/(auth)/actions.ts", import.meta.url);
/** The actions module. A path tsc does not follow: the module imports the app's `@/` paths, which only an app resolves. */
const actions = (): Promise<Record<string, (form?: FormData) => Promise<void>>> =>
  import(ACTIONS.href);

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

/** Where `fn`, run as a server action, redirected. */
const landing = (fn: () => Promise<unknown>) =>
  thrownBy(() => inServerAction({ "next-action": "x" }, fn));

beforeEach(() => {
  calls.length = 0;
  app.results = {};
});

describe("starting and stopping acting", () => {
  it("each start and stop redirects to /", async () => {
    const { impersonate, viewAsUser, stopActing } = await actions();
    expect(await landing(() => impersonate(form({ email: "someone@example.com" })))).toBe(
      "redirect:/",
    );
    expect(await landing(() => viewAsUser())).toBe("redirect:/");
    expect(await landing(() => stopActing())).toBe("redirect:/");
    expect(calls).toEqual(["impersonate someone@example.com", "viewAsUser", "stop"]);
  });

  it("a refusal redirects to / with its code", async () => {
    const { impersonate, viewAsUser } = await actions();
    app.results.impersonate = { ok: false, code: "unknown_user" };
    app.results.viewAsUser = { ok: false, code: "not_allowed" };
    expect(await landing(() => impersonate(form({ email: "nobody@example.com" })))).toBe(
      "redirect:/?assume=unknown_user",
    );
    expect(await landing(() => viewAsUser())).toBe("redirect:/?assume=not_allowed");
  });

  it("never renders again in the request that started or stopped", () => {
    // The code alone: the module's comment names what it never calls.
    const source = readFileSync(ACTIONS, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(source).not.toMatch(/next\/cache|revalidatePath|revalidateTag|updateTag|refresh\(/);
  });
});

it("signs in without mail through the route, never a server action", async () => {
  // Next fetches a same-host redirect from a server action itself: the single-use link would be spent there and its cookie kept from the browser.
  expect(Object.keys(await actions())).not.toContain("signInWithoutMail");
});
