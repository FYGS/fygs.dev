#!/bin/bash
# Daily dead-man check: mails when a job did not succeed in the last 26 h (failed, never ran, cron stopped) or Coolify's local dump is stale.
. /opt/fygs-backup/lib.sh
now=$(date +%s); bad=""
for j in db s3; do
  t=$(cat "$STATE/last-ok-$j" 2>/dev/null || echo 0)
  [ $((now - t)) -lt 93600 ] || bad="$bad\n- $j: last success $( [ "$t" = 0 ] && echo never || date -u -d @$t +%FT%TZ)"
done
newest=$(find /data/coolify/backups/databases -name '*.gz' -mmin -1560 2>/dev/null | head -1)
[ -n "$newest" ] || bad="$bad\n- Coolify local dump of fygs-prod-db: nothing in the last 26 h"
if [ -n "$bad" ]; then notify "[fygs] backup check: PROBLEM" "$(printf "Backups not fresh on $(hostname):$bad")"; echo "PROBLEM:$bad"; exit 1; fi
echo "backups fresh"
