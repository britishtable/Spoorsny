# Releasing "a hike has its own line"

This release changes how every hike in the live database is stored. The change (migration `V34`) runs once, by
itself, when the new server starts. It can't be run backwards. So a copy of the database is kept first, and the
change is tried on another copy before the real one.

The order: **the way back, the trial, the server, the site, the phone.** Do it in one sitting, at a quiet time
when nobody is likely to be saving a hike.

Steps marked **Ask before running** need the owner's yes at that moment, each one. A yes to one is not a yes to the
next.

**Where things stand (31 December 2026).** The trial has been rehearsed on one computer with made-up hikes. Nothing
here has been run against Neon, Fly.io or GitHub: the commands for those come from their tools' own help. Where one
answers differently from what is written here, stop and ask.

## Before you start

- The work is merged into `main` on this computer, **not pushed**, and its tests pass, the full browser tests too.
- Docker is running, and `neon`, `fly` and `gh` are signed in (`neon me`, `fly auth whoami`, `gh auth status`).
- On your phone, with the app you have now: open it with signal, and see on the Account page that it has synced.
  Then Settings, **Export my data**, and send the file somewhere that isn't the phone.
- Write down how many hikes and how many routes to follow the phone shows.

Run everything in **Git Bash**, from the repository's folder, in **one window**: later steps use what earlier ones
set. If you close the window, do step 1.1 again.

```sh
cd /c/Users/keega/Documents/KaapSpoor
git status -sb | head -1
ls server/src/main/resources/db/migration | sort -V | tail -1
```

You should see `## main...origin/main [ahead …]` and `V34__hikes_own_their_lines.sql`. If it says `behind`, or
another file is last, stop: this isn't what was tried.

## 1. The way back

### 1.1 Which database is the live one

```sh
host_of() { sed -E 's#^[^@]*@([^/:?]+).*#\1#'; }
export LIVE_HOST="$(neon connection-string production --database-name neondb | host_of)"
echo "$LIVE_HOST"
fly ssh console -a spoorsny-api -C "printenv SPRING_DATASOURCE_URL"
```

**You should see** a name like `ep-something-12345.eu-central-1.aws.neon.tech`, and then the address the server uses,
with the same name in it. The password is in neither.

**If the two names differ, stop.** The trial refuses the live database by this name, so it has to be right. If one
only has `-pooler` in it, that is the same database.

### 1.2 Keep a copy. Ask before running

```sh
neon branches create --name before-hikes-merge --parent production --no-secrets
export WAY_BACK_HOST="$(neon connection-string before-hikes-merge --database-name neondb | host_of)"
echo "$WAY_BACK_HOST"
```

**You should see** the new branch listed, and a name that is **not** the live one. Live is not changed by this.

**If it fails**, nothing has happened yet. A Neon plan allows a number of branches: `neon branches list` shows them.
Don't go on without a way back.

Never run the trial on this branch, and don't give it an expiry date: the server may come to depend on it.

### 1.3 Write down what the server runs now

```sh
fly releases -a spoorsny-api --image | head -4
git rev-parse --short origin/main
```

**Write down** the image of the newest release that worked (`registry.fly.io/spoorsny-api:deployment-…`) and the
commit. Going back needs the image.

## 2. The trial. Ask before running

A second copy, which the trial changes and which is then thrown away. It holds real people's hikes: delete it the
same day.

```sh
neon branches create --name trial-hikes-merge --parent production --no-secrets
export TRIAL_DATABASE_URL="$(neon connection-string trial-hikes-merge --database-name neondb)"
server/scripts/trial-migration.sh
```

It takes a minute or two, prints no password, and refuses the live database, the way back, and any database that
isn't at `V33`.

**You should see** the counts before, the change, the counts after, and:

```
yes  1. no live hike is lost
yes  2. every track is a hike's line, a hike made for it, or a route to follow
yes  3. every moved line has the hide zones it had, and they are where they were
yes  4. the files' bytes are the same
yes  5. no hike has a line and no file

All five checks say yes.
```

Then read the counts, before you say yes to anything more:

- **Live hikes after** = live hikes before, plus those "made for a recording that had none", less the "duplicate
  hikes with nothing in them".
- **Duplicate hikes** are ones an older app made for a recording, beside the hiker's own hike of the same walk. They
  were never listed once both were there. Empty ones are deleted. **One with something in it is kept, and will show
  as a second hike of that walk**, with no line. If that number isn't 0, look at how many and whose before deciding.
- **"It took … ms"** is how long the site's accounts are away on top of the server's start. Fly waits 90 seconds for
  the server to answer. If it took more than 30,000, stop and ask: the server may need longer.

