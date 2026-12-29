#!/usr/bin/env bash
# Secret & hygiene audit for exported n8n workflow JSON files.
# Fails if any workflow contains secrets, non-local production URLs, or real email addresses
# outside the synthetic RFC 2606 allowlist (@lendloop.example, @example.com).
set -euo pipefail

WORKFLOW_DIR="${1:-n8n/workflows}"

if [ ! -d "$WORKFLOW_DIR" ]; then
  echo "ERROR: Workflow directory '$WORKFLOW_DIR' not found."
  exit 1
fi

shopt -s nullglob
files=("$WORKFLOW_DIR"/*.json)
if [ ${#files[@]} -eq 0 ]; then
  echo "ERROR: No workflow JSON files found in '$WORKFLOW_DIR'."
  exit 1
fi

status=0
for f in "${files[@]}"; do
  echo "Auditing $f..."

  # 1. Long hex secrets (32+ hex chars) — exclude n8n UUIDs (which have hyphens) and standard node IDs
  if grep -En '"[^"]*[0-9a-fA-F]{40,}[^"]*"' "$f" | grep -Ev '"(id|versionId|instanceId|webhookId)"' >/dev/null; then
    echo "  FAIL: Possible long hex secret found in $f"
    status=1
  fi

  # 2. Obvious secret keys or Clerk/Convex/Railway tokens
  if grep -En '(pk_test_|pk_live_|sk_test_|sk_live_|prod:|dev:|whsec_|re_[A-Za-z0-9]{20,}|discord\.com/api/webhooks|hooks\.slack\.com)' "$f" >/dev/null; then
    echo "  FAIL: Provider key or real webhook URL found in $f"
    status=1
  fi

  # 3. Non-local deployed URLs (convex.site, convex.cloud, up.railway.app, vercel.app, n8n.cloud)
  if grep -En 'https?://[^"]*\.(convex\.site|convex\.cloud|up\.railway\.app|vercel\.app|n8n\.cloud|trycloudflare\.com|ngrok)' "$f" >/dev/null; then
    echo "  FAIL: Deployed/tunnel URL found in exported workflow $f (must be localhost/host.docker.internal placeholder)"
    status=1
  fi

  # 4. Plaintext HMAC secret field (Crypto v1 style)
  if grep -En '"secret"\s*:\s*"[^"]+"' "$f" >/dev/null; then
    echo "  FAIL: Plaintext secret parameter found in $f (must use n8n Crypto credentials)"
    status=1
  fi

  # 5. Email addresses outside RFC 2606 placeholders (@lendloop.example, @example.com)
  emails=$(grep -Eo '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' "$f" | sort -u || true)
  for em in $emails; do
    if [[ ! "$em" =~ @(lendloop\.example|example\.com)$ ]]; then
      echo "  FAIL: Non-placeholder email '$em' found in $f"
      status=1
    fi
  done

  # 6. Validate valid JSON
  if ! node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "$f"; then
    echo "  FAIL: Invalid JSON in $f"
    status=1
  fi
done

if [ "$status" -ne 0 ]; then
  echo "Workflow audit FAILED."
  exit 1
fi

echo "Workflow audit PASSED (${#files[@]} files clean)."
