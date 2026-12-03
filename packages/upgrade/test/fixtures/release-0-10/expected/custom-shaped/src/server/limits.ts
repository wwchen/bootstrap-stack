import { clientIp, safeNext as nextPath } from "@wwchen/stack/http";
import { createAuth as makeAuth } from "@wwchen/stack-auth";

export { makeAuth };

export function limitKey(req: Request): string {
  return `${clientIp(req.headers) ?? "unknown"}:${nextPath(new URL(req.url).pathname)}`;
}
