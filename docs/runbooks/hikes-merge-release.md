# Releasing "a hike has its own line"

This release changes how every hike in the live database is stored. The change is two migrations: `V34` gives a hike
its own line, and `V35` makes room for where the hike starts and ends on it. They run once, by themselves, when the new
server starts. They can't be run backwards. So a copy of the database is kept first, and the change is tried on another
copy before the real one.

The order: **the way back, the trial, the server, the site, the phone.** The server goes first and is looked at before
the site follows. The site and the Android build go out after the server, the same day: the new site and the new app
ask the server for hikes in a way that the server that is there now doesn't have (it answers 404), so they couldn't sync
until it is replaced; and once it is, the old site and the old app can't sync hikes until they are. Do it in one sitting, at a quiet time when nobody is likely to be saving a hike.

Everything that changes something outside this computer is marked **Ask before running**, and needs the owner's yes at
that moment. A yes to one is not a yes to the next, nor to the same command a second time. What isn't marked only reads.

**Where things stand (2 January 2027).** The trial has been rehearsed on one computer with made-up hikes. Nothing
here has been run against Neon, Fly.io or GitHub: the commands for those come from their tools' own help. Where one
answers differently from what is written here, stop and ask.

**Not proven yet:**

- Neither `V34` nor `V35` has been run on live data, nor on a copy of it. The trial in step 2 is the first time.
- A phone or browser with the new version joins a hike that "ended earlier" split from its recording, once, after it has
  synced. That has been tested with made-up hikes only, and not seen on a real phone. Step 6 says what to look at.
- On real devices: a moved end as a friend sees it, a deletion or share that isn't carried out because another device
  has given the hike a line since, and a line held back because the hike was shared on another device. "For a person with
  a phone, before release", under step 6, lists what only a phone in the hand can show.
- What the trial's script says when a migration fails: the rehearsal has none that does.
- "Going back", all of it, and in it, emptying a branch that another was made from.

## Before you start

- The work is merged into `main` on this computer, **not pushed**, and its tests pass, the full browser tests too.
- Docker is running, a JDK of version 21 or newer is installed (`java -version`), and `neon`, `fly` and `gh` are signed in (`neon me`, `fly auth whoami`, `gh auth status`).
- On your phone, with the app you have now: open it with signal, and see on the Account page that it has synced.
  Then Settings, **Export my data**, and send the file somewhere that isn't the phone.
- Write down how many hikes and how many routes to follow the phone shows.

Run everything in **Git Bash**, from the repository's folder, in **one window**: later steps use names that earlier ones
set. Whenever you open a new window, run the block "In a new window" at the end of step 1.2 first.

```sh
cd /c/Users/keega/Documents/KaapSpoor
git fetch origin
git status -sb | head -1
ls server/src/main/resources/db/migration | sort -V | tail -1
```

You should see `## main...origin/main [ahead …]` and `V35__a_hike_has_a_part_of_its_recording.sql`. If it says `behind`, or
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
with the same name in it. The first never has the password. The second has none if the secret was set as
`server/README.md` describes, with the password in a secret of its own; if you do see one there, don't copy that line
anywhere.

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

**In a new window**, at any later step, run this first:

```sh
cd /c/Users/keega/Documents/KaapSpoor
host_of() { sed -E 's#^[^@]*@([^/:?]+).*#\1#'; }
export LIVE_HOST="$(neon connection-string production --database-name neondb | host_of)"
export WAY_BACK_HOST="$(neon connection-string before-hikes-merge --database-name neondb | host_of)"
echo "live: $LIVE_HOST   way back: $WAY_BACK_HOST"
```

Both must be there, and differ.

### 1.3 Write down what the server runs now

```sh
fly releases -a spoorsny-api --image | head -4
git fetch origin
git rev-parse --short origin/main
```

**Write down** the image of the newest release that worked (`registry.fly.io/spoorsny-api:deployment-…`) and the
commit. Going back needs the image.

## 2. The trial. Ask before running

A second copy, which the trial changes and which is then thrown away. It holds real people's hikes: delete it the
same day, whatever the trial said. Only if it said no, and you want to look at why, may it stay, and then for as short
a time as that takes: write down that it is there, and delete it before anything else is done with this release. The yes
to this step covers making, resetting and deleting `trial-hikes-merge`, and no other branch.

First see that none is left from an earlier try: `neon branches list` must not show `trial-hikes-merge`. If it does,
delete it (`neon branches delete trial-hikes-merge`): a new one can't be made under the same name, and the old one is
not a fresh copy of live.

```sh
neon branches create --name trial-hikes-merge --parent production --no-secrets
export TRIAL_DATABASE_URL="$(neon connection-string trial-hikes-merge --database-name neondb)"
server/scripts/trial-migration.sh
```

