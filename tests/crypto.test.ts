import { describe, expect, it } from "vitest";

import { decryptToken, encryptToken, signState, verifyState } from "@/lib/supagent/crypto";

const KEY = "a".repeat(64);

process.env.SUPAGENT_TOKEN_VAULT_KEY = KEY;
process.env.SUPABASE_OAUTH_CLIENT_SECRET = "test-secret";

describe("AES-256-GCM token vault", () => {
  it("round-trips an access token", () => {
    const encrypted = encryptToken("sbp_test_token_123");
    expect(encrypted.startsWith("v1.")).toBe(true);
    expect(encrypted).not.toContain("sbp_test_token_123");
    expect(decryptToken(encrypted)).toBe("sbp_test_token_123");
  });

  it("produces unique ciphertext per call", () => {
    expect(encryptToken("same")).not.toBe(encryptToken("same"));
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptToken("secret");
    const tampered = `${encrypted.slice(0, -4)}AAAA`;
    expect(() => decryptToken(tampered)).toThrow();
  });
});

describe("HMAC OAuth state", () => {
  it("round-trips a signed state", () => {
    const state = signState({ workspace_id: "ws_1", environment: "branch_staging" });
    const payload = verifyState(state);
    expect(payload).not.toBeNull();
    expect(payload!.workspace_id).toBe("ws_1");
  });

  it("rejects tampered signatures", () => {
    const state = signState({ workspace_id: "ws_1" });
    expect(verifyState(`${state.slice(0, -3)}xyz`)).toBeNull();
  });

  it("rejects malformed state", () => {
    expect(verifyState("garbage")).toBeNull();
  });
});
