# Review A — correctness and consistency

**Verdict: revise before merge.** The flow and `apps` shape fit the spec, but four points contradict it (always-human paths, `minReadiness`, lock, policy paths) and readiness is too undefined to gate anything. Most claims are sourced; no `history-*` sources exist yet.

1. **Blocker — `.factory/context/` cannot be agent-refreshed.** Spec: `.factory/**` is always-human and agent credentials cannot merge it. §4 has the maintenance lane refresh `generated/` and the factory write `lessons/` there. *Fix:* move both outside `.factory/` (`.factory-context/`, or the service index); keep only certified, human-merged files in `.factory/`.

2. **Blocker — `minReadiness` is a guardrail placed in a setting.** Spec puts it on `App` (settings; local wins), so a PR author could lower it; rule 4 forbids that. *Fix:* add `Policy.minReadiness.<lane-name>: 1–5`, combined by **highest** (reword the spec's "no field uses max" to "no rule loosens"). `App.minReadiness.<lane-name>` may only raise it; lower fails validation.

3. **Blocker — readiness is undefined.** No criteria, scorer, storage or staleness rule. Lanes are user-named, so "autonomous maintenance ≥3" matches nothing; "Propose-level" is an F-005 permission, not a lane. *Fix:* add a table of levels 1–5 with fixed, checkable criteria (S-220's 80% gating; model-judged criteria can only lower a level, per F-006). Default by trigger: `session` always allowed; `request` ≥2; `alert`/`ci-failure`/`dependency-update`/`security-update` ≥3; `backlog`/`schedule` ≥3 (S-220's target), ≥4 to be eligible for `mergeTiers.autoMerge`. Readiness is necessary, never sufficient: Policy still decides merging. Missing or older-than-30-days score fails closed to level 1. Fix PRs run under `session` or a named readiness-fix lane, so level 1 is not a deadlock.

4. **Major — lock shape for apps is missing.** Spec says "one entry per pack", `lockVersion: 1`. *Fix:* specify
   ```yaml
   lockVersion: 2
   apps:
     api:
       repo: https://github.com/acme/api
       commit: <sha detection ran on>
       detected:
         tasks: { build: {value: "make build", from: "railpack:Makefile"} }
       readiness: { level: 3, scoredAt: 2026-11-29 }
   ```
   Only detected values go in the lock; declared ones stay in `factory.yaml`. `--frozen` fails if an app lacks an entry; `--update` re-detects. For `repo: .` record the commit detection ran on (a commit cannot contain its own SHA). Say "records", not "pins": agents work on the branch head, unlike west `--freeze` [S-236].

5. **Major — policy paths are ambiguous across repos.** `areas.paths` and `mergeTiers.*.paths` do not say which app. *Fix:* add optional `apps: [name]` to both (omitted = all apps; paths relative to the app's `path`). State: for an app-repo PR, policies and lock come from the control repo's protected branch; `CODEOWNERS` from the app repo's merge base; `.github/**` and `CODEOWNERS` are always-human in every app repo.

6. **Major — step order and outputs do not connect.** Readiness (2) scores build and tests before Verify (4) runs them. Step 5 says "one PR per repo" but outputs "merged `.factory/`", which exists only in the control repo. *Fix:* order Detect → Verify → History → Score → Context → PR. Control-repo PR carries `factory.yaml` (with required `runners.default` and one lane), lock, policies; each app-repo PR carries `AGENTS.md` drafts and verify skills. An app is live only when both are merged. Onboarding runs under built-in defaults (sandbox, `package-mirrors`).

7. **Major — safe order overstated.** S-232 says consumers "usually" merge first; true only for additive changes, and Pact gates deploys, not merges. `mergeTiers.*.require` leaves full-review changes ungated. *Fix:* "the contract check decides order; default suggestion consumers first"; make the check a required status on any PR touching a `provides` file or a consumer of it, in all tiers.

8. **Minor — spec terms.** "Stricter merge tiers" for areas → "`maxTier`". "Fixed detectors" and "code-intelligence packs": packs hold only agents, skills, policies, so say detectors are scripts in pack skills, and indexers are service-registered tools named in `Agent.tools`, bounded by `ceilings.tools`. Ambiguous detection (the example's two test commands) must fail onboarding and ask for a declaration. Define paths in `environment`/`provides` as relative to `repo` + `path`; `consumes` cycles and unknown names are errors.

9. **Minor — citations.** App graph (step 1): add S-226, S-232, S-236. "Read across, write per repo": S-230 grants read *and edit*; cite S-232 (read-only repos), S-234 (one PR per task). "Fix docs and tests first [S-231]": S-231 covers instruction files and LSP; tests come from S-220. §1b is unsourced (S-247+ absent): mark the whole section provisional.
