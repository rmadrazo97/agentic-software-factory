# v1.x on main: independent security review

2026-12-02. Scope: `git diff a2f8e9e 6371363 -- core/ packs/` (ACC, TRG schedule, CMP, ASK, CHT, CUR,
MAP, NPR, SHD, PRS; ORT unchanged by this merge, its refusal still holds). Source not edited.

**Holds.** inv-X-1 on what is served: the service's strict `DeployConfig` schema refuses `accept`,
`chat`, `ask`, `schedules`, `redactor` (start fails, nothing silently half-on); `schedule` stays in
`REFUSED_APP_TRIGGERS`; the executor refuses `ask`/`context-review` (`no-kit-text`); new tables are
unread; `chatUser` is refused on every door by default. ACC's page is strong (PKCE, state bound to a
browser cookie, Origin + Sec-Fetch-Site, per-session CSRF, single-use snapshot nonce, escaped
output, `frame-ancestors 'none'`, GET changes nothing, link holds the key only). Decisions 64, 65,
71, 73 hold as built. Curator and campaigns hard-code `autoMerge: false` and refuse forbidden,
always-human and settings paths; MAP-2 (`readersWidening`) holds; Presidio fails closed and runs the
mask first and last.

## Findings

**1. High: MAP fields are "enforced" in validate, but nothing in the service enforces them.**
`spec/src/subset-table.ts:593,610`, `spec/src/guardrails.ts:228`, `multi-app/src/subset.ts:103-119`;
the service imports nothing from `@asf/multi-app` and `service/src/gates/tier.ts:104-105` matches repo paths.
*Scenario (checked with a throwaway validate test):* `apps.web {repo: '.', path: apps/web}` and
`apps.admin {repo: '.', path: apps/admin, environment: …}` plus `readers: ['*']` validate clean and
reach `EffectiveConfig`. A `web` run checks out the whole repo and can change `apps/admin/**` under
web's tier. Nothing checks `outside-app`. The row tells authors "policy paths are relative to
[the app root]", but the tier and area-cap checks match repo-relative files, so
`areas[].paths: ['src/payments/**']` never matches `apps/web/src/payments/x.ts`, and the cap or full
review the author meant is silently dropped. `readers` and `environment` are accepted and ignored. spec
also loads `@asf/multi-app` on every default start (X-2).
*Fix:* keep the three rows `refused` (or have the service refuse to start with any `path`, `readers` or
`environment`) until the mounts, scope and tier wiring lands. Restore the repo-only duplicate-root key.

**2. Medium: an accept session on an http-loopback origin leaks to every other localhost port.**
`accept-screen/src/routes.ts:63-67`, `config.ts:161`. Cookies are not port-scoped, so `asf-accept`
(Path=/, SameSite=Lax) is sent to any `http://localhost:*` server. *Scenario:* the owner signs in on
`http://localhost:7463`, then opens an app dev server running agent-written code on `localhost:3000`.
That server gets the cookie and replays it from loopback with a forged `Host` and `Origin`. It reads the
CSRF token and nonce from the brief page and POSTs accept: a run starts with no human click (breaks
ACC-1). *Fix:* refuse plain http, or require a dedicated host-only name (e.g. `accept.localhost`), and
re-check the user token per accept.

**3. Medium (latent): the brief view and accept check only that a session exists, not who owns it.**
`routes.ts:162-172, 247-292`; owner check only at `routes.ts:234`. CHT's link page and the request
(`requests/ahead-v1x-cht.md:133,144`) need *team members'* sessions on this same page server. The
wiring PR must relax `isOwner`. Then every linked member can read any brief and its credential names
by key, including private raises. *Fix:* check `isOwner(s.user)` in `getBrief`/`postAccept` now, and
give link sessions their own kind of session.

**4. Medium (latent): `chatUser` reaches handlers that ignore it and act as the owner.**
`service/src/http.ts:100-103,303,363`. With `chatUserDoor: 'slack'`, `request`/`status`/`needsYou`
run with the slack door's owner caller. No handler reads `chatUser` (the http test shows
`needsYou` reached). *Scenario:* CHT is wired by setting the option, and every linked member gets the
owner's item list, titles and request rights. *Fix:* resolve `chatUser` → person in the same guard,
and refuse when the handler has no person-scoped path.

**5. Medium: an `ask` run can move private repo text into a public raise.**
`api/src/harness.ts:29` (`ask` in `RAISE_STEP_KINDS`); `ask/pack/skills/answer/SKILL.md:37`
("set `private` to `false`"). The run holds every repo the asker can read, plus an untrusted
question. A crafted question can steer a non-private raise whose suggested line quotes app B. Its
readers may not have B access. Members can send 20 a day each. *Fix:* make ask raises private, carrying
only a path and a fixed code, or drop `raise` from `ask`.

**6. Low: the Presidio URL may be any public http(s) host.**
`api/src/redactor.ts:104-120,151`. PRS-3 says internal network only, but the schema accepts
`http://third-party.example`. Names and addresses (what the mask misses) would leave in clear text.
*Fix:* refuse public hosts and plain http to non-private addresses at resolve (X-4).

**7. Low: `context-review`'s publish scope is wider than its guard.**
`api/src/paths.ts:266` admits `**/context/**` of any extension, e.g. `src/context/db.ts`. The
curator guard (`targets.ts`) is narrower, but the publish scope is the second line of defence.
*Fix:* `AGENTS.md`, `**/AGENTS.md` and `context/**/*.md` at the repo or app roots only.

**8. Low: `cleanTake` deletes whatever absolute paths `private/take.json` lists.**
`shadowing/src/stage.ts:390-409`. Nothing binds the list to the staged take. If the drafting
session (its permission config is an open spike) or anyone else can write the take folder, a clean
deletes arbitrary user files. *Fix:* record a keyed digest of the list, or keep only files whose
inode/realpath was staged, and refuse otherwise.

**9. Info.** `ChatLinks.isMember` is optional (`chat-team/src/link.ts:212`): without it, any forge
login can link. Make it required. Ask mounts the control repo's context for every member
(`ask/src/mount.ts:66`); the design means this, but with MAP, an app inside the control repo
inherits it.
