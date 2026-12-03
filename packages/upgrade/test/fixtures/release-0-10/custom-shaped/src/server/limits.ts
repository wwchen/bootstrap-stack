import { clientIp, createAuth as makeAuth, safeNext as nextPath } from "@wwchen/stack-auth";

export { makeAuth };

export function limitKey(req: Request): string {
  return `${clientIp(req.headers) ?? "unknown"}:${nextPath(new URL(req.url).pathname)}`;
}
