import { describe, expect, test } from "vitest";
import {
  buildSigningString,
  createSignedHeaders,
  sanitizeErrorMessage,
  signHmacSha256Hex,
  timingSafeEqualAscii,
  verifySignedRequest,
} from "./lib/hmac";
import vectorFile from "./lib/hmac.vectors.json";

describe("HMAC signing & verification", () => {
  const secret = vectorFile.secret;

  test("signs and verifies valid POST and GET requests", async () => {
    const nowMs = 1_767_010_000_000;
    const rawBody = JSON.stringify({ eventId: "loan:1:loan.requested", ok: true });
    const headers = await createSignedHeaders({
      secret,
      method: "POST",
      pathWithQuery: "/webhook/lendloop/loan-events",
      rawBody,
      eventId: "loan:1:loan.requested",
      nowMs,
    });

    const verified = await verifySignedRequest({
      secret,
      timestampHeader: headers["X-LendLoop-Timestamp"],
      signatureHeader: headers["X-LendLoop-Signature"],
      method: "POST",
      pathWithQuery: "/webhook/lendloop/loan-events",
      rawBody,
      nowMs: nowMs + 60_000,
    });
    expect(verified).toEqual({ ok: true });
  });

  test("rejects missing or short (<32 char) secret (R-17)", async () => {
    const nowMs = 1_767_010_000_000;
    const headers = await createSignedHeaders({
      secret,
      method: "GET",
      pathWithQuery: "/api/n8n/overdue-loans",
      rawBody: "",
      eventId: "test-1",
      nowMs,
    });

    expect(
      await verifySignedRequest({
        secret: undefined,
        timestampHeader: headers["X-LendLoop-Timestamp"],
        signatureHeader: headers["X-LendLoop-Signature"],
        method: "GET",
        pathWithQuery: "/api/n8n/overdue-loans",
        rawBody: "",
        nowMs,
      })
    ).toEqual({ ok: false, reason: "secret_unconfigured_or_short" });

    expect(
      await verifySignedRequest({
        secret: "short-secret",
        timestampHeader: headers["X-LendLoop-Timestamp"],
        signatureHeader: headers["X-LendLoop-Signature"],
        method: "GET",
        pathWithQuery: "/api/n8n/overdue-loans",
        rawBody: "",
        nowMs,
      })
    ).toEqual({ ok: false, reason: "secret_unconfigured_or_short" });
  });

  test("rejects stale timestamp, future timestamp, changed method, changed path, and tampered body", async () => {
    const nowMs = 1_767_010_000_000;
    const rawBody = '{"status":"sent"}';
    const headers = await createSignedHeaders({
      secret,
      method: "POST",
      pathWithQuery: "/api/n8n/reminders/record",
      rawBody,
      eventId: "evt-1",
      nowMs,
    });

    // Expired (> 300s in past)
    expect(
      await verifySignedRequest({
        secret,
        timestampHeader: headers["X-LendLoop-Timestamp"],
        signatureHeader: headers["X-LendLoop-Signature"],
        method: "POST",
        pathWithQuery: "/api/n8n/reminders/record",
        rawBody,
        nowMs: nowMs + 301_000,
      })
    ).toEqual({ ok: false, reason: "timestamp_out_of_window" });

    // Future (> 300s ahead)
    expect(
      await verifySignedRequest({
        secret,
        timestampHeader: headers["X-LendLoop-Timestamp"],
        signatureHeader: headers["X-LendLoop-Signature"],
        method: "POST",
        pathWithQuery: "/api/n8n/reminders/record",
        rawBody,
        nowMs: nowMs - 301_000,
      })
    ).toEqual({ ok: false, reason: "timestamp_out_of_window" });

    // Method swapped
    expect(
      await verifySignedRequest({
        secret,
        timestampHeader: headers["X-LendLoop-Timestamp"],
        signatureHeader: headers["X-LendLoop-Signature"],
        method: "GET",
        pathWithQuery: "/api/n8n/reminders/record",
        rawBody,
        nowMs,
      })
    ).toEqual({ ok: false, reason: "signature_mismatch" });

    // Path swapped (e.g. loan-events replayed on overdue-run)
    expect(
      await verifySignedRequest({
        secret,
        timestampHeader: headers["X-LendLoop-Timestamp"],
        signatureHeader: headers["X-LendLoop-Signature"],
        method: "POST",
        pathWithQuery: "/api/n8n/errors",
        rawBody,
        nowMs,
      })
    ).toEqual({ ok: false, reason: "signature_mismatch" });

    // Tampered single byte in raw body
    expect(
      await verifySignedRequest({
        secret,
        timestampHeader: headers["X-LendLoop-Timestamp"],
        signatureHeader: headers["X-LendLoop-Signature"],
        method: "POST",
        pathWithQuery: "/api/n8n/reminders/record",
        rawBody: '{"status":"sent" }',
        nowMs,
      })
    ).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  test("golden vectors match deterministic HMAC-SHA256 output", async () => {
    for (const vec of vectorFile.vectors) {
      const msg = buildSigningString(
        vec.timestamp,
        vec.method,
        vec.pathWithQuery,
        vec.rawBody
      );
      const hex = await signHmacSha256Hex(secret, msg);
      expect(hex).toBe(vec.expectedHex);
    }
  });

  test("timingSafeEqualAscii and sanitizeErrorMessage strip sensitive values", () => {
    expect(timingSafeEqualAscii("abcdef", "abcdef")).toBe(true);
    expect(timingSafeEqualAscii("abcdef", "abcdeg")).toBe(false);
    expect(timingSafeEqualAscii("abc", "abcd")).toBe(false);

    const sanitized = sanitizeErrorMessage(
      new Error(
        "SMTP failed for ana.costa@example.com with Bearer tok_secret_12345 and 0123456789abcdef0123456789abcdef"
      )
    );
    expect(sanitized).not.toContain("@");
    expect(sanitized).not.toContain("tok_secret_12345");
    expect(sanitized).not.toContain("0123456789abcdef0123456789abcdef");
  });
});
