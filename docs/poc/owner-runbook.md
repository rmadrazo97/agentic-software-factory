# Owner runbook: finishing the PoC

> 2026-12-01. What needs you, a real account or a real machine to close v0.1 to v0.8. Sources: [progress.json](progress.json), the plans' spike tables and §10 exit checks, `core/.build/notes/`, [core/README.md](../../core/README.md), [packs/kit/checklist.md](../../packs/kit/checklist.md). Where no script exists, this page says so.

## 0. Since release R1: the setup and host files

From release R1 the control repo's `.factory/` can be an [Open Factory Spec](../ofs/README.md) tree
([factory as code](../factory-as-code/README.md)). The steps below were written for the legacy
format and stay true on a legacy install. On an OFS install, read them with this table.

**Keep the install legacy for step 7.3 in R1.** The 7.3 switch to the key route cannot run on an
OFS install yet: the service refuses to start on a tree that uses the key route
(`workerDefaults.harness.auth.secretName`, "which this release cannot start with yet"), and
`factory migrate` refuses an install on the key route. Do 7.3 on the legacy install. After the
switch the install is on the key route, so it stays legacy until a later release carries the key
route. The same holds for the Slack door, webhook alert sources and the accept page's sign-in
client. The table's key-route rows (`deploy.modelKey.file`, `source: secret`) say where those keys
will live; R1 does not start with them.

| This page says | On an OFS install |
|---|---|
| `~/.config/asf/service.yaml` holds the `deploy` block | Machine facts go in `~/.config/asf/host.yaml` (0600), beside `service.yaml`: bindings, trust anchors and typed secret bindings. Behaviour goes in `.factory/factory.yaml` by pull request. Keep `service.yaml`: start still reads it first |
| `deploy.mode`, `deploy.modelAccount`, `deploy.meter`, `deploy.dump`, `deploy.pages` | `x-asf.deployment.*` in `.factory/factory.yaml` |
| `deploy.harness.digests` | `workerDefaults.harness.x-asf.digests` |
| `deploy.modelKey.file` | a secret binding in `host.yaml`, `use: model`, named by `workerDefaults.harness.auth.secretName` |
| `deploy.seatBox`, `deploy.proxy` (except `envoyDigest`), `vm`, ports | `host.yaml` (`seatBox`, `proxy`, `vm`, `ports`) |
| `deploy.proxy.envoyDigest` | `x-asf.deployment.proxy.envoyDigest` |
| `.factory/models.yaml` (`plan`, prices, `monthlyBudgetUsd`) | `x-asf.models` in `.factory/factory.yaml` (prices, `monthlyBudgetUsd`). The plan follows `workerDefaults.harness.auth`: `source: environment` is the seat route, `source: secret` the key route |
| the daily run cap, `run.maxLiveSteps` | `x-asf.operations.dailyRunCap`, `x-asf.operations.liveSteps` |
| `.factory/policies/local.yaml` | `x-asf.policy` in `.factory/factory.yaml` |
| the extra-usage date in setup state | `x-asf.models.seat.extraUsageOffConfirmedAt` |

