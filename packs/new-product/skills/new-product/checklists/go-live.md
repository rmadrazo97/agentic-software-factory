# Go-live checklist

A human gate. People do the items marked (person); a run may check the items marked (run) and report what it found, but changes nothing outside a pull request. The founder signs off last.

## Accounts and keys
- [ ] (person) Each bought service's own go-live checklist is complete: auth, payments, email and the rest.
- [ ] (person) Live keys are entered in the host's secret store by a person. No run sees them.
- [ ] (person) Vendor spend caps and billing alerts are on, within the pitch's monthly hosting ceiling or a new ceiling the founder approved.

## Domain
- [ ] (person) The domain is set, DNS points at the platform, and TLS is valid.

## Data
- [ ] (person) The database is on a paid plan with point-in-time recovery or managed backups.
- [ ] (person) One restore to a new instance has been tested, and its date and duration are written in `HANDOVER.md`.

## Code
- [ ] (run) No keys in code: the code, history and build output hold no live key, token or password.
- [ ] (run) Webhook handlers are idempotent: a repeated event changes nothing a second time.
- [ ] (run) Every bought service's API version is pinned in code or config, not left to the account default.
- [ ] (run) The baseline checklist is met, with evidence in spec 2's pull requests.

## Launch
- [ ] (person) A person merges the pull request that removes the access gate, the `noindex` header and the "not launched" banner.
- [ ] (person) The founder signs off that the product is launched.