It takes a minute or two, prints no password, and refuses the live database, the way back, and any database that
isn't at `V33`. If it prints "Note: WAY_BACK_HOST is not set", stop it with Ctrl+C and run the block "In a new window"
in step 1.2: without that it can't tell the way back from the trial's copy.

**You should see** the counts before, the change, the counts after, and:

```
yes  1. no live hike is lost, and each still says what it said
yes  2. every track is its own hike's line, a hike made for it, or a route to follow
yes  3. every moved line has the hide zones it had, and they are where they were
yes  4. the files' sizes recorded in the database are the same
yes  5. no hike has a line and no file
yes  6. every moved line has its times, distance, climb and moving time
yes  7. no hike has a mark yet: V35 only made room for them

All seven checks say yes.
```

Check 4 compares the sizes recorded in the database; the files themselves aren't touched or looked at. In check 6, a hike
that already had better measured figures of its own keeps those instead of the track's, as intended. In check 7, a mark is where
a hiker has moved the start or end of a hike: none can have, before the new app is out.

Then read the counts, before you say yes to anything more:

- **Live hikes before** must not be 0, and should be about what you expect for everyone with an account. All seven checks
  say yes to a database with no hikes in it, too.
- **Live hikes after** = live hikes before, plus those "made for a recording that had none", less the "duplicate
  hikes with nothing in them".
- **Duplicate hikes** are ones an older app made for a recording, beside the hiker's own hike of the same walk. They
  were never listed once both were there. Empty ones are deleted. **One with something in it is kept, and will show
  as a second hike of that walk**, with no line. If that number isn't 0, look at how many and whose before deciding.
- **"Shared hikes that would show others a line they do not show now"** (in the counts before). These lost the link
  to their recording, and the change gives it back. **If this is not 0, stop and ask: those hikes' lines would become
  visible to the people they are shared with.** The privacy policy says of this release "Who can see them hasn't
  changed", which would then not be true.
- **"Hikes with better figures of their own that lack a climb or moving time"** (in the counts before). The change
  fills the gap from the track, and so does the phone's own move, so nothing is lost and check 6 proves it. The count
  is for information: how many hikes get a figure from their old recording. It needs no decision.
- **"Private hikes that their owner's phone will join to their recording"** (in the counts after). "Ended earlier" made
  two hikes of one walk. The owner's phone or browser, whichever syncs first with the new version, makes them one again,
  with its line, and it stays private.
- **"Shared hikes that stay split from their recording, because a join would show their line"** (in the counts after). The
  phone or browser leaves these as two hikes, and the line stays private in the one made for the recording.
- **Those two counts are for information, and neither needs a yes:** nothing is shown to anyone by either. They are an
  estimate, and mostly too high. The database can't see everything that the phone or browser looks at, such as the
  points on it, changes it has still to send, or that it knows a hike had a line once. Where several hikes or recordings
  overlap, it also takes each only once. But they can be too low as well: hikes that are not on the account yet, or were
  made after the copy, are not counted.
- **"It took … ms"** (both migrations together) is how long the site's accounts are away on top of the server's start. Fly waits 90 seconds for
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

**If you don't see seven times yes:**

| It says | Do this |
|---|---|
| `Refused: …` | Nothing was changed. The line says why. |
| `it stands at V35`, or `V34` | The trial has been run on this copy, to the end or part of the way. `neon branches reset trial-hikes-merge --parent` makes it a fresh one; run it again. **If the fresh copy still says `V34`, live itself is at 34: stop and ask.** The script can't try a mended `V35` from there; "Carry on forward" in step 3.4 says how to. |
| `it stands at` anything else | Live isn't what this release was made for. Stop and ask. |
| `The migration failed` | **Don't release.** Keep what it printed: it says how far the copy got. Live is untouched. |
| Any `no` | **Don't release.** Keep the output. The trial branch is still deleted the same day, as step 2 says at its top, unless you want to look at it for the reason: then keep it only for that, and delete it as soon as you have. |

When it is all yes, delete the copy:

```sh
neon branches delete trial-hikes-merge
unset TRIAL_DATABASE_URL
```

## 3. The server

Pushing `main` would normally start two things side by side: **Deploy server** and **Deploy app**, which publishes the
site. Here the site is held back, so that the server can be looked at first.

**From here until each has the new version, the old site and the old app don't sync, and not only hikes.** The server
tells them "This version of the app can no longer sync. Update it and nothing is lost."; an app from before this release
shows only that syncing failed.

- A device with a hike, or a change to one, still to be sent **sends nothing at all**: not its reports, photos or
  "Been here" ticks either, as each sync stops at that hike.
