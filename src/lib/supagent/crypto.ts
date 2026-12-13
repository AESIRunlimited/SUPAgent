import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function vaultKey(): Buffer {
  const raw = process.env.SUPAGENT_TOKEN_VAULT_KEY;
  if (!raw || raw.length < 64) {
    throw new Error("SUPAGENT_TOKEN_VAULT_KEY must be set to a 64-char hex (32-byte) key");
  }
  return Buffer.from(raw.slice(0, 64), "hex");
}

export function encryptToken(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vaultKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${ciphertext.toString("base64url")}.${tag.toString("base64url")}`;
}

export function decryptToken(encrypted: string): string {
  const [version, ivB64, dataB64, tagB64] = encrypted.split(".");
  if (version !== "v1" || !ivB64 || !dataB64 || !tagB64) {
    throw new Error("Invalid token vault ciphertext");
  }
  const decipher = createDecipheriv("aes-256-gcm", vaultKey(), Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
}

function oauthSecret(): string {
  const secret = process.env.SUPABASE_OAUTH_CLIENT_SECRET ?? process.env.SUPABASE_JWT_SECRET;
  if (!secret) throw new Error("Missing OAuth signing secret");
  return secret;
}

export function signState(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify({ ...payload, iat: Date.now() }), "utf8").toString("base64url");
  const sig = createHmac("sha256", oauthSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyState(state: string): Record<string, unknown> | null {
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", oauthSecret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof payload.iat === "number" && Date.now() - payload.iat > 10 * 60 * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}