To look at the duplicates themselves, open the Neon console, SQL Editor, and choose the branch
**`before-hikes-merge`** (the trial's copy has already been changed). This only reads. It shows what people wrote
privately, so read no more than you need:

```sql
select h.id, h.notes, h.description, h.review_note,
       (select count(*) from photo p where p.hike_id = h.id and p.deleted_at is null) as photos
from hike h
where h.deleted_at is null and h.track_id = h.id
  and exists (select 1 from hike o where o.user_id = h.user_id and o.track_id = h.id and o.id <> h.id and o.deleted_at is null);
```

It lists every duplicate, the empty ones too. (One can also be kept because of a comment, a reaction or who may see
it, which this doesn't show.)

**If you don't see five times yes:**

| It says | Do this |
|---|---|
| `Refused: …` | Nothing was changed. The line says why. |
| `it stands at V34` | The trial has been run on this copy. `neon branches reset trial-hikes-merge --parent` makes it a fresh one; run it again. |
| `it stands at` anything else | Live isn't what this release was made for. Stop and ask. |
| `The migration failed` | **Don't release.** Keep what it printed. Live is untouched. |
| Any `no` | **Don't release.** Keep the output and the trial branch, so that the reason can be found. |

When it is all yes, delete the copy:

```sh
neon branches delete trial-hikes-merge
unset TRIAL_DATABASE_URL
```

## 3. The server and the site: one push

Pushing `main` starts both, side by side:

- **Deploy server** runs the server's tests, fetches the lists of routes and landmarks **from the live site**, and
  deploys. `V34` runs as the new server starts.
- **Deploy app** runs the app's tests, builds the site and publishes it.

Neither waits for the other, and either may finish first. Both orders are safe, and in between, hikes don't sync:

- **New server, old site or app:** it gets "This version of the app can no longer sync. Update it and nothing is
  lost." An app from before this release shows only that syncing failed. What people log stays on their phone.
- **New site, old server:** the site asks at addresses the old server doesn't have. Syncing fails and is tried again.

So the two must follow each other straight away. Don't push until you have time to see both finish.

### 3.1 Bring the way back up to date. Ask before running

Whatever is saved after this copy is lost if you go back, so make it the last thing before the push.

```sh
neon branches reset before-hikes-merge --parent
```

**You should see** the branch with a new time. It keeps its host. If this fails, the older copy is still there:
either try again or accept that going back loses what was saved since step 1.2.

### 3.2 Push. Ask before running: this deploys the server and publishes the site

```sh
git push origin main
sleep 10
gh run list --branch main --limit 5
```

**You should see** "Deploy server" and "Deploy app" running. Follow each with `gh run watch <its number>`.

### 3.3 When "Deploy server" is green

```sh
curl -s https://api.spoorsny.app/actuator/health
```

**You should see** `{"status":"UP"…}`. Then in the Neon console, SQL Editor, on **`production`**:

```sql
select version, success, execution_time from flyway_schema_history order by installed_rank desc limit 1;
select count(*) filter (where deleted_at is null) as hikes,
       count(*) filter (where deleted_at is null and line is not null) as with_a_line from hike;
```

**You should see** `34`, `true`, and the trial's numbers for "live hikes" and "live hikes with a line", give or take
what people did in between.

**If "Deploy server" is red:**

- **Red before the step `flyctl deploy`:** the old server is still running and live is unchanged. But if the site has
  gone out, nobody syncs until this is right. If it failed fetching a list from the site, wait for "Deploy app" to
  finish and run it again: `gh workflow run server-deploy.yml --ref main`.
- **Red at `flyctl deploy`:** run the first query above. If it says **33**, the change didn't happen and the data is
  as it was: do "Going back", **leaving out its step 2**, because the database doesn't need to move. If it says
  **34**, the data has moved and the server has another fault: `fly logs -a spoorsny-api`, and stop and ask.

### 3.4 When "Deploy app" is green

Open https://spoorsny.app in a **private window**, sign in, and look at Hikes and Routes to follow. A window that was
already open has the old site until it is reloaded.

**If "Deploy app" is red**, the old site is still up and can't sync hikes with the new server. Look at why
(`gh run view <its number> --log-failed`). If it was a passing fault, run it again: `gh run rerun <its number> --failed`.

**Run the server's deploy once more if this release adds routes or landmarks.** The server takes both lists from the
site as it was when the deploy fetched them, so one that ran before the site was published has the older lists
(`server/README.md`, Hosting). Running it again is safe: `V34` is not run twice.

```sh
gh workflow run server-deploy.yml --ref main
```

On 31 December 2026 this work changes neither list, so it isn't needed unless other work goes out with it.

## 4. The phone, straight after. Ask before running

Until it has the new app, the phone can't sync hikes. Plug it in, unlock it, then:

```sh
cd app && npm run android; cd ..
```

**You should see** it installed over the app that is there. **If it fails, never uninstall the app to get round it:**
that deletes the hikes on the phone. `app/android/README.md` has the usual reasons.

Open the app with signal. It moves its own hikes the first time it starts.

**If it says "The update could not be finished"**, the hikes are safe. Tap Try again. If it still can't, tap Export
everything, keep the file, and stop.

## 5. What to look at

On the phone, and then on the site:

- **Hikes** has as many as you wrote down, plus one for each recording that had no hike of its own. Those are private,
  and are named after the recording.
- **Routes to follow** has the imported lines that no hike uses, and any recording that can't be read as a walk.
- Open two old hikes that had a line: the line, distance, climb and time are there.
- Open a hike that you share with its ends hidden, as a friend sees it: the ends are still hidden.
- Change one word in a hike on the phone, and see it on the site.
- Record a few minutes, save it, and see it on the site with its line.
- The Account page says it has synced.

**What will look odd, and is expected:**

- **"Been here" ticks.** A hike that the change made from a recording has no ticks yet for the places it passed. They
  are worked out only when a hike is next saved: change anything in it and they come. **Follow-up:** one run on the
  server that works them out for every hike the change made or gave another line. Nothing does that yet.
- **The same walk twice, for a moment.** An empty duplicate can show beside your own hike until the phone has synced.
  One with something in it stays; delete it if you don't want it.
- **Map pictures** of hikes are drawn again, in the new line colour, as they are next needed.

## Going back

For when hikes are wrong or missing and can't be put right in place. For anything smaller, a fix on top is safer.

**What is lost.** The database goes back to the moment of step 3.1. **Anything anyone wrote to their account after
that is gone from it:** hikes, notes, photos, comments, friends, new accounts, a changed password. A hike made on a
phone stays on that phone, but the phone believes the account has it, and won't send it again until it is changed.
The longer you wait, the more is lost. Decide the same day.

**The site and the phone don't go back.** The new app has already moved what each phone and browser holds, and the old
one can't open that. Leave the new ones. With the old server their hikes don't sync, and nothing on them is lost.

This is read from the code; nobody has tried it.

### 1. Stop the new server from coming back. Ask before running

Any later push that touches `server/` would deploy it again, onto the way back, and change that too.

```sh
gh workflow disable server-deploy.yml
```

### 2. Point the server at the way back. Ask before running

`--stage` matters. Without it Fly restarts the **new** server on the way-back copy at once, which runs `V34` on the
only good copy.

```sh
host_of() { sed -E 's#^[^@]*@([^/:?]+).*#\1#'; }
back="$(neon connection-string before-hikes-merge --database-name neondb)"
fly secrets import -a spoorsny-api --stage <<END
SPRING_DATASOURCE_URL="jdbc:postgresql://$(echo "$back" | host_of)/neondb?sslmode=require"
SPRING_DATASOURCE_USERNAME="$(echo "$back" | sed -E 's#^[^/]*//([^:]+):.*#\1#')"
SPRING_DATASOURCE_PASSWORD="$(echo "$back" | sed -E 's#^[^/]*//[^:]+:([^@]+)@.*#\1#')"
END
fly secrets unset -a spoorsny-api --stage KAAPSPOOR_MEDIA_ENDPOINT
unset back
```

**You should see** that the secrets are staged, and not that machines were updated.

The last secret is the address of the stored files. Without it the server can't tidy up: it would delete the files of
everything added since the copy (`docs/runbooks/backup-and-restore.md`, "After any restore"). Photos and lines can't
be opened or added meanwhile. Before you set it again, copy the files somewhere safe or accept losing them. Its value
is in the Cloudflare dashboard: R2, the bucket `spoorsny-media`, Settings, S3 API, without the bucket's name.

### 3. Run the server from before. Ask before running

With the image you wrote down in step 1.3:

```sh
cd server && fly deploy -a spoorsny-api --ha=false --image registry.fly.io/spoorsny-api:deployment-…; cd ..
curl -s https://api.spoorsny.app/actuator/health
```

**You should see** `{"status":"UP"…}`. In the Neon SQL Editor, on `before-hikes-merge`, the newest `version` in
`flyway_schema_history` must still be `33`.

**If the image is gone**, build the commit you wrote down:

```sh
git worktree add ../spoorsny-before <the commit>
curl -fsSL -o ../spoorsny-before/server/routes-index.json https://spoorsny.app/data/routes-index.json
curl -fsSL -o ../spoorsny-before/server/landmark-index.json https://spoorsny.app/data/landmark-index.json
cd ../spoorsny-before/server && fly deploy --remote-only --ha=false; cd -
```

### 4. Afterwards

- `before-hikes-merge` is now the live database. **Don't delete or reset it.** Keep `production` as it is: it holds
  what was written since, and is where to look for it.
- Accounts deleted since the copy are back. Delete them again: "After any restore" in
  `docs/runbooks/backup-and-restore.md` says how.
- When the fault is mended, start this runbook again from the top, with `before-hikes-merge` in place of `production`,
  another name for the new way back, and `gh workflow enable server-deploy.yml` before the push.

## When it has gone well

Keep the way back for a week or two, then delete it. **By 28 days at the latest:** it holds the data of anyone who
deletes their account in the meantime, and the privacy page promises that is gone within 30.

```sh
neon branches delete before-hikes-merge   # only if you did not go back
```

## The rehearsal

`server/scripts/rehearse-trial.sh` does the trial on this computer alone, on a throwaway database filled with the
cases that the change is tested on. It also proves that the trial refuses what it must, and that each check can say
no. It touches nothing live. Run it again if `V34` or the trial changes.

Last run on 31 December 2026: 32 live hikes became 41 (13 made for recordings, 4 empty duplicates deleted), and all
five checks said yes.
