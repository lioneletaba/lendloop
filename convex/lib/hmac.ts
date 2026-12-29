export const MIN_HMAC_SECRET_LENGTH = 32;
export const REPLAY_WINDOW_SECONDS = 300;
const HEX_64_RE = /^[0-9a-f]{64}$/;
const INT_RE = /^\d+$/;

const encoder = new TextEncoder();

export function buildSigningString(
  timestamp: string,
  method: string,
  pathWithQuery: string,
  rawBody: string
): string {
  return `${timestamp}.${method.toUpperCase()}.${pathWithQuery}.${rawBody}`;
}

export async function signHmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  const bytes = new Uint8Array(signatureBuffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function timingSafeEqualAscii(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function createSignedHeaders(params: {
  secret: string;
  method: string;
  pathWithQuery: string;
  rawBody: string;
  eventId: string;
  nowMs?: number;
}): Promise<Record<string, string>> {
  if (!params.secret || params.secret.length < MIN_HMAC_SECRET_LENGTH) {
    throw new Error("HMAC secret is missing or shorter than 32 characters");
  }
  const timestamp = String(Math.floor((params.nowMs ?? Date.now()) / 1000));
  const signingString = buildSigningString(
    timestamp,
    params.method,
    params.pathWithQuery,
    params.rawBody
  );
  const digest = await signHmacSha256Hex(params.secret, signingString);
  return {
    "X-LendLoop-Timestamp": timestamp,
    "X-LendLoop-Signature": `v1=${digest}`,
    "X-LendLoop-Event-Id": params.eventId,
  };
}

export async function verifySignedRequest(params: {
  secret: string | undefined;
  timestampHeader: string | null;
  signatureHeader: string | null;
  method: string;
  pathWithQuery: string;
  rawBody: string;
  nowMs?: number;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!params.secret || params.secret.length < MIN_HMAC_SECRET_LENGTH) {
    return { ok: false, reason: "secret_unconfigured_or_short" };
  }
  if (!params.timestampHeader || !params.signatureHeader) {
    return { ok: false, reason: "missing_headers" };
  }
  if (!INT_RE.test(params.timestampHeader)) {
    return { ok: false, reason: "malformed_timestamp" };
  }
  if (!params.signatureHeader.startsWith("v1=")) {
    return { ok: false, reason: "malformed_signature_prefix" };
  }
  const providedHex = params.signatureHeader.slice(3);
  if (!HEX_64_RE.test(providedHex)) {
    return { ok: false, reason: "malformed_signature_hex" };
  }

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const reqSec = Number(params.timestampHeader);
  if (Math.abs(nowSec - reqSec) > REPLAY_WINDOW_SECONDS) {
    return { ok: false, reason: "timestamp_out_of_window" };
  }

  const signingString = buildSigningString(
    params.timestampHeader,
    params.method,
    params.pathWithQuery,
    params.rawBody
  );
  const expectedHex = await signHmacSha256Hex(params.secret, signingString);
  if (!timingSafeEqualAscii(providedHex, expectedHex)) {
    return { ok: false, reason: "signature_mismatch" };
  }
  return { ok: true };
}

export function sanitizeErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Unknown error";
  return raw
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[redacted-email]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .replace(/\b[0-9a-fA-F]{32,}\b/g, "[redacted-hex]")
    .slice(0, 300);
}
