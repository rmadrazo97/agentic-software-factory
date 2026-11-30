# Review C: real-world use and safety

**Verdict: revise before accepting.** Sound for a clean mid-size repo; no answer for a red build, cost, or history privacy. Issues 1–4 block a first client. No `history-*.md` sources exist yet, so step 2b has no evidence.

## Issues

**1. Blocker: history analysis processes personal data with no rule.** Commit authors, emails and "who knows what" are personal data; a bus-factor report naming people is employee profiling (GDPR, works councils). Routing from history also assigns work to people who have left.
Fix, add to §1b: "History analysis runs **locally with fixed tools (git, no model)**. Authors are replaced by stable pseudonyms before any model call; the report names **teams and areas, never people**. Bus factor is a count per area. Named output needs `history.identities: named` and is never committed. Routing uses `CODEOWNERS` and current team membership only."

**2. Blocker: no way to forbid code or history going to a model provider.** `egress` covers the sandbox, not the prompt. Fix, new Policy field (combine: union of `deny`, most restrictive `history`):
```yaml
spec:
  dataBoundaries:
    deny: ["legacy/billing/**", "**/*.pem"]   # never read into a model context
    history: aggregates        # none | aggregates | full
    identities: pseudonymous   # none | pseudonymous | named
    models: [tier/local]       # tiers allowed for this content
```
Denied paths appear in the repo map by name only.

**3. Blocker: secrets in history and in generated context.** History and diffs pull old keys into prompts and committed drafts. Fix, add to step 2b: "A fixed secret scan runs over history and over every generated file before any model call and before the PR opens. Findings are masked, listed by commit and path (no value) in the readiness report as a **level-1 security gap**, and block the onboarding PR until acknowledged."

**4. Blocker: "Verify" assumes the build passes.** Old monoliths have red and flaky tests; the flow then yields nothing. Fix, replace step 4: "Record the **baseline as found**: build status, failing tests, flaky tests (run 3 times; differing results = flaky). Onboarding never fails on a red baseline; it lowers readiness. Later runs are judged on **no new failures against the baseline**; flaky tests are quarantined, listed, never deleted."

**5. High: partial detection is undefined.** Fix, add to §2: "Each detected field carries `confidence: high|low|none` in `factory explain`. An app with `none` on `build` or `test` is onboarded as **read-only** (level 1, human-hours lane only). One app failing does not block the others."

**6. High: no time or cost bound.** Fix:
```yaml
spec:
  onboarding:
    history: { window: 24mo, maxCommits: 20000 }
    limits: { maxBudgetUsd: 150, timeoutMinutes: 240 }   # under Policy.ceilings
    apps: [api]          # first app only; others follow
```
Add: "`factory onboard --estimate` prints files, commits and expected cost first."

**7. High: the onboarding PR is unreviewable.** Fix, replace step 5: "The PR holds **hand-reviewable files only**: `factory.yaml` changes, readiness summary, `AGENTS.md` drafts; target under 400 lines per app. Generated facts are not committed; they are built from `factory.lock` and cached. The control-repo PR merges first; app-repo PRs only add `AGENTS.md` drafts."

**8. High: read-across is too wide.** With 12 repos, any agent reads infra. Fix, replace the rule: "An agent reads its own app plus apps reachable through `consumes`, and of those only `provides` contracts and certified context by default. Wider reading: `apps.<name>.readable: [app]`. Apps tagged `sensitive: true` (infra) are never readable across."

**9. High: ordering rule fails in practice.** "Consumers first" is wrong for additive changes and impossible for mobile, where old versions stay live. Fix, replace: "Changes are **expand, migrate, contract**: the provider adds (compatible), consumers move, the provider removes. A breaking contract diff is blocked until every consumer's deployed versions pass. If a linked PR fails or stalls 7 days, merged ones stay (they are compatible), the work item is flagged, nothing is auto-reverted."

**10. Medium: freshness is unspecified.** Fix, add to §4: "Every context file records `source_commit` and the paths it describes. A fixed check marks it **stale** when those paths change by more than a set amount; stale certified files drop to draft and open a review task for the owner. Generated facts refresh on merge to the default branch; the history report quarterly."
