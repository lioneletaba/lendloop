#!/usr/bin/env bash
# Secret & hygiene audit for exported n8n workflow JSON files.
# Parses each workflow JSON with Node and walks every string value so minified lines,
# base64/JWT tokens, $env references, 32+ hex secrets, and non-allowlisted emails cannot slip through.
set -euo pipefail

WORKFLOW_DIR="${1:-n8n/workflows}"

node - "$WORKFLOW_DIR" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const dir = process.argv[2];
if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
  console.error(`ERROR: Workflow directory '${dir}' not found.`);
  process.exit(1);
}

const files = fs
  .readdirSync(dir)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .map((name) => path.join(dir, name));

if (files.length === 0) {
  console.error(`ERROR: No workflow JSON files found in '${dir}'.`);
  process.exit(1);
}

const METADATA_KEYS = new Set(["id", "versionId", "instanceId", "webhookId"]);
const ALLOWED_EMAILS = new Set(["noreply@lendloop.example", "alerts@lendloop.example"]);

const HEX_SECRET_RE = /\b[0-9a-fA-F]{32,}\b/;
const PROVIDER_TOKEN_RE =
  /(pk_test_|pk_live_|sk_test_|sk_live_|whsec_|prod:|dev:|re_[A-Za-z0-9]{20,}|discord\.com\/api\/webhooks|hooks\.slack\.com)/;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/;
const AUTH_HEADER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9+/=._-]{12,}/i;
const ENV_ACCESS_RE = /(\$env\b|process\.env\b)/;
const DEPLOYED_URL_RE =
  /https?:\/\/[^\s"']*\.(convex\.site|convex\.cloud|up\.railway\.app|vercel\.app|n8n\.cloud|trycloudflare\.com|ngrok)/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BASE64_SECRET_RE = /(?:^|[\s"'=:])([A-Za-z0-9+/]{40,}={0,2})(?:$|[\s"'])/;

let failed = false;

for (const file of files) {
  console.log(`Auditing ${file}...`);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    console.error(`  FAIL: Invalid JSON in ${file}: ${err.message}`);
    failed = true;
    continue;
  }

  const errors = [];

  function walk(node, keyName, trail) {
    if (typeof node === "string") {
      const lowerKey = (keyName || "").toLowerCase();

      if ((lowerKey === "secret" || lowerKey === "hmacsecret" || lowerKey === "password") && node.trim().length > 0) {
        errors.push(`Plaintext credential field '${trail}' must not be stored in workflow JSON`);
      }

      if (!METADATA_KEYS.has(keyName || "")) {
        if (HEX_SECRET_RE.test(node)) {
          errors.push(`Possible 32+ hex secret at '${trail}'`);
        }
        if (BASE64_SECRET_RE.test(node) && !node.includes("\n") && !node.startsWith("http")) {
          errors.push(`Possible base64 secret at '${trail}'`);
        }
      }

      if (PROVIDER_TOKEN_RE.test(node)) {
        errors.push(`Provider token or real webhook URL at '${trail}'`);
      }
      if (JWT_RE.test(node)) {
        errors.push(`JWT literal found at '${trail}'`);
      }
      if (AUTH_HEADER_RE.test(node)) {
        errors.push(`Authorization header credential literal found at '${trail}'`);
      }
      if (ENV_ACCESS_RE.test(node)) {
        errors.push(`Environment variable access ($env/process.env) found at '${trail}'`);
      }
      if (DEPLOYED_URL_RE.test(node)) {
        errors.push(`Deployed/tunnel URL found at '${trail}' (must use local placeholder)`);
      }

      const emails = node.match(EMAIL_RE) || [];
      for (const em of emails) {
        if (!ALLOWED_EMAILS.has(em.toLowerCase())) {
          errors.push(`Non-allowlisted email '${em}' found at '${trail}'`);
        }
      }
      return;
    }

    if (Array.isArray(node)) {
      node.forEach((item, idx) => walk(item, null, `${trail}[${idx}]`));
      return;
    }

    if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        walk(v, k, trail ? `${trail}.${k}` : k);
      }
    }
  }

  walk(parsed, null, "$");

  if (errors.length > 0) {
    failed = true;
    for (const msg of errors) {
      console.error(`  FAIL: ${msg}`);
    }
  }
}

if (failed) {
  console.error("Workflow audit FAILED.");
  process.exit(1);
}

console.log(`Workflow audit PASSED (${files.length} files clean).`);
NODE
