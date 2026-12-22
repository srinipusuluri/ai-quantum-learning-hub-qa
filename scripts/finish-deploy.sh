#!/usr/bin/env bash
# Finishes the Vercel rollout. Run from anywhere:  bash scripts/finish-deploy.sh
# The token is typed hidden, never printed, never written to a file.
set -euo pipefail
cd "$(dirname "$0")/.."
URL="libsql://qa-portal-psraohclt.aws-us-east-1.turso.io"
SITE="https://ai-quantum-learning-hub.vercel.app"

echo "1/6 Checking Vercel login + link..."
npx vercel whoami >/dev/null || { echo "Not logged in: run 'npx vercel login' first."; exit 1; }
grep -q ai-quantum-learning-hub .vercel/project.json || { echo "Not linked: run 'npx vercel link' first."; exit 1; }

read -r -s -p "2/6 Paste your Turso token for qa-portal (hidden), then Enter: " TOKEN; echo
TOKEN="$(printf '%s' "$TOKEN" | tr -d '[:space:]"'"'")"
[ -n "$TOKEN" ] || { echo "Empty token."; exit 1; }

echo "3/6 Testing the token against Turso..."
HTTP=$(curl -s -o /tmp/turso_check.json -w "%{http_code}" -X POST "https://${URL#libsql://}/v2/pipeline" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"requests":[{"type":"execute","stmt":{"sql":"select 1"}},{"type":"close"}]}')
rm -f /tmp/turso_check.json
if [ "$HTTP" != "200" ]; then
  echo "Turso rejected the token (HTTP $HTTP). Create a new FULL-ACCESS token from the qa-portal database page and rerun."; exit 1
fi
echo "   token OK."

echo "4/6 Saving to Vercel (Production)..."
npx vercel env rm TURSO_AUTH_TOKEN production --yes >/dev/null 2>&1 || true
npx vercel env rm TURSO_DATABASE_URL production --yes >/dev/null 2>&1 || true
printf '%s' "$TOKEN" | npx vercel env add TURSO_AUTH_TOKEN production --sensitive >/dev/null
printf '%s' "$URL"   | npx vercel env add TURSO_DATABASE_URL production --sensitive >/dev/null
echo "   saved."

read -r -p "5/6 Copy your local products to Turso? (a=all incl. 4 placeholder samples, r=real only, n=none) [r]: " C
C="${C:-r}"
if [ "$C" != "n" ]; then
  SKIP=0; [ "$C" = "r" ] && SKIP=1
  TURSO_DATABASE_URL="$URL" TURSO_AUTH_TOKEN="$TOKEN" SKIP_SAMPLES=$SKIP node scripts/push-catalog.js
fi

read -r -p "6/6 Redeploy to PRODUCTION now ($SITE)? [y/N]: " Y
if [ "$Y" = "y" ] || [ "$Y" = "Y" ]; then
  npx vercel --prod --yes | tail -3
  sleep 4
  for p in / /api/config /api/products /api/catalogue; do
    printf '%s  ' "$p"; curl -s -o /dev/null -w "%{http_code}\n" "$SITE$p"
  done
  echo "Done. Admin panel: $SITE/#/admin"
else
  echo "Skipped deploy. Run: npx vercel --prod --yes"
fi
unset TOKEN
