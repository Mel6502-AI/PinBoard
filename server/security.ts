import { createHash, randomBytes } from "node:crypto";

export function createSecret(bytes = 24) {
  return randomBytes(bytes).toString("base64url");
}

export function hashSecret(secret: string) {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function readBearer(header: string | undefined) {
  if (!header?.startsWith("Bearer ")) return null;
  const value = header.slice("Bearer ".length).trim();
  return value || null;
}
