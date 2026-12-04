#!/bin/bash
# Encrypted pg_dump (custom format) of the production database to R2, 30 days kept.
set -euo pipefail
. /opt/fygs-backup/lib.sh
job() {
  C=4beedbxmriijxxeli5oypill; U=$(docker exec $C printenv POSTGRES_USER); TS=$(date -u +%Y%m%dT%H%M%SZ)
  docker exec $C pg_dump -U "$U" -d fygs_v2 -Fc --no-owner | rclone_ rcat "crypt:db/fygs_v2-$TS.dump" --s3-no-check-bucket
  SIZE=$(rclone_ size "crypt:db/fygs_v2-$TS.dump" --json --s3-no-check-bucket | sed -E 's/.*"bytes":([0-9]+).*/\1/')
  [ "${SIZE:-0}" -gt 20000 ] || { echo "dump suspiciously small: $SIZE bytes"; return 1; }
  rclone_ delete "crypt:db" --min-age 30d --s3-no-check-bucket || true
  echo "db backup OK $TS ($SIZE bytes encrypted)"
}
run_job db job
