// Owned by @wwchen/stack: `copier update` rewrites this file.
// Sign-in's own routes (the magic link it mails, Google's callback, sign-out), rate limited per path.
import { auth } from "@/lib/auth";

export const GET = auth.handler;
export const POST = auth.handler;