- One with no hike waiting still sends reports, photos and ticks, but not notes on routes.
- Either way it **receives nothing** from the account until it is updated.

What people write stays on their own device, waiting, and nothing is lost. The site is updated by step 4, but an
Android phone only when it gets the new app. **So the new Android build follows the server the same day**, to every phone
that has the app, not only yours. Don't start until you have time to see step 5 through.

### 3.1 Hold the site back. Ask before running

```sh
gh workflow disable deploy.yml
gh run list --workflow deploy.yml --limit 5
```

**You should see** no run that is `in_progress` or `queued`: turning it off doesn't stop one already going. If there is
one, wait until it ends (`gh run watch <its number>`).

**From here until step 4, no push publishes the site.** If you stop, read "If you stop part-way" below.

### 3.2 Bring the way back up to date. Ask before running

Whatever is saved after this copy is lost if you go back, so make it the last thing before the push.

```sh
neon branches reset before-hikes-merge --parent
```

**You should see** the branch with a new time. It keeps its host. If this fails, the older copy is still there:
either try again or accept that going back loses what was saved since step 1.2.

### 3.3 Push. Ask before running: this deploys the server

```sh
git push origin main
sleep 10
gh run list --branch main --limit 5
```

**You should see** "Deploy server" running, and **no** new "Deploy app". Follow it with `gh run watch <its number>`. It
runs the server's tests, fetches the lists of routes and landmarks from the live site, and deploys. `V34` and `V35` run as the
new server starts.

If "Deploy app" is running too, it wasn't held back: `gh run cancel <its number>` (**ask before running**), and go on.

### 3.4 Look at it, before the site

When "Deploy server" is green:

```sh
curl -s https://api.spoorsny.app/actuator/health
```

**You should see** `{"status":"UP"…}`. Then in the Neon console, SQL Editor, on **`production`**:

```sql
select version, success, execution_time from flyway_schema_history order by installed_rank desc limit 1;
select count(*) filter (where deleted_at is null) as hikes,
       count(*) filter (where deleted_at is null and line is not null) as with_a_line from hike;
select count(*) from hike where part_moved_at is not null;
```

**You should see** `35`, `true`, and the trial's numbers for "live hikes" and "live hikes with a line", give or take
what people did in between. The last says how many hikes have had their start or end moved: `0` now, as no new app has
been out to move one, and `1` after the try in step 6. If the numbers are far off, don't go on to the site: this is the cheapest moment to go back.

**If "Deploy server" is red:**

- **Red before the step `flyctl deploy`:** the old server is still running, live is unchanged and everyone still syncs.
  Look at why (`gh run view <its number> --log-failed`). If it was a passing fault, run it again. **Ask before running:**
  `gh workflow run server-deploy.yml --ref main`.
- **Red at `flyctl deploy`:** don't trust the version yet. The new server may still be starting, or part-way through
  the change, and the database says 33 until `V34` is finished, and 34 until `V35` is.
  1. Keep what it said: `fly logs -a spoorsny-api --no-tail`.
  2. Do **steps 1 and 2 of "Going back"**. They stop another deploy, and take the new server down.
  3. Wait a minute, then run the first query above again, on **`production`**.
  4. If it says **33**, the change didn't happen, and can't any more. The data is as it was and doesn't need to move:
     do **steps 6 and 7 of "Going back"**, and leave out 3, 4 and 5.
  5. If it says **34** or **35**, the data has moved and the server has another fault. (At 34, `V35` has still to run: it
     does when a new server starts.) **Stop and ask.** There are two choices, and
     no accounts until one is made:
     - **Carry on forward**, if the counts above are right and the fault is a small one: mend it, and deploy the new server again. Nothing
       is lost. If it stands at 34 and `V35` itself had to be mended, try that first. A copy of live is at 34, and the trial
       starts only from 33, so make the trial's branch from the way back, which is at 33. If `neon branches list` still
       shows a `trial-hikes-merge` from before, delete that first (`neon branches delete trial-hikes-merge`, **ask before
       running**). Then (**ask before running**):
       `neon branches create --name trial-hikes-merge --parent before-hikes-merge --no-secrets`. Then go on with step 2
       from its second command. Two questions follow, each asked when it comes:
       1. **Ask before running:** `gh workflow enable server-deploy.yml`
       2. **Ask before running, as this deploys the server:** the push with the mended code, or, if nothing in the code
          changed, `gh workflow run server-deploy.yml --ref main`

       Fly may make two machines where there are none, and this server is meant for one: if `fly machine list -a spoorsny-api`
       shows two, `fly scale count 1 -a spoorsny-api` (**ask before running**).
     - **Go back in full:** go on from step 3 of "Going back". What was saved since step 3.2 is lost.

