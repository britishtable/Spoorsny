# Media bucket (tracks, later photos)

Private R2 bucket `spoorsny-media` in the `studenttrove` Cloudflare account
(account id `43c603ff0146a123041c3ac85586d3dd`), location hint `weur`, default jurisdiction.
No public access and no custom domain: every read and write goes through a URL the server signs.

- S3 endpoint: `https://43c603ff0146a123041c3ac85586d3dd.r2.cloudflarestorage.com`
- Keys: `tracks/<userId>/<trackId>.json.gz` (photos come in plan 3)
- CORS: `cors.json` here. Apply with
  `cf r2 buckets cors update spoorsny-media --profile studenttrove --rules @tools/media/cors.json`
  and check with `cf r2 buckets cors get spoorsny-media --profile studenttrove`.

## Access key

The `studenttrove` cf profile cannot create API tokens, so the key is made in the dashboard:
R2 → Manage API tokens → Create Account API token → permission **Object Read & Write**,
**Apply to specific buckets only: spoorsny-media**. Copy the Access Key ID and Secret Access Key into
`C:\Users\keega\.kaapspoor\media.env`:

```
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
```

Then set the Fly secrets (flyctl at `C:\Users\keega\.fly\bin\flyctl.exe`):

```
flyctl secrets set -a spoorsny-api --stage \
  KAAPSPOOR_MEDIA_ENDPOINT=https://43c603ff0146a123041c3ac85586d3dd.r2.cloudflarestorage.com \
  KAAPSPOOR_MEDIA_ACCESS_KEY_ID=... KAAPSPOOR_MEDIA_SECRET_ACCESS_KEY=...
```

`--stage` keeps the running server as it is; the secrets take effect with the next deploy.

To rotate: make a new token, set the secrets, deploy, then delete the old token.

## Checks done

2026-12-21: bucket created (`weur`), CORS set and read back, key made in the dashboard (bucket-scoped,
Object Read & Write), Fly secrets staged. A live round trip with `R2MediaStore` against the real bucket
passed: signed PUT (no checksum parameters in the URL) → 200, `head` size matches, `list` finds it,
signed GET returns the bytes, `delete` then `head` empty. Not yet checked: a browser PUT from the
app's origins (first real sync from the phone or site).
