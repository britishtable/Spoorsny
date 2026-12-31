# Spoorsny server

Spring Boot 3.5 / Java 21 API backed by PostgreSQL with PostGIS. It serves `/api/v1/**`. The OpenAPI
spec's committed snapshot is `openapi.json`; the live spec at `/v3/api-docs` and Swagger UI are served only
with the `dev` profile (`SPRING_PROFILES_ACTIVE=dev`), never in production.

## Configuration

Set these as environment variables in production. Spring's relaxed binding maps each one to the
property in brackets. Both the spellings shown (`KAAPSPOOR_JWT_SECRET` and `KAAPSPOOR_JWTSECRET`)
bind; the table uses the underscore form.

| Variable | Property | Required | Notes |
| --- | --- | --- | --- |
| `KAAPSPOOR_JWT_SECRET` | `kaapspoor.jwt-secret` | yes | Base64 of at least 32 random bytes (e.g. `openssl rand -base64 48`). Signs access tokens with HS256. Startup fails if it is shorter. Changing it invalidates every access token, though refresh tokens survive. |
| `SPRING_DATASOURCE_URL` | `spring.datasource.url` | yes | e.g. `jdbc:postgresql://host:5432/kaapspoor` |
| `SPRING_DATASOURCE_USERNAME` | `spring.datasource.username` | yes | See the database role note below. |
| `SPRING_DATASOURCE_PASSWORD` | `spring.datasource.password` | yes | |
| `KAAPSPOOR_OIDC_GOOGLE_AUDIENCES` | `kaapspoor.oidc.google.audiences` | for Google sign-in | Comma-separated Google OAuth client ids (web, Android, iOS). Unset or empty rejects every Google token. |
| `KAAPSPOOR_OIDC_APPLE_AUDIENCES` | `kaapspoor.oidc.apple.audiences` | for Apple sign-in | Comma-separated Apple Services ID / bundle ids. Unset or empty rejects every Apple token. |
| `KAAPSPOOR_ROUTES_INDEX` | `kaapspoor.routes-index` | no | Path to the app's `build/data/routes-index.json`. When set, the `route` table is upserted from it at startup, and routes missing from it are retired. An empty index fails startup rather than retiring everything. The index must come from a build that includes `graded` (run `npm run build:data`); an older one logs a warning and every route reads as ungraded. |
| `KAAPSPOOR_LANDMARK_INDEX` | `kaapspoor.landmark-index` | no | Path to the app's `build/data/landmark-index.json`: the landmarks a hiker can tick ("Been here"). When set, the `landmark` table is upserted from it at startup, and landmarks missing from it are retired (never deleted: people's visits point at them). An empty index fails startup. Unset, nothing is loaded and no place can be ticked. |
| `KAAPSPOOR_MAIL_RESEND_API_KEY` | `kaapspoor.mail.resend-api-key` | for password reset | A Resend API key allowed to send from the `kaapspoor.mail.from` address (default `Spoorsny <no-reply@spoorsny.app>`, so `spoorsny.app` must be a verified domain in Resend). Unset, no email can be sent: a reset request still answers 204 and the failure is logged. |
| `KAAPSPOOR_WEB_BASE_URL` | `kaapspoor.web-base-url` | no | Where emailed links point. Defaults to `https://spoorsny.app`. |
| `KAAPSPOOR_API_BASE_URL` | `kaapspoor.api-base-url` | no | Where this server is reached. Links to other people's photos lead back to it. Defaults to `https://api.spoorsny.app`, and to `http://localhost:8080` with the `dev` profile; set it for a local server without that profile, or friends' photos won't load. |
| `KAAPSPOOR_SENTRY_DSN` | `kaapspoor.sentry.dsn` | no | Turns on error reports; see below. Unset, nothing is sent. |
| `KAAPSPOOR_MET_USER_AGENT` | `kaapspoor.met.user-agent` | no | The User-Agent sent to MET Norway for the forecast; their terms require the app's name and a contact. Defaults to `Spoorsny/1.0 https://spoorsny.app`. The contact must be a project address, never a personal email. |
| `KAAPSPOOR_MET_BASE_URL` | `kaapspoor.met.base-url` | no | MET Norway's Locationforecast `complete` endpoint. The default is in `application.yml` and does not normally need changing. |
| `KAAPSPOOR_CORS_ALLOWED_ORIGINS` | `kaapspoor.cors.allowed-origins` | no | Comma-separated origins. Overrides the default in `application.yml`: the dev server, GitHub Pages and the Capacitor origins. |
| `KAAPSPOOR_PREMIUM_MODE` | `kaapspoor.premium.mode` | no | `OFF` (the default: nobody has Premium), `TESTERS` (only closed testers and admins may buy) or `ON`. |
| `KAAPSPOOR_PREMIUM_REVENUECAT_API_KEY` | `kaapspoor.premium.revenuecat.api-key` | for buying in the app | RevenueCat's secret API key. With this or the next one unset, buying in the app is not available. See `docs/premium-setup-play.md`. |
| `KAAPSPOOR_PREMIUM_REVENUECAT_WEBHOOK_SECRET` | `kaapspoor.premium.revenuecat.webhook-secret` | for buying in the app | Exactly what RevenueCat is told to send as the `Authorization` header to `/api/v1/billing/revenuecat`. |
| `KAAPSPOOR_PREMIUM_TESTER_OFFER_UNTIL` | `kaapspoor.premium.tester-offer-until` | no | When the closed testers' price stops being offered to a tester who never took it, e.g. `2027-06-01T00:00:00Z` (30 days after launch). Unset, it stays open. |