### If you stop part-way

A workflow that is left disabled fails silently: later pushes simply publish nothing.

| You stopped | Do this |
|---|---|
| After 3.1, before the push | Turn the site's workflow on again. **Ask before running:** `gh workflow enable deploy.yml` |
| After the push, with the server not right yet | Leave `deploy.yml` off for now: `main` holds the new site, and any push would publish it. It goes on again in step 4. |
| After step 1 of "Going back" | `server-deploy.yml` is off. Leave it off while `main` holds the release that failed, and `deploy.yml` too **if the site had not gone out**. If you had done step 4, `deploy.yml` is on, and stays on. Step 7 of "Going back" says when each goes on again. |
| After 3.4, with the server right | Don't stop here: nobody can sync hikes until step 4 is done. |

Write down which are off, `deploy.yml` (the site), `server-deploy.yml` (the server) or both. `gh workflow list --all` shows it.

## 4. The site, straight after. Ask before running: this publishes it

```sh
gh workflow enable deploy.yml
gh workflow run deploy.yml --ref main
sleep 10
gh run list --workflow deploy.yml --limit 3
```

**You should see** a "Deploy app" run. Follow it with `gh run watch <its number>`. It runs the app's tests, builds the
site and publishes it.

When it is green, open https://spoorsny.app in a **private window**, sign in, and look at Hikes and Routes to follow. A
window that was already open has the old site until it is reloaded.

**Signing in there can already join your split hikes**, before the phone has the new app: whichever phone or browser syncs
first with the new version does it. What step 6 says of joined hikes is then true from here on.

**If it is red**, the old site is still up and can't sync hikes. Look at why (`gh run view <its number> --log-failed`).
If it was a passing fault, run it again. **Ask before running, as this publishes the site:**
`gh run rerun <its number> --failed`.

**The lists of routes and landmarks.** The server takes both from the live site at the moment it is deployed. Because it
goes first here, it has the lists of the old site. This release changes neither: on 2 January 2027 nothing that makes
them (`data/`, `tools/tiles/regions.json`, `app/scripts/transform.ts` and the files whose code it uses) differed between
`origin/main` and this work. If other work that adds routes or landmarks goes out with it, deploy the server once more when the site
is up (`server/README.md`, Hosting). Neither `V34` nor `V35` is run twice. **Ask before running:**

```sh
gh workflow run server-deploy.yml --ref main
```

## 5. The phone, straight after. Ask before running

Until it has the new app, a phone receives nothing from the account, and with a hike waiting it sends nothing either (step 3).
This installs it on your phone. As far as we know, only you have the Android app. Check before release. Anyone else who has
an older build must be given the new one the same day, by whatever way you use. Plug your phone in, unlock it, then:

```sh
(cd app && npm run android)
```

**You should see** it installed over the app that is there. **If it fails, never uninstall the app to get round it:**
that deletes the hikes on the phone. `app/android/README.md` has the usual reasons.

Open the app with signal. It moves its own hikes the first time it starts.

**If it says "The update could not be finished"**, the hikes are safe. Tap Try again. If it still can't, tap Export
everything, keep the file, and stop.

## 6. What to look at

On the phone, and then on the site:

- **Hikes** has as many as you wrote down, plus one for each recording that had no hike of its own. Those are private,
  and are named after the recording. Once the phone or the
  site has synced, one that was joined to your own hike is gone again, unless it holds a photo, a description or a
  review that could not be carried over ("Also what you may see", below).
- A private hike that you ended earlier than its recording, if you have one: after the phone or the site has synced it is one hike,
  with its line, and the line ends where you ended the hike. One that you had shared is still two hikes, and a friend
  sees no line on it.
- On the phone, open a hike you recorded and share with a friend, tap **Move start or end**, move its end and save. Once it has
  synced, look at it on the site as that friend: the line has the new end. (With its ends hidden, it stops short of that.)
- Tap **Move start or end** on it again: the whole recording is still there, past the end you set. Put it back if it
  was only a try.
- A photo on that hike that you took after the end you set (before you put it back): you and the friend both still
  see the photo, and for neither of you does it have a place on the map. A photo taken between the start and the end
  keeps its place for both of you.
- **Routes to follow** has the imported lines that no hike uses, and any recording that can't be read as a walk.
- Open two old hikes that had a line: the line, distance, climb and time are there.
- Open a hike that you share with its ends hidden, as a friend sees it: the ends are still hidden.
- Change one word in a hike on the phone, and see it on the site.
- Record a few minutes, save it, and see it on the site with its line.
- The Account page says it has synced.

**What you may see, and should not try out:**

