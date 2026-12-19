# tiles.spoorsny.app

The published map archives: the R2 bucket `spoorsny-tiles` (Student Trove account, cf profile
`studenttrove`), public only at `tiles.spoorsny.app`. Its r2.dev address is off. Set up 2026-12-19:

    P="--profile studenttrove"; ZONE=$(cf zones list $P | jq -r '.[] | select(.name=="spoorsny.app").id')
    cf rulesets account-rulesets create $P -z $ZONE --kind zone --phase http_request_cache_settings --name "Map tiles cache" --rules @cache-rule.json
    cf rulesets account-rulesets create $P -z $ZONE --kind zone --phase http_response_headers_transform --name "Map tiles headers" --rules @header-rule.json
    cf r2 buckets create $P --name spoorsny-tiles --location-hint weur
    cf r2 buckets cors update spoorsny-tiles $P --rules @cors.json
    cf r2 buckets domains custom create spoorsny-tiles $P --domain tiles.spoorsny.app --enabled true --min-tls 1.2 --zone-id $ZONE

Both rules are the only ones in their phase today. Add to a ruleset later; creating it again fails.

- **Why errors are never cached:** a file asked for before it is uploaded would stay missing for a year.
- **Why the access header is a rule and not only CORS:** a copy cached from a request with no `Origin`
  (a phone's download) is served to browsers too, and would lack it.
- Names carry the start of the file's sha256, so a changed map is a new address and nothing is ever
  purged. `npm run tiles:publish` (in `app/`) uploads; it never overwrites or deletes.
