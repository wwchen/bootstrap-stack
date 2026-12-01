// `@wwchen/stack/testing/next`: test helpers, for a stack app's tests and the package's own. Not
// for app code. Built on Next's internals, which move with the exact `next` the stack pins, so they
// ship here and an app takes a fix with the stack rather than keeping a copy.
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external.js";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external.js";
import { createRequestStoreForAPI } from "next/dist/server/async-storage/request-store.js";

/**
 * Runs `fn` inside a real Next request scope in its server-action phase — what Next sets up around
 * a `"use server"` function — so `headers()` reads `headers` and `cookies().set()` works. Returns
 * the `Set-Cookie` lines the scope would send, which is how a test sees what Better Auth's
 * `nextCookies()` wrote. Built from Next's own internals (next is pinned exactly).
 *
 * `redirect()` and `notFound()` throw as they do in Next; `thrownBy` reads where they pointed.
 */
export async function inServerAction<T>(
  headers: HeadersInit,
  fn: () => Promise<T>,
): Promise<{ result: T; setCookies: string[] }> {
  let setCookies: string[] = [];
  const store = createRequestStoreForAPI(
    { headers: Object.fromEntries(new Headers(headers)) } as never,
    new URL("http://localhost:3000/sign-in") as never,
    { tags: [], expirationsByCacheKind: new Map() } as never,
    (cookies: string[]) => {
      setCookies = cookies;
    },
    undefined as never,
    undefined,
  );
  const result = await workAsyncStorage.run({ route: "/sign-in" } as never, () =>
    workUnitAsyncStorage.run(store, fn),
  );
  return { result, setCookies };
}

/** What a `redirect()` or `notFound()` thrown by `fn` means: `redirect:<url>` or `http:<status>`. */
export async function thrownBy(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT;")) {
      return `redirect:${digest.split(";")[2]}`;
    }
    if (typeof digest === "string" && digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;")) {
      return `http:${digest.split(";")[1]}`;
    }
    throw error;
  }
  throw new Error("expected a redirect or notFound, but nothing was thrown");
}
