# 06. Security

> **In short**
> - **You get:** what protects you on your machine (runs boxed in one VM, people merge, no secrets in chat), and the three agentic-defence parts of v0.8.
> - **The one command:** none locally; each v0.8 part has its own switch below.
> - **Next:** [07. Optional modules](07-optional-modules.md).

What the factory does for security on your machine, and the three agentic-defence parts (decision 74) with how each is switched on. Design: [security, Agentic defence](../security/README.md#agentic-defence).

## On the local release (v0.5)

Decision 79: the PoC runs locally first, on the v0.5 release ([README](README.md#which-code-you-run-locally)). What protects you there:

- **Runs are boxed.** Every run happens in one Lima VM that holds only your `claude` login and the run folders. The service, Postgres, the GitHub App key and the API tokens stay on your machine; the VM cannot connect to it.
- **People merge.** Every change passes the fixed checks and waits for your approval. Changes to `.factory/` are pull requests you merge.
- **No secrets in chat.** Keys and tokens go only into setup's own prompts or the provider's pages.

The fast lane, the dependency watch and log watch are **v0.8 code**: they are not in v0.5, and they need an install in local mode or a cloud install (guide 01, step 6). They are built and tested on `main`; what follows is how you switch each on once you run v0.8.

## The three parts (v0.8)

| Part | What it does | Off by default? | How to switch it on |
|---|---|---|---|
| **Fast lane** | Urgent security work is claimed before all other queued runs: `critical`, `high` and malicious-package (`MAL-`) fixes, `alert` runs, accepted private items. Nothing is preempted; gates and tiers are unchanged | Always on in v0.8; it only orders the queue | Nothing to do |
| **Dependency watch** | A fixed daily job, no model: reads the app's lockfiles, checks the public-registry packages against OSV, opens one item per package and version. `sre` writes the fix; you merge | On for an app only where `security-update` is merged | See below |
| **Log watch** | Your monitoring tool posts fixed fields when a rule fires; an agent triages them with the rule's runbook and raises or pages. The agent never reads your logs | Off, per app | See below |

### Dependency watch

1. On a v0.8 install, add `security-update` to the app's `triggers` (onboarding level 3) by a pull request you merge.
2. Optional, in `.factory/factory.yaml` under `x-asf.deployment` (by a pull request; it takes effect at the next service start): `depWatch: { hourUtc: 4, osv: true, privatePrefixes: [] }` (these are the defaults). On a legacy install it goes in the `deploy` block of `service.yaml`. `privatePrefixes` lists package-name prefixes never sent anywhere; `osv: false` stops all queries to `api.osv.dev` and leaves only the forge's own alerts. Name OSV on the [compliance sheet](../../packs/kit/compliance/sheet.md).
3. Run it now instead of waiting for the hour: `factory-admin depwatch --app <app>`.
4. Read the result in `factory digest`: advisories, the median hours from first seen to a ready pull request, and what was **not watched**, **not checked** or is **waiting** (at most 3 watch runs per app and day).

A fix pull request that needed the cooldown exception never auto-merges. Decision 76: other low-risk watch fixes may auto-merge, but only on repositories you marked review-optional.

### Log watch

Follow [`packs/kit/log-watch/SETUP.md`](../../packs/kit/log-watch/SETUP.md), one copy per app. In short, two switches, both needed:

- an alert source: on an OFS install a webhook file `.factory/webhooks/<name>.yaml` (`authMode: token`, `secretName`, the source's fields under `x-asf`) plus a `use: hook` secret binding of that name in `host.yaml`; on a legacy install a hook source in `deploy.hooks` (token auth, the six fixed fields); and
- `alert` in the app's `triggers` with an automation that starts the log-triage stage on that webhook (`provider: webhook`, `event: received`, `filter: { webhooks: [<name>] }`, `stage: scan-log-triage`, `x-asf: { lane: scan }`; a legacy `alert` lane), plus `.github/log-watch/rules.yaml` (at most 10 rules).

**Not on an OFS install in R1.** The service cannot start yet with webhook alert sources in the applied code (`this release cannot start with yet`), and `factory migrate` refuses an install that has them. Keep the log watch on a legacy install for now.

No monitoring tool is chosen (decision 77): any tool that can POST fixed fields with a bearer token works. **Alert runs never use route `seat`**: they need an API key route. On the local seat route they are tested with fakes only, so log watch waits for your first key-route install. You can still write and lint your `rules.yaml` now (SETUP.md, step 2).

**Off switch:** remove the source from `deploy.hooks` and restart the service (on an OFS install: `enabled: false` in the webhook file by a pull request, then restart).
