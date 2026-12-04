#!/bin/bash
# Encrypted copy of the fygs-s3 buckets to R2. `sync` mirrors the current state; replaced or deleted files go to archive/<date>/ for 30 days.
set -euo pipefail
. /opt/fygs-backup/lib.sh
job() {
  DAY=$(date -u +%Y%m%d)
  for pair in media:fygs-videos images:fygs-images; do
    r=${pair%%:*}; b=${pair##*:}
    rclone_ sync "$r:$b" "crypt:s3-data/current/$b" --backup-dir "crypt:s3-data/archive/$DAY/$b" --s3-no-check-bucket --stats-one-line -v
    rclone_ check "$r:$b" "crypt:s3-data/current/$b" --one-way --s3-no-check-bucket
  done
  rclone_ delete "crypt:s3-data/archive" --min-age 30d --s3-no-check-bucket || true
  echo "s3-data backup OK $DAY"
}
run_job s3 job
