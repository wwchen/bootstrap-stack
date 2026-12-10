import { createCipheriv, randomBytes } from "node:crypto";
import { env } from "@/lib/env";

/** A token sealed with the app's own key, before it is stored. */
export function seal(token: string): string {
  const key = Buffer.from(env.TOKEN_ENCRYPTION_KEY ?? "", "base64");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const sealed = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), sealed].map((part) => part.toString("base64")).join(":");
}