A phone or browser that hasn't heard that another one joined a hike to its recording still shows that hike with no line. If
you happen to delete or share it there in that time, that isn't carried out, and after the next sync the hike says why.
In the Android app:

- "This hike wasn't deleted, because another of your phones has given it a line since: deleting it again deletes both."
- "This hike wasn't shared, because another of your phones has given it a line since: sharing it again shows its line too."

The website says "devices" where the app says "phones". Each has an **OK** button, which puts it away. The phone or
browser that made the join never shows the first of them for the join's own work: it is only for a deletion that you
asked for yourself.

**Don't try this on a hike you want to keep.** The app syncs when it opens with signal, and may have heard of the join before
you tap. Then it is an ordinary deletion, and the hike, its line and its recording are gone for good; or an ordinary share,
and its line is shown. A hike made for the purpose won't do, as only old "ended earlier" splits are joined.

To try it safely would take a second phone with the new app and the split hike on it, offline from before the join until
after the tap, and an export made first. It is not part of this release.

**Also what you may see:**

- A third sentence on a hike, where one phone or browser joined it to its recording while you shared it on another:
  "This hike's line wasn't sent, because the hike has been shared from another of your phones since: sharing it again shows its line too."
  ("devices" on the website.) It stays for as long as the line is held back, on the Hikes list, on the hike's own page
  and where you change who sees the hike. The button beside it, **Share its line**, sends the line to the people the
  hike is shared with. If that fails it says "Couldn't share its line. Try again." Making the hike just yours instead
  lets the line go by itself, as there is then nobody to hold it back from: the sentence goes once that has synced.
  Changing the hike from Friends to Everyone, or back, does not send the line. While it is held back there is no
  **Move start or end** button, and the page says: "Share its line, or make the hike just yours, before moving its start or end."
- The hike that was made for a recording, still there after the join, private and with no line. That is where it holds
  a photo, a description or a review that could not be carried over to your own hike: because your own hike is not
  private, or has words of its own in that place. They are kept apart in it so that nobody else is shown them. You can
  delete it, but what is in it goes too, photos included.
- "This hike's line wasn't sent, because the part you kept on this phone and the part kept on another of your phones
  don't overlap: move its start or end so that they do." ("device" on the website.) Only on a hike that has the
  recording of another hike, where the two were cut to parts with nothing in common. **Not yet said:** where the start
  and end of ONE hike were moved on two phones to parts with nothing in common, the move on the phone that syncs second
  is dropped without a word, and the hike goes back to the other phone's part. A known limit of this release.

**For a person with a phone, before release.** What no test on a computer shows:

1. Drag the End handle from its default place with gesture navigation on: does Android take it as Back? The same for
   Start on a recording with no heights.
2. Back with the form open: it closes the form, and not the page.
3. The form and the sentences above at 320 px wide and at 200% text, in light and dark; the five quiet buttons under
   the hike.
4. The handles on the map and on the graph in the dark scheme, and both on a there-and-back walk.
5. TalkBack: the form's first sentence is read when it opens; the sliders read time and distance; "Friends will see
   the longer line." is read once; whether one of the sentences above, arriving after a sync, is read at all.
6. A recording made where no terrain is downloaded: the form's climb and graph against the page's.
7. How finely a handle can be put on the map on a long hike; the map in the form cannot be zoomed.
8. The forgotten-hike journey on a real recording: "It ended at", the sheet's sentence, then moving the end later.
9. Two phones: each of the three sentences on the Hikes list and on the hike's page, and the held-line one where who
   sees the hike is changed.
10. A recording that ends with a rest: dragging End to the right edge of the graph makes the hike the whole again.

**The privacy page's date.** `app/src/routes/privacy/+page.svelte` says it was last updated on 1 January 2027, and its
Changes entry for moving a hike's start and end carries the same date. Set `UPDATED` there to the day of the release
before the site is published (step 4), and the date in `app/src/routes/privacy/privacy.test.ts` with it.

**What will look odd, and is expected:**

- **"Been here" ticks.** A hike that the change made from a recording has no ticks yet for the places it passed. They
  are worked out only when a hike is next saved: change anything in it and they come. **Follow-up:** one run on the
  server that works them out for every hike the change made or gave another line. Nothing does that yet.
- **The same walk twice, for a moment.** An empty duplicate can show beside your own hike until the phone has synced.
  One with something in it stays; delete it if you don't want it.
- **Map pictures** of hikes are drawn again, in the new line colour, as they are next needed.

## Going back

For when hikes are wrong or missing and can't be put right in place. For anything smaller, a fix on top is safer.
None of this has been tried: it is read from the code and the tools' help. Decide the same day, as every hour adds to
what is lost.

### What is lost

**If the site has not gone out yet (before step 4)**, the old site and the old app go on as before, once the old server is
back. Only what reached accounts between step 3.2 and now is gone. Leave the site's workflow off.

