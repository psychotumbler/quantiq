#!/usr/bin/env bash
# Precompute the Intel page for /api/intel (see src/nlp/precomputed.ts).
# Fetches a fresh sweep from the live site and force-pushes it as intel.json
# to the orphan branch intel-live. Skips empty or failed sweeps.
set -euo pipefail
base="${BASE_URL:-https://quantiq-kappa.vercel.app}"
tmp="$(mktemp -d)"
curl -s --max-time 90 -o "$tmp/intel.json" "$base/api/intel?fresh=1"
python3 - "$tmp/intel.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
data = d.get("data") or {}
n = (data.get("stats") or {}).get("uniqueHeadlines", 0)
if not d.get("success") or n == 0 or data.get("sampleData"):
    sys.exit(f"refusing to publish: success={d.get('success')} headlines={n}")
json.dump(data, open(sys.argv[1], "w"), separators=(",", ":"))
print("sweep ok:", n, "headlines,", len(data.get("articles") or []), "articles, generated", data.get("generatedAt"))
PY
cd "$tmp"
git init -q -b intel-live
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
# Like the data branch: tell Vercel not to build this branch (it holds only
# data, so a preview build fails and emails the owner on every publish).
printf '{\n  "git": { "deploymentEnabled": false }\n}\n' > vercel.json
git add intel.json vercel.json
git commit -q -m "intel: precomputed sweep $(date -u +%Y-%m-%dT%H:%MZ)"
git push -q -f "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" intel-live
echo "published intel-live"
