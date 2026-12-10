import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Connected-account tokens are encrypted at rest with AES-256-GCM under `TOKEN_ENCRYPTION_KEY` (32 bytes, base64: `openssl rand -base64 32`), so a database leak alone exposes nobody's account. The format is fixed — `v1:<iv>:<tag>:<ciphertext>`, base64url parts — so a token stored by any version decrypts in every later one. Changing the key makes every stored token unreadable: everyone reconnects.
 */

const VERSION = "v1";

export class TokenKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenKeyError";
  }
}

/** The 32-byte key from its base64 form, or a `TokenKeyError` saying how to make one. */
export function parseEncryptionKey(raw: string | undefined): Buffer {
  if (!raw) throw new TokenKeyError("TOKEN_ENCRYPTION_KEY is not set (openssl rand -base64 32)");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new TokenKeyError(
      "TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)",
    );
  }
  return key;
}

export function encryptToken(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), ciphertext]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(":");
}

/** The token, or an error that names the likely cause and never the token or the key. */
export function decryptToken(box: string, key: Buffer): string {
  const [version, iv, tag, ciphertext, extra] = box.split(":");
  if (version !== VERSION || !iv || !tag || ciphertext === undefined || extra !== undefined) {
    throw new Error("Unrecognised encrypted token format");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  try {
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Could not decrypt a stored token (was TOKEN_ENCRYPTION_KEY changed?)");
  }
}