**If the site or the phone has the new version**, all of this is true:

- **The accounts go back to the moment of step 3.2.** Everything written to them since is gone from them: hikes, notes,
  photos, comments, friends, new accounts, a changed password. A hike made on a phone stays on that phone, but the phone
  believes that the account has it, and won't send it again until it is changed.
- **The site and the phone can't go back.** The new version has already moved what each device holds, and the old one
  can't open that. Leave the new one on them.
- **Updated phones and browsers can't finish a sync at all until a mended release is out.** That is everything, not only
  hikes. Each sync stops when it asks the old server for hikes, before it fetches routes to follow, "Been here" ticks,
  photos or notes on routes. If a hike is waiting to be sent it stops even sooner, before sending ticks and photos too.
  What is on the device stays there and can be used.
- **Changes from another device may be missed, even after the mended release.** Each device remembers how far it had read,
  and the restored account's numbers are lower than that. Nobody has tested this: "After any restore", item 3, in
  `docs/runbooks/backup-and-restore.md`.
- **A photo or a line that someone deleted since the copy comes back as a record without its file.** The file was deleted
  from storage at the time, and storage has no copy. It shows as something that can't be opened.

### 1. Stop the new server from being deployed again. Ask before running

Any later push that touches `server/` would put it back, onto the way back, and change that too.

```sh
gh workflow disable server-deploy.yml
gh run list --workflow server-deploy.yml --limit 5
```

**You should see** no run that is `in_progress` or `queued`: turning it off doesn't stop one already going. If there is
one, wait until it ends before you go on.

### 2. Take the new server down. Ask before running

From here until step 6 there are no accounts at all; the maps and routes still work.

```sh
fly scale count 0 -a spoorsny-api --yes
fly machine list -a spoorsny-api
```

**You should see** no machines. This removes the machine rather than only stopping it, because Fly starts a stopped one
again at the next request (`fly.toml`, `auto_start_machines`), and the new server must not start once the address
points at the way back: it would run `V34` and `V35` on it. Nothing is stored on the machine, and step 6 makes a new one.

**If one is still listed, stop.** Don't do step 4 while it is there.

### 3. Copy the way back. Ask before running

It is the only good copy, and the server is about to write to it. First look: in the Neon SQL Editor, on
**`before-hikes-merge`**:

```sql
select max(version::int) from flyway_schema_history where success;
```

**It must say `33`.** If it says `34` or `35`, that copy has been changed: stop and ask, and touch nothing more. Neon's own history
may still reach back to before the change (`docs/runbooks/backup-and-restore.md`, "Going back to a moment"), for as little
as 6 hours.

```sh
neon branches create --name before-hikes-merge-2 --parent before-hikes-merge --no-secrets
neon branches list
```

**You should see** both. If it can't be made, stop: don't point the server at the only copy.

### 4. Point the server at the way back. Ask before running

`--stage` saves the address without starting anything. Nothing is sent if any part of the address is missing.

```sh
way_back=before-hikes-merge
host_of() { sed -E 's#^[^@]*@([^/:?]+).*#\1#'; }
back="$(neon connection-string "$way_back" --database-name neondb)"
address='^postgres(ql)?://([^:/@]+):([^:/@]+)@([^:/@?]+)/neondb'
if [[ "$back" =~ $address ]]; then
  fly secrets import -a spoorsny-api --stage <<END
SPRING_DATASOURCE_URL="jdbc:postgresql://${BASH_REMATCH[4]}/neondb?sslmode=require"
SPRING_DATASOURCE_USERNAME="${BASH_REMATCH[2]}"
SPRING_DATASOURCE_PASSWORD="${BASH_REMATCH[3]}"
END
  echo "Pointed at ${BASH_REMATCH[4]}"
else
  echo "STOP: Neon gave no address for $way_back. Nothing was changed."
fi
unset back
```

**You should see** that the secrets are staged, and "Pointed at" with the way back's name, not the live one. If it says
`STOP`, or `fly` gave an error, don't go on.

### 5. Keep the server from tidying up. Ask before running

```sh
fly secrets unset -a spoorsny-api --stage KAAPSPOOR_MEDIA_ENDPOINT
```

This secret is the address of the stored files. Without it the server can't tidy up: it would delete the files of
everything added since the copy (`docs/runbooks/backup-and-restore.md`, "After any restore"). Photos and lines can't
be opened or added meanwhile.

**Setting it again, later, is a step of its own. Ask before running:** it restarts the live server, and ten minutes
later the tidying up starts and deletes those files for good. Copy them somewhere safe first, or accept losing them. The
value is in the Cloudflare dashboard: R2, the bucket `spoorsny-media`, Settings, S3 API, without the bucket's name.

