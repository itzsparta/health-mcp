#!/usr/bin/env bash
# Rattrapage de l'historique par lots de 5 jours (limite de 50 sous-requêtes par exécution).
# Usage : MCP_PASSWORD=... ./scripts/backfill.sh https://health-mcp.<sous-domaine>.workers.dev 90
set -euo pipefail
BASE="$1"
TOTAL="${2:-90}"
END=$(date -u +%F)
for ((done_days = 0; done_days < TOTAL; done_days += 5)); do
  echo "Lot se terminant le $END"
  RES=$(curl -sS --fail-with-body -X POST "$BASE/admin/sync" \
    -H "Authorization: Bearer $MCP_PASSWORD" \
    -H "Content-Type: application/json" \
    -d "{\"end\":\"$END\",\"days\":5}")
  echo "$RES"
  if grep -qE '"status": ?"(rate_limited|auth_expired|error)"' <<<"$RES"; then
    echo "Arrêt : statut non ok. Reprendre plus tard en mettant END=$END dans le script." >&2
    exit 1
  fi
  END=$(date -u -d "$END -5 days" +%F)
  sleep 20 # ménage le compte Garmin
done
