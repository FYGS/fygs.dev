# Shared by the fygs backup scripts. Everything written to R2 goes through the `crypt` remote (client-side
# encryption: names and content), the key never leaves this server and the owner's password manager.
ENVF=/opt/fygs-backup/rclone.env
STATE=/var/lib/fygs-backup
rc() { docker run --rm -i --network host --env-file "$ENVF" "$@" ; }
rclone_() { docker run --rm -i --network host --env-file "$ENVF" rclone/rclone:1.68 "$@"; }
notify() { # $1 subject, $2 body
  KEY=$(grep '^RESEND_KEY=' /opt/fygs-backup/notify.env | cut -d= -f2-)
  S=$(printf '%s' "$1" | sed 's/"/\\"/g'); T=$(printf '%s' "$2" | sed 's/\/\\/g; s/"/\\"/g' | tr '\n' ' ' | cut -c1-1500)
  curl -s -m 20 -o /dev/null -X POST https://api.resend.com/emails -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
    -d "{\"from\":\"FYGS Ops <noreply@fygs.dev>\",\"to\":[\"contact@fygs.dev\"],\"subject\":\"$S\",\"text\":\"$T\"}" || true
}
# Run a job; on failure mail the last lines of its output, on success write a marker the daily check reads.
run_job() { # $1 name, rest: command
  name=$1; shift; out=$(mktemp)
  if "$@" >"$out" 2>&1; then date +%s > "$STATE/last-ok-$name"; cat "$out"; rm -f "$out"
  else code=$?; cat "$out"; notify "[fygs] backup FAILED: $name (exit $code)" "$(hostname) $(date -u +%FT%TZ): $(tail -n 8 "$out")"; rm -f "$out"; exit $code; fi
}
