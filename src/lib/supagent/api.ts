import type { ApiEnvelope } from "./types";
import { NextResponse } from "next/server";

export function ok<T>(data: T, init?: ResponseInit): NextResponse<ApiEnvelope<T>> {
  return NextResponse.json({ ok: true, data }, init);
}

export function fail(code: string, message: string, status = 400, details?: unknown): NextResponse<ApiEnvelope<never>> {
  return NextResponse.json({ ok: false, error: { code, message, details } }, { status });
}

const jwtCache = new Map<string, { sub: string; email?: string; exp: number }>();

async function verifySupabaseJwt(token: string): Promise<{ sub: string; email?: string } | null> {
  const cached = jwtCache.get(token);
  if (cached && cached.exp * 1000 > Date.now() + 30_000) {
    return { sub: cached.sub, email: cached.email };
  }
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  const sigBytes = Uint8Array.from(atobUrl(sigB64), (c) => c.charCodeAt(0));
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, new TextEncoder().encode(`${headerB64}.${payloadB64}`));
  if (!valid) return null;
  const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atobUrl(payloadB64), (c) => c.charCodeAt(0)))) as {
    sub: string;
    email?: string;
    exp: number;
  };
  if (!payload.sub || payload.exp * 1000 < Date.now()) return null;
  jwtCache.set(token, payload);
  return { sub: payload.sub, email: payload.email };
}

function atobUrl(s: string): string {
  const normalized = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return atobPolyfill(padded);
}

function atobPolyfill(s: string): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  let bits = 0;
  let acc = 0;
  for (const ch of s) {
    const idx = chars.indexOf(ch);
    if (idx === -1) continue;
    acc = (acc << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((acc >> bits) & 0xff);
    }
  }
  return out;
}

export interface AuthContext {
  userId: string;
  email?: string;
}

export async function requireBearer(request: Request): Promise<AuthContext | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer (.+)$/i.exec(header);
  if (!match) return null;
  const payload = await verifySupabaseJwt(match[1].trim());
  return payload ? { userId: payload.sub, email: payload.email } : null;
}

export async function verifyBearerToken(token: string): Promise<AuthContext | null> {
  const payload = await verifySupabaseJwt(token);
  return payload ? { userId: payload.sub, email: payload.email } : null;
}
