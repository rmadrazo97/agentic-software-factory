# OpenAI Aardvark, now Codex Security / Daybreak Defense Factory: an always-on agentic security scanner (announcement + current docs)

> **Source record**
> - **ID:** S-355
> - **Author / org:** OpenAI
> - **Type:** platform/repository (product announcement + product documentation)
> - **Date:** announcement 2025-10-30 (with a 2026-03-06 update note); docs as retrieved 2026-11-29
> - **URL:** https://openai.com/index/introducing-aardvark/ (+ docs, read via their `.md` versions: https://developers.openai.com/codex/security, https://learn.chatgpt.com/docs/security/faq, https://learn.chatgpt.com/docs/security/setup, https://learn.chatgpt.com/docs/security/cli/ci, https://learn.chatgpt.com/docs/security/plugin/code-changes)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: announcement and the five doc pages above read; threat-model guide, findings-and-fixes, CLI reference and GitHub/GitLab CI guides not read; no independent evaluation found
> - **Cited in:** —
> - **Agenda:** Q28
> - **Content policy:** notes only (copyrighted)

## Summary
Aardvark was announced in October 2025 as a GPT-5-based "agentic security researcher" that runs continuously over repositories: it builds a threat model of the whole repo, scans each new commit against it, tries to reproduce suspected vulnerabilities in an isolated sandbox to cut false positives, and attaches a Codex-generated patch for human review. OpenAI reported 92% recall on "golden" benchmark repos and ten CVEs in open-source projects (vendor-reported figures). In March 2026 it became **Codex Security**; current docs present it as **Daybreak Defense Factory** (cloud scans of connected GitHub repos, continuous commit monitoring, scheduled scans, PR reviews) plus a local plugin, a CLI, a CI action and an SDK. Patches are never applied automatically: it opens draft pull requests. The CI docs warn that scans use the runner's permissions and do not pause for approval, so they should run only on trusted changes and away from deployment credentials. It is the lab-built version of the "security agents that scan 24/7" pattern Ramp built in-house (S-022).

## Detailed notes

### Announcement (2025-10-30)
- Continuously analyses source repositories to find vulnerabilities, assess exploitability, rank severity and propose patches. Does not use fuzzing or software composition analysis; uses LLM reasoning and tool use (reading code, writing and running tests).
- **Pipeline:** (1) threat model from the full repository; (2) commit scanning of each new commit against repo and threat model, plus a history scan when first connected; (3) validation: tries to trigger the issue in an isolated sandbox; (4) patching with Codex, the patch itself scanned, attached for human review and one-click application.
- Integrates with GitHub and Codex; humans review findings and patches before merge, usually via pull request.
- **Results (vendor-reported):** months of running on OpenAI's internal code and alpha partners' code; 92% of known and synthetically introduced vulnerabilities found on "golden" repos; ten CVEs from responsibly disclosed open-source findings; also finds logic flaws, incomplete fixes and privacy issues. Context given: over 40,000 CVEs reported in 2024; about 1.2% of commits introduce bugs in OpenAI's testing.
- Planned pro-bono scanning for some non-commercial open-source repositories; revised outbound coordinated-disclosure policy.
- Update note (2026-03-06): renamed Codex Security, research preview in Codex web for ChatGPT Enterprise, Business and Edu.

### Current docs (retrieved 2026-11-29)
- **Surfaces:** Daybreak Defense Factory (cloud: scan a GitHub repo, review other tools' findings, propose fixes as a team); Codex Security plugin (local interactive scans); CLI (repeatable terminal and CI scans, npm package `@openai/codex-security`); SDK.
- **Scan types:** repository scan (existing issues, including multi-commit bugs); **continuous monitoring** of new commits on the default branch (can be paused); scheduled scans; PR reviews; change reviews limited to one change set (not a full audit).
- **Threat model** is editable and should be updated when architecture or deployment assumptions change.
- **Validation:** can analyse without a build, but reproducing an issue may need dependencies configured in the Codex cloud environment; a failed validation is not proof the issue is absent; "no findings" does not rule out vulnerabilities; a patch or PR alone does not verify a fix.
- **Fixes:** saved as proposed patches; "Create PR" opens a **draft** pull request; no automatic patching.
- **Billing:** cloud scans and continuous monitoring billed by token usage, outside the plan's included allowance; costs shown per repository.
- **Access:** cloud scans need a personal GitHub connection per user (no workspace connections); GitLab only via local checkout or CI. An optional "Daybreak Blue" access program through "Trusted Access for Cyber" with a specific model (`gpt-6-sol`) is described for CI.
- **CI guidance:** API key in the CI secret store; run scans only for repositories and changes you trust, because scans use the runner's local permissions and do not pause for approval; keep unrelated credentials and deployment steps in separate jobs; start advisory, then choose a severity threshold that blocks merges; check scan completeness separately, since an incomplete scan can report nothing.

## Key quotes
1. Announcement: "Aardvark does not rely on traditional program analysis techniques like fuzzing or software composition analysis."
2. CI docs: "Scans use the runner's local permissions and don't pause for approval."
3. FAQ: "A report with no findings doesn't rule out vulnerabilities."
4. FAQ: "A patch, pull request, or status change alone doesn't verify a fix."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-022 (Ramp): labs offer security agents, named OpenAI Aardvark, Anthropic Security Review, Google CodeMender | Aardvark exists, was renamed Codex Security, and is now sold as Daybreak Defense Factory with continuous commit monitoring | ✅ confirmed, with the newer names |
| Agent-requests doc: agent-raised items are untrusted, never auto-merge | Vendor's own design: findings come with evidence, fixes only as draft PRs for human review | ✅ consistent |
| Lanes include `schedule` and `security-update` triggers (factory-as-code) | Same shape: scheduled scans, commit monitoring, PR review, each producing findings and draft PRs | ✅ the pattern fits existing lanes |

## Relevance to our framework
**Status:** vendor product with vendor-reported accuracy; useful as the reference design for an always-on security lane, not as a dependency.
- **(a) Preventing compromise:** the factory can run the same loop with its own harness and no new system: a `schedule` lane (weekly whole-repo pass against a stored threat model) and a per-PR security review skill, with findings validated in the run's sandbox before they are raised. Keep the threat model as a file in the app repo so humans can edit it, as Daybreak does.
- **(b) Limiting blast radius:** follow the CI warning literally: a scanning run reads untrusted code and executes reproducers, so it gets the same credential-free sandbox as any run, never deployment credentials, and its output is an agent-raised request or draft PR (untrusted, never auto-merged).
- **(c) Keeping it light:** solo and SMB clients can either point a hosted scanner like this at their GitHub repos (pay per token, no ops) or enable a built-in factory security lane; both end in draft PRs within the existing review budget. Start advisory, block merges only after reviewing real findings, as the docs advise.