```sh
fly secrets set -a spoorsny-api KAAPSPOOR_MEDIA_ENDPOINT="<the value>"
```

### 6. Run the server from before. Ask before running

With the image you wrote down in step 1.3. Check it against your note first: the new one would change the copy.

```sh
(cd server && fly deploy -a spoorsny-api --ha=false --image registry.fly.io/spoorsny-api:deployment-…)
curl -s https://api.spoorsny.app/actuator/health
```

**You should see** `{"status":"UP"…}`. Then run step 3's query again: on `before-hikes-merge` if you did steps 3 and 4,
on `production` if you came straight here from step 3.4.

- **`33`:** the old server is running on the data from before. Go to step 7.
- **`34` or `35`, and you came straight here from step 3.4:** `production` has been changed after all, and no second copy was
  made. Do step 2 again, and stop and ask: the choices are the two in step 3.4.
- **`34` or `35`, and you did steps 3 and 4:** the new server was started, and has changed this copy. `before-hikes-merge-2` is
  still good:
  1. Do step 2 again, so that nothing is running.
  2. Find out which image was wrong: `fly releases -a spoorsny-api --image`. The right one is older than this release.
  3. Copy the good one, as in step 3: `neon branches create --name before-hikes-merge-3 --parent before-hikes-merge-2 --no-secrets`
     (**ask before running**).
  4. Do step 4 again with `way_back=before-hikes-merge-2`, and then this step with the right image. From then on
     `before-hikes-merge-2` is the live database and `before-hikes-merge-3` the spare copy. `before-hikes-merge` is
     spoiled; step 7 says what becomes of it.

**If the image is gone**, build the commit you wrote down. **Ask before running:** this is another deploy to the live
server, and needs a yes of its own.

```sh
git worktree add ../spoorsny-before <the commit>
curl -fsSL -o ../spoorsny-before/server/routes-index.json https://spoorsny.app/data/routes-index.json
curl -fsSL -o ../spoorsny-before/server/landmark-index.json https://spoorsny.app/data/landmark-index.json
cd ../spoorsny-before/server && fly deploy --remote-only --ha=false; cd -
```

### 7. Afterwards

**Write down which branch the server uses now.** It is the live database: don't delete, reset or empty it.

| How you got here | Live | Spare copy | No longer used |
|---|---|---|---|
| Straight from step 3.4, at 33 | `production` | `before-hikes-merge` | |
| Steps 3 and 4 | `before-hikes-merge` | `before-hikes-merge-2` | `production` |
| Steps 3 and 4, and then the copy read 34 or 35 | `before-hikes-merge-2` | `before-hikes-merge-3` | `production`, `before-hikes-merge` |

**The workflows.** `server-deploy.yml` is off, and `deploy.yml` too if the site had not gone out. Leave them so while
`main` holds the release that failed. If the site had gone out, `deploy.yml` is on, and stays on. When the fault is mended, start this runbook again from the top, with the live
branch's name in place of `production` and another name for the new way back. Turn `server-deploy.yml` on just before the
push in step 3.3 (**ask before running:** `gh workflow enable server-deploy.yml`). Step 4 turns the site's on.

**The stored files.** If you did step 5, `KAAPSPOOR_MEDIA_ENDPOINT` is still unset: nobody can open or add a photo or a
line until it is set again. Step 5 says what to do first, and has the command, which asks first.

**Deleted accounts. Ask before running.** If the database moved, accounts deleted since the copy are back. Delete them
again: "After any restore", item 2, in `docs/runbooks/backup-and-restore.md` says how. The list of them is only in
`production`, so **finish this before `production` is emptied** below.

**The other branches: within 21 days of going back.** They hold people's data, and the privacy page promises that a
deleted account is gone from every copy within 30 days. Until then keep `production` as it is: it holds what was written
after the copy, and is the place to look for it.

The 21 days are enough only if Neon's history window is **9 days or less**, because its history keeps what is removed for
that long. Look in the Neon console: the project, Settings, the history window (also called instant restore). If it is
longer, either set it to 9 days or less there (**ask before changing it:** it also shortens how far back the live database
can go), or finish in 30 days less the window. With a window of 29 days or more, only shortening it keeps the promise.

#### The check that goes with every removal

`neon` deletes at once and asks nothing, so a wrong name could delete the live database. Remove branches and databases
only through this, which looks up the address of the very name it is given and refuses the one the server uses. Paste it
into the window; by itself it does nothing.

