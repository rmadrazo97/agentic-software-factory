# VS-2: security pack, log triage, lock, PagedKeys (plan-v0.8-security §5)

Built:
- `log-triage` agent + skill (`packs/security`): fixed fields + the fired rule's `rules.yaml` entry;
  a 6-rule table (unreadable file / missing rule / wrong app → unclear; attack condition met →
  suspected; planted text → never benign; benign condition → benign; else unclear). Conditions are
  judged from `severity`, `count`, `window` only. Unclear: public raise to the owner; suspected:
  private raise, paged. Key `log:<app>#<rule>` (api `logRaiseKey`; the README's `log:<app>:<rule>`
  differs, api wins).
- Goldens `golden/log-triage/<case>/{input.json,rules.yaml,output.json}`: benign, unclear,
  suspected (count and critical), injected rules.yaml (benign-suppression and raise-suppression),
  rule missing, rules unreadable. `log-golden.ts` checks every judgment-free rule; the lint runs it.
- inv-91 on fakes (`log-watch.test.ts`); E-SEC-a (`acceptance.test.ts`) unchanged and green.
- `script-monitor`: `logAlertStepInput`, `LOG_TRIAGE_AGENT`, `logAlertRaiseKey`; `alertRaisePage`
  takes the rule's `dashboard` (plain https, else dropped); `oursCountPages` (`{kind,count}` only).
- `store/src/pages.ts`: Postgres `PagedKeys` (`INSERT … ON CONFLICT DO NOTHING RETURNING`);
  key checked first (`StoreInputError('item')`); tested on Postgres incl. concurrency and that
  `asf_service` cannot update, delete or truncate.
- `spec/src/resolve/lock.ts`: ported from v1x-wave23; admits `security`, refuses others (incl.
  `new-product`). `addon.test.ts` lock half restored; agents pinned to scanner, script-triage, log-triage.
- `packs/core/kit/scan.md` + `scan` stdin sentence; composition rows keyed by `StepKind`
  (`scan: ['scan']`, not `run`, which allows installs). In `loadPack` the scan kit is optional (both
  or neither), so locks pinning older core tags stay valid. `addOnKitText` composes the launch text.

Choices: the scan kit is self-contained (no `core:raise` skill; it states the one-raise rule);
`security:scanner` gets no kit text (no same-named skill; its lane is v1.x).
Requests: `core/.build/requests/VS-2.md` (X-1 stdin line, executor/pages wiring, VS-1 input, VS-5 runbooks).
