# Log watch: setup for one app

> Optional, per app, **off by default**. Design: [security, Production log watch](../../../docs/security/README.md#production-log-watch-optional-per-app). One copy of this page per app; it should fit on one page once filled.

**What it does.** Your monitoring tool runs your rules on your logs. When a rule fires, the tool POSTs six fixed fields to the factory. An agent triages them with the rule's runbook and either counts the alert as benign, raises an item naming the rule's owner, or, on a suspected attack, raises a private item and pages you with the rule's dashboard. **The agent never reads your logs**: it gets no credential, reaches only the model, and the fields hold no log line and no link.

**Any tool works** if it can send an HTTPS POST with one fixed header and a JSON body you shape (decision 77: no tool is chosen; a connector for a specific tool is built on demand, per client). A tool that cannot send a header needs a relay you run that signs with the factory's HMAC scheme.

**Where it runs.** Alert runs never use route `seat`: they need an install with an API key route. The PoC runs locally first (decision 79) on the seat route, so there log watch is tested with fakes only; turn it on with your first key-route install.

## 1. Pick the rules

Three to ten rules worth waking someone for, each with an ID (lower case, digits, hyphens). Before you connect them, run them for **48 hours on the tool's own notifications** and tune out the noise. Alert **on change** (the rule starts firing), not on every evaluation.

## 2. `rules.yaml`

Copy [`rules.example.yaml`](rules.example.yaml) to `.github/log-watch/rules.yaml` in the app's repository and fill it: each rule's `id`, `owner` (a role or team), `dashboard` (https) and `runbook`. Merge it by a pull request. Only a merged rule is accepted: an alert naming any other rule is rejected and costs no run. Before the pull request, lint it with the schema the service reads, from `core/` in a checkout of the factory: `LOG_WATCH_RULES=<path to rules.yaml> node --test ../packs/kit/test/log-watch.test.mjs`.

## 3. The hook source and its token

Create the token on the factory host, as the service user, straight into a 0600 file (at least 32 bytes; this gives 64 characters). It never goes in chat, a ticket, `service.yaml` or the environment:

```sh
umask 077 && openssl rand -hex 32 | tr -d '\n' > /etc/asf/hook-shop-logs
```

Then add the secret and the source to the `deploy` block of `service.yaml`, and add `alert` to the app's `triggers` and pin the security pack (`packs.security` in `factory.yaml`, then `factory install --update` for the lock) in `.factory/` by a pull request. No `lanes` entry: the source's `lane` names the run, and the agent (`security:log-triage`) follows from the six fields. **Both switches are needed**; restart the service (it reads secret files at start).

```yaml
deploy:
  credentials:
    - name: hook-shop-logs        # a service secret: never given to a run
      kind: hook-secret
      file: /etc/asf/hook-shop-logs
      owner: platform             # a role, never a person's name
      rotatesOn: on-departure     # or a date
      production: false
  hooks:
    listen: { host: 10.0.0.5, port: 8790 }   # loopback or private; your ingress routes /v1/hooks/* here
    sources:
      - name: shop-logs           # the URL: POST /v1/hooks/shop-logs
        kind: alert
        auth: token               # Authorization: Bearer, checked before the body is read
        secret: hook-shop-logs
        app: shop
        lane: log-watch
        fields:
          app: { kind: id, required: true }
          rule: { kind: id, required: true }
          severity: { kind: id, required: true }
          count: { kind: number, required: true }
          window: { kind: number, required: true }
          alert_id: { kind: id, required: true }
```

Caps (decision 78, defaults): 2 alerts per rule and hour, 6 per hour, 24 per day. Past a cap, alerts are counted "capped", not run, with one notice per hour.

## 4. The tool's webhook

| | |
|---|---|
| Method and URL | `POST https://<your ingress>/v1/hooks/shop-logs`, HTTPS only |
| Header | `Authorization: Bearer <the token>`, kept in the tool's secret store |
| Content type | `application/json` |
| Events | A rule starts firing only; not resolves, not repeats |
| Body | Exactly the six fields below, nothing else (an unknown field or any prose is rejected, not trimmed) |

| Field | Kind | Value |
|---|---|---|
| `app` | ID | The app's name, as the source names it |
| `rule` | ID | A rule `id` from `rules.yaml` |
| `severity` | ID | The tool's severity word, for example `high` |
| `count` | number | Matching events in the window (a JSON number, not a string) |
| `window` | number | The window, in seconds |
| `alert_id` | ID | **Unique per firing.** If the tool has only a per-monitor ID, join it with the firing time, for example `<monitor id>-<unix time>` |

An ID is letters, digits and `._:-`, starting with a letter or digit, at most 64 characters: no spaces. The body is at most 8 KiB. A repeated `alert_id` costs nothing (kept 7 days).

## 5. Test post

From a machine that reaches the ingress (bash; the token stays out of the process list):

```sh
curl --fail-with-body -sS -X POST "https://<your ingress>/v1/hooks/shop-logs" \
  -H @<(printf 'Authorization: Bearer %s\n' "$(cat /etc/asf/hook-shop-logs)") \
  -H 'Content-Type: application/json' \
  --data '{"app":"shop","rule":"login-failures","severity":"high","count":3,"window":300,"alert_id":"setup-test-1"}'
```

Expect a success answer and, after one run, **one benign count** on the digest's alert line (`factory digest`). Send it again unchanged: it is a replay and starts nothing. Then fire one real rule from the tool.

## 6. Who gets the page

A suspected attack pages the client destination (`deploy.pages.client`) once per open item, linking the rule's `dashboard`; the raise names the rule's `owner`. Our destination gets only the page kind and a count. Fill in who watches the client destination: `<role>`. There is no acknowledgement and no 24/7 cover: say who looks, and when.

## 7. Rotate the token

When: on the entry's `rotatesOn` date, when someone who saw it leaves, and **at once** after a suspected leak or a `tamper.signal` page you cannot explain. One source has one secret, so plan a quiet minute:

1. Write a new value over the file, as in step 3.
2. Restart the service.
3. Put the new value in the tool's secret store, straight away.
4. Send the test post (step 5) with the new value; delete any copy of the old one.

Alerts between steps 2 and 3 are rejected (one `tamper.signal` that hour) and the tool's own notifications still reach you. A leaked token buys runs and pages up to the caps, and widens nothing.

## 8. Off switch

Remove the source from `deploy.hooks` and restart: nothing is listened for. Then remove `alert` from the app's `triggers` by a pull request, delete the token file and the tool's webhook. Open items stay until a person closes them.