- **Moving an install.** It is one way: once an OFS commit applies, a legacy tree is refused
  (`legacy-format-downgrade`). Move the pack pins to `v0.9.0` first (required). Then
  `factory migrate` in a control repo checkout prints the plan, and `factory migrate --write`
  writes the OFS tree, `host.yaml` and `migrate-report.md`, and keeps `service.yaml`. Commit only
  `.factory/` and merge it by pull request. When `factory status` shows `restart      needed:
  host.yaml`, restart safely: `factory pause`, wait until no item is `running`,
  `scripts/poc.sh restart`, `factory resume`. Then delete `.factory-legacy-<time>/`. All steps:
  [the R1 notes](../releases/r1-v0.9.0.md#upgrade-an-install).
- **A new install** (1.2, 1.3). `./scripts/poc-setup.sh --init-repo` writes an OFS
  tree with `factory init`, puts your setting answers into it (so into the `asf-init` pull
  request), and writes `host.yaml`.
- **The switch in 7.3** stays on a legacy install in R1 (above). Follow 7.3 as written.
- **The pack tag.** R1 pins the core pack at tag `v0.9.0` of this repository (`path: packs/core`).
  Only you push tags.

## 1. Where you are

- v0.1 to v0.7 are built and tested on fakes. v0.8 is in wave C; decisions 58 to 65 are being applied. Nothing has run on a real machine yet.
- **Ring 0 stays on v0.5, commit `ffcd558`,** until step **6.3** (real E2B and Envoy conformance) and step **7.3** (v0.7 wave D, real key) both pass.
- Spike results go in `core/spikes/<spike>/RESULTS.md`. That folder does not exist yet. Only the conformance run (6.3) and the GitHub live test (1.1) have scripts; write a throwaway script for the rest.
- Rung runs have no results file. Suggested: `core/spikes/ring0/RESULTS.md`, one dated section per rung. Also tick `core/README.md` §14.
- README §9.5–9.8 still describe hard caps and list OP-1, OP-2, the replay command and writers' level as open. Decisions 59 to 63 settled them; the code change is in progress.
- v1.x modules are built ahead, each off: [guide 07](../getting-started/07-optional-modules.md) says how to switch each on locally (plan-v1.x exit check 3 is yours).

| You need | First at |
|---|---|
| Mac or Linux with Node, Lima, PostgreSQL 16 binaries, `gh` (README §1); a Claude plan, extra usage off | 1.1 |
| GitHub account (paid plan for rulesets on private repos); a Slack workspace | 1.1 |
| Langfuse Cloud, EU, Hobby | 4.1 |
| Linux host with KVM; E2B Embed (key only if needed) | 6.1 |
| Factory-only Anthropic Console organisation; OpenRouter optional | 7.1 |
| Cloud account (grant code is written for AWS), registry, S3 bucket, `age` key pair, a new GitHub organisation | 8.1 |
| Counsel and broker | 8.7 |

## 2. First: decision 55

Decisions 55 to 57 are still "proposed", and nothing runs on a real machine until you accept 55 (the PoC VM with open egress, your own repos only). Accept or change it in `docs/decisions/README.md`. Put the exception rows for 47 and 55 on your sheet, with the plan, the date and "extra usage off".

## 3. Rung v0.1

**1.1 Spike S0** (plan.md §5)
- **Why:** a "no" on question 1 stops the project.
- **Needs:** the Lima VM, your `claude` login, a throwaway repo with both Apps (1.2).
- **Do:** Q1–Q4 have no script. For Q5, apply the rulesets and run the live forge test (variables in `core/packages/forge-github/src/live.test.ts`):
  ```sh
  for f in core/github/rulesets/*.json; do gh api -X POST repos/<owner>/<repo>/rulesets --input "$f"; done
  ASF_LIVE_REPO=… ASF_LIVE_APP_ID=… (the other ASF_LIVE_* variables) pnpm --filter @asf/forge-github test:live
  ```
- **Pass:** Q1 runs headless with no prompt and `WebFetch` denied, never with `bypassPermissions`. Q2–Q5 have answers.
- **Record:** `core/spikes/s0/RESULTS.md`; `claude` result JSON in `core/packages/seams/fixtures/claude/`.
- **Unblocks:** the v0.1 run.

**1.2 Setup, GitHub Apps, Slack app** (README §2)
- `cd core && corepack enable && pnpm install --frozen-lockfile && pnpm build && ./scripts/poc-setup.sh`
- **Factory App:** device flow **off**. Generate a key, install it on your repos, paste the App ID, client ID and `.pem` path. Delete the download.
- **Identity App:** no permissions, device flow **on**, keep both callback URLs. Do not install it.
- **Slack app:** paste `core/slack/manifest.yaml` into "Create New App → From an app manifest" and install it. Socket Mode is on, but a manifest cannot request its token. Create the app-level token by hand (Basic Information → App-Level Tokens) with the scope `connections:write`. Paste the bot token, that token and your member ID.
- **Login:** `limactl shell asf sudo -iu asf-run claude`, check `/status`, exit. Type `off` at the extra-usage step.
- **Pass:** the Slack test message arrives; `factory status` is all `ok`.

**1.3 Control repo.** Publish the core pack (README §5.6) and install the App on it. Run `./scripts/poc-setup.sh --init-repo ~/src/my-app` and merge `asf-init` as admin. **Pass:** the CI credential check passes.

**1.4 v0.1 exit** (plan.md §16; README §14, first list)
- **Pass:** five real changes merged, each with key, run ID, review brief and tier. One `factory start` session merged. No forge or Slack token in the VM. The host's ports do not answer from the VM. One Slack `request` reaches its merge post, with accept on the CLI.
- **Record:** `ring0/RESULTS.md`; your sheet. **Unblocks:** v0.2.

## 4. Rungs v0.2 to v0.5

Each exit list is in README §14. Record each in `ring0/RESULTS.md`.

- **2.1 v0.2 exit.** Takeover stops on a sandbox-written `AGENTS.md`. A session PR beyond the lane number gets no brief. `retry` starts from your session PR head.
- **3.1 Spike S3** (plan-v0.3 §12, no script). S3-1: do mid-run hooks or settings load? S3-2: can `claude` sign in to the loopback MCP door? Record `core/spikes/s3/RESULTS.md`, with the `claude mcp add` command that worked.
- **3.2 v0.3 exit.** Install the App on a second repo and the pack repo, and onboard the second repo. A run survives `scripts/poc.sh restart --kill`. `factory install --frozen` fails on a changed byte. Close decision 57's row in `docs/decisions/README.md`.
- **4.1 Langfuse** (README §6.1). Create an org, a project and an API key pair. Run `./scripts/poc-setup.sh --redo telemetry`, then `scripts/poc.sh restart`. **Pass:** `the endpoint accepted an empty request`, then `export: on` with the backlog at 0.
- **4.2 Spike S4** (plan-v0.4 §12). Spikes 2–5 with a hand-built OTLP body (no script). Then the key scope:
  `printf 'user = "%s:%s"\n' "$pk" "$sk" | curl -s -o /dev/null -w '%{http_code}\n' -K - 'https://cloud.langfuse.com/api/public/traces?limit=1'`
  `200` means the key can read. Record `core/spikes/s4/RESULTS.md`.
- **4.3 v0.4 exit.** Langfuse holds no text: search three briefs' phrases. A day-31 text row is gone, and its log row stays. One `.factory/` PR carries `factory explain --diff origin/main`. Write down the H5 start date.
- **5.1 Spike S5** (plan-v0.5 §12, no script). CH-1, S5-2, DC-1. Record `core/spikes/s5/RESULTS.md`.
- **5.2 Gates on** (README §7.1). Tag the pack and merge the lock. Merge the Policy change. Commit both CI jobs under `.github/`. Make `code-health` required.
- **5.3 v0.5 exit.** A lint warning shows `required-status-not-green`. A third raise in a day answers `cap-per-day`. No merge happens without your approval.

## 5. Rung v0.6: sandbox and egress

**6.1 Spike S6** (plan-v0.6 §12, no script), on the KVM host. Record `core/spikes/s6/RESULTS.md`.

| # | Question | If "no" |
|---|---|---|
| RT-1a | Embed with internet off and one destination; UDP, IPv6, metadata; key? | **Stop the rung** |
| RT-1b / RT-1c | Compose drives Embed? KVM in Lima on a Mac? | Service runs natively / Linux KVM host |
| PoC-3 | `claude -p` with empty `--tools`, MCP tools only | Keep v0.5's path |
| PoC-4 | CLI behind a `CONNECT` proxy; its hosts | Seat box keeps open egress; 55 stays open, narrowed |
| ID-1 / ID-2 | Injector only on the bound route; package managers via the mirror | Injection off / that mirror is a tunnel |
| RT-2 | Cold start, memory | `maxConcurrent: 1` |

**6.2 Prepare the host** (README §8.2–8.5)
- E2B key, if needed: `install -m 0600 /dev/null ~/.config/asf/e2b-key`, then write the key in.
- Template: in `core/packages/sandbox-e2b/template/`, run `ASF_TEMPLATE_BASE=<image>@sha256:… ASF_HARNESS_VERSION=… ASF_HARNESS_BINARY=… ASF_HARNESS_SHA256=… ./build.sh`. Pin the build ID it prints.
- Envoy 1.34.1: download it, check its sha256 and install it (README §8.4 step 1). Create the user `asf-envoy` (uid 990) and `/var/lib/asf/envoy`.
- Firewall: `sudo scripts/envoy-firewall.sh install --uid 990 --listen-host <listenHost> --seat-port 7470`, then `… check` with the same options. **Pass:** four lines that start with `envoy-firewall: ok:`. Then the reboot test of README §8.4 step 5.
- Seat box (README §8.5), then the `deploy` block in `~/.config/asf/service.yaml`.

**6.3 Real conformance** (wave D, README §8.8). Use a v0.6 checkout; ring 0's service stays on v0.5. Write `probes.json` and the name mapping (§8.8 steps 1–2), then:
```sh
sudo -E env "PATH=$PATH" ENVOY_BIN=/opt/asf/envoy/1.34.1/envoy \
  pnpm conformance --adapter e2b --proxy envoy --config ~/.config/asf/service.yaml --probes probes.json
```
- **Pass:** no failed, skipped or todo case.
- **Record:** commit `core/spikes/s6/conformance-<date>.txt` (the script writes it).
- **Unblocks:** real microVM runs, 6.4 and V6-12. Together with 7.3, ring 0 can leave v0.5.

**6.4 Rest of the v0.6 exit** (plan-v0.6 §10)
- The hostile fixture (bf) for real: the login does not print.
- The seat box's one exit, if PoC-4 passed.
- With `/dev/kvm` hidden, a request ends `isolation-unavailable`.
- Three real changes merged, each showing `vm`, its egress and `candidate-a`.
- **Docker on a real host** (nothing here ran Docker). Pin the base images by digest (README §8.7), then:
  ```sh
  export ASF_NODE_IMAGE=… ASF_ENVOY_IMAGE=… ASF_POSTGRES_IMAGE=… ASF_CONFIG_DIR=/etc/asf ASF_E2B_CHANNEL=/etc/asf/e2b
  scripts/image-build.sh
  ASF_SERVICE_IMAGE=asf-service:local docker compose -f core/compose.yaml up -d
  ```
  **Pass:** a clean host reaches a merge, and `kill` leaves no microVM and no Envoy.
- **Record:** `core/spikes/s6/RESULTS.md`. Then ask for V6-12, and record decision 55 as retired.

## 6. Rung v0.7: the key route

**7.1 Console and key** (README §9.2–9.3)
- Create a factory-only organisation, a workspace-scoped key and a workspace spend limit. Read the tier.
- **Turn off server tools** for the key in the Console. The proxy already denies them; this is defence in depth.
- Decision 59 makes budgets record-only, so **the provider spend limit is the only hard stop.** Set it at the monthly budget (first month: $300).
- `factory credential check --file ~/.config/asf/model-key` on a 0600 key file. **Pass:** `credential check: pass`.
- **Record:** `deploy.modelAccount` in `service.yaml`; your sheet.

**7.2 Spike S7** (plan-v0.7 §12, no script). Record `core/spikes/s7/RESULTS.md`.

| # | Question | If "no" |
|---|---|---|
| ID-1 | Injector against a hostile sandbox (decision 58 already injects the model key; ID-1 gates every other secret) | Header filter with SDS |
| T-1 | Envoy reads streamed `usage` and cut streams | Count mode stays |
| KR-1 | The real API rejects a subscription token as a key | Say so on the sheet |
| KR-2 | The harness runs headless in the microVM through the proxy and CA (MCP over `CONNECT`) | **Stop the rung** |
| KR-3 | `--bare` skips worktree hooks and keeps the MCP server | Keep the byte check |
| OR-1 | OpenRouter names provider and model; 403, 404, zero credit | Route stays off |

Until ID-1 and T-1 pass, `EnvoyRunner` refuses model plans. Do OR-1 only if you choose OpenRouter.

**7.3 Wave D: the switch and checks 2–4** (README §9.7)
- **Switch:** `factory pause`. Merge the `.factory/models.yaml` PR (`plan: api`, prices, `monthlyBudgetUsd: 300`, `maxBudgetUsd: 6`). Add `modelKey`, `modelAccount` and `harness.digests` to `service.yaml`, and remove `seatBox`. Restart, then `factory resume`.
- **Checks.** Decision 59 makes caps record-and-warn only:

| Plan check | Pass now |
|---|---|
| $0.50 cap stops a run | **Recorded and warned:** the run goes past `maxBudgetUsd: 0.5` and is not stopped. Status and the digest show the spend and the warning |
| 80% queues background work | **Recorded and warned:** one 80% notice (Slack, status, digest). Background work still runs |
| Key cannot be exfiltrated | The (bm) fixture for real, plus conformance with the model rule on. Output in `core/spikes/s7/` |
| Subscription token refused | The real API (KR-1) and `factory credential check` both refuse it |
| Usage mode | After T-1, `deploy.meter.usage.anthropic: true`. If T-1 fails, record that count mode stands |
| Three real changes | Route, mode and dollars on each. Usage mode is within 5% of the Console; in count mode, write the Console figure beside it |

- **Record:** `core/spikes/s7/RESULTS.md`. **Unblocks:** ring 0 leaves v0.5; V7-11.

**7.4 Wave E: V7-11.** Ask for V7-11 only after 7.3 passes. **Pass:** `factory validate` refuses `plan: seat` (`route-seat-removed`), the service refuses it, and no `seat` run is open. Sign out of `claude`, then `limactl stop asf` and `limactl delete asf`. Record decision 47 (and 55, if still open) as retired. One month on the key route starts.

## 7. Rung v0.8: launch-ready

**8.1 Spike S8** (plan-v0.8 §12, no script). Record `core/spikes/s8/RESULTS.md`.
- **TR-1:** issue events give completion and reopen times; "Merged" works as a label. If `Closes GH-n` closes an issue, choose a non-`GH` key prefix.
- **OP-1, decision 62:** a 30-minute per-client grant through the cloud's own tool. Install adds no OS user or key. Also nested KVM for E2B. Grant documents: `core/packages/operator-access/src/aws.ts`.
- **OP-2:** decision 63 says who records the offer. Check that `patch.stale` counts from that day.
- **VA-1, CO-2, CS-1:** value by hand and the statistics package; review minutes against hand timing; `validate` ignores `.factory/sheet.md`.

**8.2 Ring 0 into the tracker** (README §9.8). Pause the factory. Migrate with `node-pg-migrate up --ignore-pattern '\..*|20261207000000002_request_text_out\.sql'`. Run `factory-admin tracker export`, then migrate again. Record decision 56 as retired.

**8.3 Dry-run install** (check 2), in accounts you own, treated as a client's.
- New GitHub org with a private tracker repo. Factory App with the v0.8 permissions (checklist §1). Identity App, Langfuse project, Console key.
- Mirror the image (`packs/kit/ci/mirror.yml`). Then, on a clean KVM VM:
  ```sh
  deploy/install.sh --config deploy.yaml
  deploy/install.sh --config deploy.yaml --restore-check < identity-file
  factory onboard https://github.com/<org>/<repo> --name <app>
  ```
- **Pass:** the first merge goes through the tracker and the release step. `packs/kit/checklist.md` is all ticked. `packs/kit/compliance/sheet.md` is filled as `.factory/sheet.md`.

**8.4 Drills, timed** (check 3)
- Restore: `factory-admin restore --check --identity -`, with the identity on stdin.
- Kill at three levels: `factory kill <key>`, `factory kill --app <name>`, `factory kill --all`.
- A cloud grant that expires after 30 minutes. Its session shows in the digest and the cloud audit log.

**8.5 Kit, real-service checks** (`core/.build/notes/ahead-v08-kit.md`)
- **`deployment_status`:** a production deploy fires `release-mark.yml`, else the `workflow_call` path does.
- **Renovate:** moving `stable` opens a PR with the new digest and commit (`git-refs`; check `managerFilePatterns`).
- **ScanCode:** the real 32.5.0 JSON has `packages[].purl` and `declared_license_expression`, and the verdict matches a hand check. Running it here was denied.
- **Record:** `core/spikes/s8/RESULTS.md`.

**8.6 Numbers and release** (checks 4–5)
- One heartbeat and one value judgement match hand counts.
- One `factory replay --runner next` table (decision 61: the pack's `detect` and `baseline`).
- One release promoted with `scripts/promote.sh` by a person, after 7 days, and merged from the update bot's PR.

**8.7 Letters** (check 6). Counsel and broker letters are on file (K1). Then check 7 closes v0.8.

## 8. Open choices

1. Decision 55 (step 2).
2. Silence the Slack `session-pr` notice (recommended; v0.2 close-out).
3. Add `.envrc`, editor task files, `.husky/**`, `.gitattributes` and `.lfsconfig` to security's list before the ring 0 run (plan-v0.2 §12 b).
4. S4 key scope: accept a read/delete key, or use an ingest-only one.
5. Tiered prices: dearer tier in the row, or keep `TIERED_PROMPT_TOKENS` (v0.7 close-out).
6. A `deploy.sandbox.conformance` field tying `deploy` to the committed result (v0.6 close-out).
7. The dry-run cloud; the statistics package after VA-1; the key prefix after TR-1.
8. The written question to Anthropic (K4a, recommended). C6, P7, T1 and K5 stay deferred.