The issuer and JWKS URLs for Google and Apple have defaults in `application.yml` and do not normally
need changing.

### Error reports

With `KAAPSPOOR_SENTRY_DSN` set, whatever the server logs as an error goes to Sentry: every unhandled exception
(a 500) and every scheduled job that failed, at most 20 an hour. A report holds the exception, where in the code
it was, and its message with everything personal replaced (`errors/Scrub.java`). Nothing about the request is
collected: no address, URL, header, cookie, body or user. Warnings aren't sent, and an email that could not be
sent is a warning. Nor is a server that can't start: Fly's failed health check shows that.

To turn it on, the owner creates a project in Sentry (platform Java, in the **EU region**, separate from the
app's so that each has its own alerts) and copies its DSN:

```sh
fly secrets set -a spoorsny-api KAAPSPOOR_SENTRY_DSN="https://<key>@<org>.ingest.de.sentry.io/<project>"
```

A DSN outside the EU region is refused with a warning in the log, because the privacy page says reports are
stored in the European Union. `fly secrets unset -a spoorsny-api KAAPSPOOR_SENTRY_DSN` turns it off.

### Other people's photos and pictures

An owner's links to their photos lead straight to storage. Anyone else's lead to this server, which hands the
file on (`photo/PhotoLinks.java`): storage sends `Last-Modified`, the second the photo was uploaded, and can't be
told not to. At most 16 files pass through at once.

A link works for up to an hour, and stops sooner if the person it was made for may no longer see the photo: it
carries that person's id, sealed, and the server asks again each time the link is opened. Profile pictures work the
same way (`account/PictureLinks.java`). Changing `KAAPSPOOR_JWT_SECRET` ends every link.

### Sessions

A refresh token works for 60 days. A daily job (`auth/RefreshTokenPrune.java`) deletes a session's tokens once
the newest has been expired for 30 days, all together, because a spent token of a live session is how a stolen
one is noticed.

### Rate limits

Sign-in, registration, password reset, refresh, emailed-link confirmation and invite redemption are
limited per client address (Fly's `Fly-Client-IP`; an IPv6 address counts by its /64) and, where there is
one, per account; the numbers are in `web/RateLimits.java`. A sign-in try counts against the account before
the password is checked, and a right password gives it back; ten wrong ones lock the account for 15 minutes
and point to "Forgot password". They are counted in memory, at most 100,000 counters (the least recently used
is forgotten), which is right for the single Fly machine: a second machine would need the counts in a shared
store. `kaapspoor.rate-limits.enabled=false` turns them off.

### Moderation

When someone reports a person or a review, the server emails it to the address in
`kaapspoor.moderation.report-to` (environment variable `KAAPSPOOR_MODERATION_REPORT_TO`, default
`developer@studenttrove.co.za`). Sending uses the same Resend settings as password reset.

Reports are also listed on the website at `/admin`, where an admin can hide or dismiss them. To make
someone an admin, run this against the database:

```sql
update app_user set role = 'ADMIN' where email = '<their email>';
```

They then sign out and in again, so their new token carries the role.

### Database role

Flyway runs the migrations at startup. `V1__postgis.sql` runs `CREATE EXTENSION IF NOT EXISTS postgis`,
so on first start the datasource role must be allowed to `CREATE EXTENSION postgis` (a superuser,
or the managed provider's equivalent role). The alternative is to have an administrator create the
extension in the database beforehand, after which the statement is a no-op and the application role
needs no extra privilege.

## Hikes and routes to follow

A walk is one record: a row of `hike`, which has its own line (`line`, its figures, and `file_id` for the file with
all its points). `own_route` holds the lines no hike owns, the routes to follow, seen only by their owner. The app syncs
the two at `/api/v2/hikes` and `/api/v2/routes`. The addresses from before, `/api/v1/hikes` and `/api/v1/tracks`,
answer 410 and tell the app to update. Files in storage are still under `tracks/<user>/<file_id>.json.gz`.

## Hosting

The server runs on Fly.io (app `spoorsny-api`, Frankfurt, one 512 MB machine; `fly.toml`) against a
Neon Postgres database in the same city. `Dockerfile` builds the image; `.github/workflows/server-deploy.yml`
tests and deploys it when `server/**` changes on `main`. Measured locally with a 512 MB limit: started in
8 seconds and held about 300 MB.

Live since 2026-12-19 at `https://api.spoorsny.app` (also `https://spoorsny-api.fly.dev`). The steps below are done and are kept for rebuilding it. DNS for `spoorsny.app` is in the `studenttrove` Cloudflare profile (`cf --profile studenttrove`); the `api` records are DNS-only, not proxied, so Fly's certificate can renew.

Set up once:

1. **Neon:** done 2026-12-19. Project `spoorsny` (`hidden-resonance-03900468`, AWS Frankfurt, Postgres 18),
   database `neondb`, PostGIS switched on, migrations V1 to V6 applied and the routes loaded by a local run
   of the image. The repo is linked with `neon init`; the connection details are in the git-ignored
   `.env.local` at the repo root. The server takes the **unpooled** one (`DATABASE_URL_UNPOOLED`): Flyway's
   migrations need a real session. Flyway warns that Postgres 18 is newer than it has been tested with; the tests
   run on 18 too, and every migration passes there.
   `neon.ts` lists services the project has switched on (Neon's own sign-in, a bucket, realtime); the
   server uses none of them, only Postgres.
2. **Fly:** `fly apps create spoorsny-api`, then

   ```sh
   fly secrets set -a spoorsny-api \
     KAAPSPOOR_JWT_SECRET="$(openssl rand -base64 48 | tr -d '\r\n')" \
     SPRING_DATASOURCE_URL="jdbc:postgresql://<neon-host>/neondb?sslmode=require" \
     SPRING_DATASOURCE_USERNAME="<neon-role>" \
     SPRING_DATASOURCE_PASSWORD="<neon-password>"
   ```

   On Windows `openssl` ends its output with a carriage return; left in, the server refuses the
   secret at start ("Illegal base64 character d").
3. **GitHub:** `fly tokens create deploy -a spoorsny-api`, saved as the repository secret `FLY_API_TOKEN`.
4. **Address:** `fly certs add api.spoorsny.app -a spoorsny-api`, and the DNS record it asks for.

The image carries `routes-index.json`, the routes the live site lists (the workflow fetches
`https://spoorsny.app/data/routes-index.json`; for a local build copy `app/build/data/routes-index.json`
beside the `Dockerfile`). New routes reach the server at its next deploy.

It carries `landmark-index.json` in the same way: the landmarks a hiker can tick, which the site
publishes at `https://spoorsny.app/data/landmark-index.json` (locally,
`app/build/data/landmark-index.json`). **The site must be live before the server is deployed.** The
workflow fetches both files from the live site, so a server deployed before the site that lists a
new landmark would not know it, and one deployed before the site publishes the file at all fails
at the fetch. If the "Deploy server" run started before the site's deploy finished, run it again.

## Backups

`docs/runbooks/backup-and-restore.md`: what Neon keeps, the nightly backup (written, not yet running), how to
restore, and a drill to prove it.

## Running the app against a local server

Start the server (see Configuration), then create `app/.env.local` with:

```
VITE_API_BASE_URL=http://localhost:8080
```

and run `npm run dev` in `app/`. Without this variable the app has no accounts (the GitHub Pages build sets nothing).
The default CORS allow-list already includes the dev origin (`http://localhost:5173`).

## Running the tests

Needs JDK 21 and a running Docker daemon. Testcontainers starts `postgis/postgis:18-3.6` containers: Postgres 18, as in
production. When Neon's major version changes, change `TestcontainersConfig` with it.

```sh
./mvnw verify
```

If a newer JDK is first on `PATH`, point `JAVA_HOME` at a JDK 21 for the command.

### When the API changes

`OpenApiSnapshotTest` fails when the live spec differs from `openapi.json`. Regenerate the snapshot
and the app's typed client together:

```sh
./mvnw test -Dtest=OpenApiSnapshotTest -Dopenapi.update=true
cd ../app && npm run gen:api
```

CI checks both: the server workflow fails if `app/src/lib/api/schema.d.ts` differs from what
`npm run gen:api` produces, or if the app no longer type-checks against it.
