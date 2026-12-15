import { z } from "zod";
import { hasNoBody, isJsonRequest, isMutation, isSameOrigin } from "../http/guards.ts";
import type { Gate } from "../stack/contracts.ts";

/**
 * The shell every API route runs in: the gate, the request guards, the handler, and the envelope for whatever it throws. Written once so route files cannot drift on it.
 *
 * The gate decides who the caller is, from the request's headers and method: its 401 is answered `unauthenticated`, its 404 `not_found` (so a route the caller may not use does not announce itself), and its principal is handed to the handler. Its 403 is answered `read_only` and only ever means "this session may only read"; nothing else a gate refuses is a 403. A gate that throws is a bug like any other.
 *
 * Every failure answers `{ error: { code, message } }`. An `ApiError` is answered as it says; that is how `readJson` reports the request body (400 `invalid_json`, 422 `invalid_input`). An error named `ReadOnlySessionError`, what sign-in's `getSession` throws to a session that may only read in a request that may write, is answered the gate's 403 `read_only`. Anything else is a bug, even a SyntaxError or a ZodError from the route's own code, and becomes a 500 with a fixed message: what was thrown is logged for the operator and never sent to the caller.
 *
 * `CRON_SECRET` and `HEALTH_TOKEN` are never read here. This wrapper admits only what its gate admits, so neither secret opens an API route.
 */

/** An error a route throws on purpose: its message is written for the caller and is sent as is. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Per-field problems with the request, sent as `details`: paths and messages, never values. */
    readonly details?: { path: string; message: string }[],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The row does not exist (or the caller may not know that it does). */
export class NotFoundError extends ApiError {
  constructor(message = "Not found.") {
    super(404, "not_found", message);
    this.name = "NotFoundError";
  }
}

/**
 * A path id that is not a uuid: the same 404 a missing row gets, but told apart from one so a route that surfaces its own not-found message never surfaces this one.
 */
export class PathIdError extends NotFoundError {
  constructor() {
    super();
    this.name = "PathIdError";
  }
}

/**
 * A path id, or a `PathIdError` for the wrapper to answer. Anything that is not a uuid cannot name a row, so it is the same 404 a missing row gets, answered before the query: Postgres would otherwise reject the cast and turn a typo'd URL into a 500.
 */
export function requirePathId(value: string): string {
  if (!z.uuid().safeParse(value).success) throw new PathIdError();
  return value;
}

export function apiError(
  status: number,
  code: string,
  message: string,
  details?: { path: string; message: string }[],
): Response {
  return Response.json({ error: { code, message, ...(details ? { details } : {}) } }, { status });
}

/** A zod parse failure, by class or by shape: the app's zod may be another copy of the package. */
function zodIssues(error: unknown): z.core.$ZodIssue[] | undefined {
  if (error instanceof z.ZodError) return error.issues;
  const candidate = error as { name?: unknown; issues?: unknown } | null;
  return candidate?.name === "ZodError" && Array.isArray(candidate.issues)
    ? (candidate.issues as z.core.$ZodIssue[])
    : undefined;
}

/** What parses a body: a zod schema, from whichever copy of zod the app has. */
export type BodySchema<T> = { parse(input: unknown): T };

/**
 * The request's JSON body, parsed by `schema` when one is given. A body that is not JSON throws a 400 `invalid_json`; one the schema rejects, a 422 `invalid_input` whose `details` list each issue's path and message (never the input's values). Both are `ApiError`s for `apiHandler` to answer. Anything else thrown, by the schema's own transforms for one, passes through as a bug.
 */
export async function readJson(req: Request): Promise<unknown>;
export async function readJson<T>(req: Request, schema: BodySchema<T>): Promise<T>;
export async function readJson<T>(req: Request, schema?: BodySchema<T>): Promise<unknown> {
  let body: unknown;
  try {
    body = await req.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ApiError(400, "invalid_json", "Send a valid JSON body.");
    }
    throw error;
  }
  if (!schema) return body;
  try {
    return schema.parse(body);
  } catch (error) {
    const issues = zodIssues(error);
    if (!issues) throw error;
    throw new ApiError(
      422,
      "invalid_input",
      "The request is not valid.",
      issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    );
  }
}

/** Sign-in's `ReadOnlySessionError`, told by its name: the core does not import the auth package. */
function isReadOnlySessionError(error: unknown): boolean {
  return error instanceof Error && error.name === "ReadOnlySessionError";
}

export type ApiHandlerOptions<P> = {
  /** What a failure logs as: `"PUT /api/v1/things/:id"`. */
  label: string;
  /** Who may call the route; what it admits is the handler's `principal`. */
  gate: Gate<P>;
};

export function apiHandler<P, C = unknown>(
  opts: ApiHandlerOptions<P>,
  fn: (req: Request, ctx: C, principal: P) => Promise<Response>,
): (req: Request, ctx: C) => Promise<Response> {
  return async (req, ctx) => {
    try {
      const admitted = await opts.gate(req.headers, { method: req.method });
      if (!admitted.ok) {
        if (admitted.status === 401)
          return apiError(401, "unauthenticated", "Sign in to continue.");
        if (admitted.status === 403) {
          return apiError(403, "read_only", "This session may only read.");
        }
        return apiError(404, "not_found", "Not found.");
      }

      if (isMutation(req)) {
        // JSON only, so a cross-site form post can't reach a handler; a request with no body at all (a plain `DELETE`) has nothing to be JSON, and a form always sends a Content-Type.
        if (!isJsonRequest(req) && !hasNoBody(req)) {
          return apiError(415, "unsupported_media_type", "Send application/json.");
        }
        if (!isSameOrigin(req))
          return apiError(403, "cross_origin", "Cross-origin request refused.");
      }

      return await fn(req, ctx, admitted.principal);
    } catch (error) {
      if (error instanceof ApiError) {
        return apiError(error.status, error.code, error.message, error.details);
      }
      if (isReadOnlySessionError(error)) {
        return apiError(403, "read_only", "This session may only read.");
      }
      console.error(`[api] ${opts.label} failed`, error);
      return apiError(500, "internal_error", "Something went wrong.");
    }
  };
}
