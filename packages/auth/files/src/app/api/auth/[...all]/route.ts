// Owned by @wwchen/stack-auth: `stack sync` writes this file. Sign-in's own routes (the magic link it mails, Google's callback, sign-out).
import { auth } from "@/lib/auth";

export const GET = auth.handler;
export const POST = auth.handler;
