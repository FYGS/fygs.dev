# Backups to Cloudflare R2 (run on the VPS, copied here for history)

Installed in `/opt/fygs-backup/` (root only, mode 700). Cron: `/etc/cron.d/fygs-backup`.

| Time (UTC) | Script | What |
|---|---|---|
| 03:00 | Coolify | local `pg_dump` of `fygs_v2`, 2 copies kept on the server (no upload) |
| 03:30 | `backup-db.sh` | `pg_dump -Fc` of `fygs_v2`, encrypted client-side, `crypt:db/`, 30 days |
| 03:40 | `backup-s3.sh` | buckets `fygs-videos` and `fygs-images` mirrored to `crypt:s3-data/current/`, replaced files in `archive/<date>/` for 30 days |
| 06:00 | `check-backups.sh` | mails `contact@fygs.dev` if a job has not succeeded in 26 h, or Coolify's local dump is stale |

A failing job mails the last lines of its output (Resend, from `noreply@fygs.dev`).

Encryption: rclone `crypt` (names and content) over `r2:<bucket>/enc`. R2 also encrypts at rest on its side. The two
secrets (`R2_CRYPT_PASSWORD`, `R2_CRYPT_SALT`) are in `~/.config/fygs-dev/r2-backup-crypt.env` on the owner's machine and
(obscured) in `/opt/fygs-backup/rclone.env`; keep a copy in the password manager: without them the backups are unreadable.

Restore: `rclone cat crypt:db/<file>.dump | pg_restore -d <empty db> --no-owner`; files: `rclone copy crypt:s3-data/current/<bucket> <dir>`.
Secrets file `rclone.env` and `notify.env` hold the R2, S3 and Resend keys and are not in this folder.
Blind spot: if the VPS or its cron is down, nothing alerts; an outside heartbeat (for example healthchecks.io) would cover it.
