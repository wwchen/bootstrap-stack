import { z } from "zod";
import type { StackAuth } from "../auth/index.ts";
import type { Session } from "../auth/types.ts";
import { isJsonRequest, isMutation, isSameOrigin } from "../http/guards.ts";

/**
 * The shell every API route runs in: session, admin check, the request guards, the handler, and
 * the envelope for whatever it throws. Written once so route files cannot drift on it.
 *
 * Every failure answers `{ error: { code, message } }`. A failed zod parse is a 422
 * `invalid_input` whose `details` list each issue's path and message (never the input's values); a
 * body that is not JSON is a 400 `invalid_json`. Any other unexpected error becomes a 500 with a
 * fixed message: what was thrown is logged for the operator and never sent to the caller.
 *
 * `CRON_SECRET` and `HEALTH_TOKEN` are never read here. This wrapper accepts a session and nothing
 * else, so neither secret opens an API route.
 */

/** An error a route throws on purpose: its message is written for the caller and is sent as is. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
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
 * A path id that is not a uuid: the same 404 a missing row gets, but told apart from one so a
 * route that surfaces its own not-found message never surfaces this one.
 */
export class PathIdError extends NotFoundError {
  constructor() {
    super();
    this.name = "PathIdError";
  }
}

/**
 * A path id, or a `PathIdError` for the wrapper to answer. Anything that is not a uuid cannot name
 * a row, so it is the same 404 a missing row gets, answered before the query: Postgres would
 * otherwise reject the cast and turn a typo'd URL into a 500.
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

export type ApiHandlerOptions = {
  auth: StackAuth;
  /** What a failure logs as: `"PUT /api/v1/things/:id"`. */
  label: string;
  /** Admin only: any other signed-in caller gets the 404 envelope, never a 403. */
  admin?: boolean;
};

export function apiHandler<C = unknown>(
  opts: ApiHandlerOptions,
  fn: (req: Request, ctx: C, session: Session) => Promise<Response>,
): (req: Request, ctx: C) => Promise<Response> {
  return async (req, ctx) => {
    try {
      const session = await opts.auth.getSession(req.headers);
      if (!session) return apiError(401, "unauthenticated", "Sign in to continue.");
      if (opts.admin && session.user.role !== "admin") {
        return apiError(404, "not_found", "Not found.");
      }

      if (isMutation(req)) {
        if (!isJsonRequest(req)) {
          return apiError(415, "unsupported_media_type", "Send application/json.");
        }
        if (!isSameOrigin(req))
          return apiError(403, "cross_origin", "Cross-origin request refused.");
      }

      return await fn(req, ctx, session);
    } catch (error) {
      if (error instanceof ApiError) return apiError(error.status, error.code, error.message);
      const issues = zodIssues(error);
      if (issues) {
        return apiError(
          422,
          "invalid_input",
          "The request is not valid.",
          issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        );
      }
      // `req.json()` on a body that is not JSON.
      if (error instanceof SyntaxError) {
        return apiError(400, "invalid_json", "Send a valid JSON body.");
      }
      console.error(`[api] ${opts.label} failed`, error);
      return apiError(500, "internal_error", "Something went wrong.");
    }
  };
}