```sh
remove_old() (  # remove_old branch <name>, or remove_old database <name>
  what="$1" target="$2"
  host_in() { tr -d '\r' | sed -nE 's#^.*postgres(ql)?://([^/@]*@)?([^/:?,@]+)[:/?].*$#\3#p' | tr 'A-Z' 'a-z' | sed -E 's/^([^.]*)-pooler\./\1./'; }
  stop() { echo "STOP: $*. Nothing was removed."; exit 1; }
  case "$what" in branch | database) ;; *) stop "say branch or database first" ;; esac
  [ -n "$target" ] || stop "no branch was named"
  live="$(fly ssh console -a spoorsny-api -C "printenv SPRING_DATASOURCE_URL" | host_in)"
  old="$(neon connection-string "$target" --database-name neondb | host_in)"
  echo "the server uses: $live"
  echo "$target is:      $old"
  [ -n "$live" ] || stop "the server's address could not be read"
  [ -n "$old" ] || stop "the address of $target could not be read"
  [ "$(printf '%s\n' "$live" "$old" | wc -l)" -eq 2 ] || stop "more than one address was read"
  [ "$live" != "$old" ] || stop "$target is the live database"
  if [ "$what" = branch ]; then neon branches delete "$target"; else neon databases delete neondb --branch "$target"; fi
)
```

#### The spare copy. Ask before running

Its name is in the table above.

```sh
remove_old branch <the spare copy>
```

**You should see** two different addresses, and then the deleted branch. If it says `STOP`, nothing was removed: find out
why before trying again.

#### The branches no longer used

Neon doesn't delete a branch that another was made from ([its documentation](https://neon.com/docs/manage/branches)), and
the live one was made from these. So they are emptied instead: their database is removed, and the branch stays.

**This has never been tried.** The live database is a child of the branch being emptied. It should have a copy of its own
that this doesn't touch, but nothing tested here shows what Neon does to a child. So try it first on two branches that
don't matter.

**The try-out. Ask before running:** it makes two Neon branches. They hold real people's data, so finish it the same day.

```sh
neon branches create --name empty-trial-parent --parent <the live branch> --no-secrets
neon branches create --name empty-trial-child --parent empty-trial-parent --no-secrets
```

In the Neon SQL Editor, on **`empty-trial-child`**, run this and write down the three numbers:

```sql
select (select count(*) from app_user) as people, (select count(*) from hike) as hikes, (select count(*) from photo) as photos;
```

Then empty its parent (the yes to the try-out covers this, for this name only):

```sh
remove_old database empty-trial-parent
```

**You should see** two different addresses and the deleted database. Then:

- On `empty-trial-child`, the same query gives **the same three numbers**. Reload the page first. Look again after ten
  minutes, when the branch has gone to sleep and has to start afresh.
- `neon databases list --branch empty-trial-parent` no longer shows `neondb`.

**If the child gives an error or other numbers, stop: don't empty the real ones**, and ask. The live database was not part
of this.

Delete both, the child first (the same yes covers these two names):

```sh
neon branches delete empty-trial-child
neon branches delete empty-trial-parent
```

**The real ones. Ask before running, for each:** what was written after the copy is then gone for good. Only when:

- the try-out went as it should;
- the deleted accounts have been deleted again;
- nobody still needs to look anything up in `production`.

First run the query above on **the live branch**, and write down the numbers. Then:

```sh
remove_old database <the branch no longer used>
```

**Straight after**, check that the live database is still whole:

```sh
curl -s https://api.spoorsny.app/actuator/health
```

**You should see** `{"status":"UP"…}`, and the same numbers from the query on the live branch, give or take what people did
in between. Open a hike with a line on the site, too. **If anything is wrong, don't empty another branch.** Stop and ask:
Neon's own history of the live branch may still reach back to before this ("Going back to a moment" in
`docs/runbooks/backup-and-restore.md`).

## When it has gone well

Check that both workflows are on: `gh workflow list --all`.

Keep the way back for a week or two, then delete it. **By 28 days at the latest:** it holds the data of anyone who
deletes their account in the meantime, and the privacy page promises that is gone within 30.

**Ask before running: this removes the way back for good.** Only if you did not go back; otherwise it may be the live
database, and step 7 of "Going back" says what to delete.

```sh
neon branches delete before-hikes-merge
```

## The rehearsal

`server/scripts/rehearse-trial.sh` does the trial on this computer alone, on a throwaway database filled with the
cases that the change is tested on. It also proves that the trial refuses what it must, and that each check can say
no. It touches nothing live. Run it again if `V34`, `V35` or the trial changes.

Last run on 2 January 2027, after the last fixes, and it ended with "The rehearsal went as it should.": 37 live hikes became 49 (16 made for recordings, 4 empty duplicates deleted), and all seven
checks said yes. It counted 6 private hikes that a phone would join and 1 shared hike that stays split, as it should.
