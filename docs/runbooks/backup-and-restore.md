# Backup and restore

What can be got back if the database or the stored files are lost, and how.

**Where things stand (24 December 2026).** The only copy of the database outside itself is Neon's own history.
The nightly backup below is written and its restore is proven on a local machine, but it isn't running: that
needs the owner (see the end). Nothing copies the tracks and photos.

The privacy page promises that after an account is deleted, "copies in the database's backups are gone within
30 days". Every number here is chosen to keep that promise.

## What Neon gives

The project is `spoorsny` (Postgres 18, Frankfurt; `server/README.md`). From Neon's documentation, read on 24
December 2026 ([history window](https://neon.com/docs/introduction/history-window),
[backups](https://neon.com/docs/manage/backups)):

- **Going back to a moment** ("instant restore"): the branch goes back to any second inside the history window.
  The window is 6 hours at most on the Free plan (and 1 GB of changes); 1 day by default and 7 at most on
  Launch; 1 day by default and 30 at most on Scale. History costs $0.20 a GB-month on the paid plans.
- **Snapshots:** 1 by hand on Free; 100 by hand, and on a schedule, on Launch and Scale.

**To confirm in the Neon console:** which plan the project is on, the history window set, whether any snapshot
or schedule exists, and which branches exist besides production.

What this doesn't cover: a mistake noticed after the window closes; the Neon project or account itself being
deleted or locked; and anything not in Postgres.

**The 30 days also bind Neon's copies.** Keep the window at 29 days or less. A restore leaves the old state
behind as a branch, and a snapshot made by hand stays until someone deletes it: delete both within 28 days.

### Going back to a moment

In the console: Backup & Restore, choose the production branch and a time just before the mistake, look at the
data there first (Time Travel), then restore. Connections drop for a few seconds and the server reconnects by
itself. To look without changing anything, make a branch at that time instead:

```sh
neon branches create --name look-back --parent 2026-12-24T10:00:00Z   # delete it when done
```

Then follow "After any restore" below.

## The nightly backup

`tools/backup/backup.sh`, in the image `tools/backup/Dockerfile` builds. Each run:

1. takes one `pg_dump` (custom format) of the whole database except `neon_auth`, which the server doesn't use;
2. checks the dump can be read;
3. encrypts it with [age](https://age-encryption.org) to a public key, so neither Fly nor Cloudflare, nor
   anyone who gets into them, can read a copy;
4. stores it as `spoorsny-<UTC time>.dump.age`, and checks that it is there;
5. asks for a "still alive" address, if one is set, so that a night that did not run is noticed.

**Where it runs.** A scheduled Fly machine in Frankfurt, in an app of its own. The data then stays in the
European Union, beside the database, as the privacy page says it does. A GitHub Action would be less to set up,
but would unpack everyone's data on a machine in an unknown country. Fly runs a `daily` machine about once a
day at no fixed time, and if the host has no room that day it doesn't run: hence step 5.

**Where copies live.** An R2 bucket of its own, `spoorsny-backup`, made with the European Union jurisdiction,
with a token that reaches that bucket only. Better still in a second Cloudflare account: a copy in the account
that is lost is lost with it.

**How they expire.** A lifecycle rule on the bucket deletes every object after 28 days. Cloudflare says objects
go "typically within 24 hours" of that. The last copy to hold a deleted account is made at most a moment before
the deletion, so it is gone by about day 29.

Set up once (**the owner runs these**; nothing here has been run):

```sh
# 1. The key pair, on the owner's own computer. The private key goes in the password manager and on paper,
#    never on Fly, Cloudflare or GitHub. Without it no copy can be opened.
age-keygen -o spoorsny-backup.key
age-keygen -y spoorsny-backup.key          # prints the public key, age1…

# 2. A role that can read and not write (in the Neon SQL editor, as the owner role).
#    create role backup login password '<a long random one>';
#    grant pg_read_all_data to backup;

# 3. The bucket and its expiry. Use the profile of the account it is to live in. If a command differs from
#    these, `cf schema` says how; the dashboard does both too (R2, Create bucket; Settings, Object lifecycle).
#      bucket spoorsny-backup, jurisdiction eu
#      rule: delete objects 28 days after upload, no prefix
#    Then an R2 API token: Object Read & Write, this bucket only.

# 4. The app, its secrets and the machine.
fly apps create spoorsny-backup
fly secrets set -a spoorsny-backup --stage \
  BACKUP_DATABASE_URL="postgresql://backup:<password>@<unpooled-neon-host>/neondb?sslmode=require" \
  BACKUP_RECIPIENT="age1…" \
  BACKUP_DEST="r2:spoorsny-backup/db" \
  BACKUP_PING_URL="<the check's address>" \
  RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
  RCLONE_CONFIG_R2_ENDPOINT="https://<account-id>.eu.r2.cloudflarestorage.com" \
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="<key id>" RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="<secret>" \
  RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
cd tools/backup
fly machine run . -a spoorsny-backup --region fra --schedule daily --vm-memory 512 --restart no
fly logs -a spoorsny-backup                # "stored spoorsny-… bytes"
```

To confirm on the first run: that the read-only role can dump every schema that isn't `neon_auth` (Neon's
realtime or sign-in may have added others; exclude those too), and that 512 MB is enough.

## Restoring a nightly copy

Into a **new** database, never over the old one, so there is always a way back.

```sh
rclone copy r2:spoorsny-backup/db/spoorsny-<time>.dump.age .
age --decrypt --identity spoorsny-backup.key --output spoorsny.dump spoorsny-<time>.dump.age

# In Neon: create an empty database "restored" in a new project or branch (Postgres 18, Frankfurt).
pg_restore --exit-on-error --no-owner --no-privileges --single-transaction \
  --dbname="postgresql://<owner-role>:<password>@<unpooled-host>/restored?sslmode=require" spoorsny.dump
rm spoorsny.dump
```

`pg_restore` must be version 18 or newer. The image has it:
`docker run --rm -it -v "$PWD:/work" -w /work --entrypoint sh spoorsny-backup`. The role needs
to be allowed to create the `postgis` extension. If the server has moved on since the copy was made, it runs
the missing migrations when it starts.

Then point the server at it (`fly secrets set -a spoorsny-api SPRING_DATASOURCE_URL=…`, which restarts it),
after reading the next section.

## After any restore

1. **Stop the media sweep from deleting files, before the server starts.** Ten minutes after a start,
   `MediaSweep` deletes every stored file older than a day that no row points at. After a restore that is every
   track and photo added since the copy was made. Note the storage address, then unset it, and set it again only
   when the files have been copied somewhere safe, or are known not to matter:
   `fly secrets unset -a spoorsny-api KAAPSPOOR_MEDIA_ENDPOINT`. Without it the sweep does nothing, and tracks
   and photos can't be opened or added.
2. **Delete again the accounts deleted since.** A restored copy brings them back, and the privacy page says they
   are gone. If the old database can still be read, list them there and delete each again in the restored one
   (`select id, deleted_at from app_user where deleted_at > '<time of the copy>'`). If it can't, nothing records
   them: see the gaps below.
3. **Expect a gap for people who synced since.** Their phones keep their own hikes, but a phone asks only for
   changes after the last revision it saw, and the restored numbers are lower. Changes made on another device
   may not reach it until the numbers pass that point. Nobody has tested this.
4. Everyone stays signed in, unless `KAAPSPOOR_JWT_SECRET` changed or their token was renewed after the copy was
   made. Those people sign in again.

## The files: tracks and photos

They live in the R2 bucket `spoorsny-media`. R2 has no versions to go back to
([its S3 API](https://developers.cloudflare.com/r2/api/s3/api/) doesn't implement bucket versioning), so a file
deleted by mistake is gone. People's phones keep the originals of their own photos and the tracks they
recorded; the server's copy is the only one a new phone gets.

A second copy, once wanted, is one more nightly command, to the backup bucket:

```sh
rclone sync media:spoorsny-media r2:spoorsny-backup/media/live \
  --backup-dir "r2:spoorsny-backup/media/gone/$(date -u +%F)"
```

`live` mirrors the bucket, and what was deleted waits in `gone`. The 28-day rule must then cover `db/` and
`media/gone/` and **not** `media/live/`, or the mirror deletes itself. These files aren't encrypted by age. It
needs a read-only token for `spoorsny-media`, and doubles what storage costs ($0.015 a GB-month when this was
written; an account may hold at most 500 MB of photos).

## The drill

`tools/backup/drill.sh` proves the backup and the restore, on one machine, touching nothing live: it starts an
empty PostGIS 18, lets the server's own migrations make the schema, registers someone, adds rows to four
tables, runs the real `backup.sh`, decrypts the copy, restores it into a second empty database, compares every
table row for row, starts the server on the result, and signs in with the old password.

```sh
cd server && ./mvnw -q package -DskipTests && cd ..
tools/backup/drill.sh
```

Last run on 24 December 2026, on `postgis/postgis:18-3.6`, with migrations up to V25. It passed: 201 accounts,
201 hikes, 201 tracks, 201 photos, 402 hidden areas and one sign-in token came back identical, as did the 20
rows of Flyway's history; the server found nothing to migrate; and the old password signed in.

Run it again when Postgres's version changes. Every three months, do it with a real copy: "Restoring a nightly
copy" above, into a throwaway database on your own computer, then delete the database and the decrypted file.

## Gaps

- Nothing outside the database records which accounts were deleted, so a restore from a nightly copy can bring
  one back. A small fix: have the nightly job also keep a list of deleted account ids, without the 28-day rule.
  An id with nothing left behind it says nothing about anyone.
- The files have no second copy.
- How the app's sync behaves after the server goes back in time is reasoned here, not tested.

## What only the owner can do

- Look at the Neon project's plan and history window, and choose them. The Free plan's 6 hours is too short to
  notice a mistake in; Launch at 7 days fits the promise.
- Make the age key and keep the private half safe in two places.
- Make the backup bucket (ideally in a second Cloudflare account), its 28-day rule and its token.
- Make the read-only database role.
- Make the `spoorsny-backup` Fly app, its secrets and its scheduled machine, and an account with a "still alive"
  checker (healthchecks.io, for one) that emails when a night is missed.
- Decide whether the files get a second copy.
- Cost: a few cents a month for the machine and the database copies at today's size, plus Neon's plan.
