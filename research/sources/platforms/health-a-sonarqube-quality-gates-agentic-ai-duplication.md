# SonarQube quality gates: "Introduction to quality gates" (Sonar way, new code, fudge factor), "Quality gate for agentic AI" (Sonar way for agentic AI), "Set your AI standards" (AI Code Assurance), the earlier "Quality gates for AI code" page, and the duplication and complexity metric definitions

> **Source record**
> - **ID:** S-397
> - **Author / org:** SonarSource (SonarQube Server documentation)
> - **Type:** platform/repository (product documentation)
> - **Date:** pages for SonarQube Server 2026.5 (agentic AI gate, "latest" quality-gate intro and metric definitions), 2026.4 (AI standards overview) and 2026.2 (the earlier "Sonar way for AI code" gate); no page dates given
> - **URL:** https://docs.sonarsource.com/sonarqube-server/latest/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates/ + https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/ai-code-assurance/quality-gate-for-agentic-ai + https://docs.sonarsource.com/sonarqube-server/2026.4/quality-standards-administration/ai-code-assurance/overview + https://docs.sonarsource.com/sonarqube-server/2026.2/quality-standards-administration/ai-code-assurance/quality-gates-for-ai-code + https://docs.sonarsource.com/sonarqube-server/user-guide/code-metrics/metrics-definition (Markdown versions via the `.md` suffix)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (the five pages listed; the "Quality profiles for agentic AI" page and the "agent-centric development cycle" pages were not read)
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (copyrighted documentation)

## Summary
SonarQube is the most widely deployed static-analysis gate, and its docs show how a mature vendor turns code health into a merge rule. The core idea is **gate the new code, not the legacy**: the default "Sonar way" gate fails a PR on any new issue, coverage of new code under 80%, or more than 3% duplicated lines in new code, and ignores small changes (under 20 new lines) for the duplication and coverage conditions. In 2026 Sonar added a separate built-in gate for agent-written code, "Sonar way for agentic AI", which keeps 80% coverage and 3% duplication but drops security-hotspot review, tolerates minor maintainability issues, and adds a **dependency-risk** condition because agents install packages unvetted. Sonar's stated reason: standards tuned for humans don't fit agents, which fail in different places. Gate status can be posted to the PR and block the merge, or fail CI.

## Detailed notes
**Quality gates (introduction page).**
- A quality gate is a set of conditions checked at analysis; code passes or fails. Each project has one gate; an instance default applies otherwise.
- Built-in, read-only **Sonar way**, all on new code: (1) no new issues, and Reliability, Security and Maintainability ratings no worse than A; (2) 100% of new security hotspots reviewed (hotspots are being phased out); (3) coverage on new code ≥ 80.0%; (4) duplicated lines on new code ≤ 3.0%.
- **New code:** depends on the branch's new code definition; for a pull request, new code is what changed relative to the target branch. Branch analysis applies overall-code and new-code conditions; PR analysis applies only new-code conditions.
- **Fudge factor:** duplication conditions are ignored until there are at least 20 new lines, coverage conditions until there are at least 20 new lines to cover; on by default, overridable per project.
- **Use in delivery:** status shown on project pages; for PRs it can be shown in the repository platform and used to block merges; it can also fail the CI pipeline.

**Sonar way for agentic AI (2026.5).**
- Built-in gate "optimized for agent centric development lifecycles where AI agents are generating or modifying code", meant to balance protection and velocity; it replaces the earlier *Sonar way for AI Code* gate (projects on that gate are now marked legacy).
- Six conditions on new code: no new Reliability issues ≥ Low; no new Security issues ≥ Low; no new Maintainability issues ≥ Medium; no new Dependency Risks ≥ Low; coverage ≥ 80%; duplication ≤ 3%.
- Dependency Risks need the separately licensed Advanced Security (SCA, SBOM); without it the condition is skipped. Rationale given: agents may autonomously install packages without manual vetting.
- Recommended with the *Sonar agentic AI* quality profile (rule set). Can be copied and edited; any custom gate can be marked "Qualify for AI Code Assurance".

**AI Code Assurance (2026.4 overview).**
- Three steps: label the project "Contains AI-generated code", apply an AI-qualified gate, optionally publish an AI Code Assurance badge.
- Stated rationale: Sonar way was tuned for human developers; holding agent code to the same standards "can introduce potential risks" because AI "often does better where humans fail but fails in areas that humans tend to do well." Recommended checks: reduce complexity, remove bugs, eliminate injection vulnerabilities.

**Earlier gate, Sonar way for AI code (2026.2).**
- Seven conditions: new code (no new issues, all new hotspots reviewed, coverage ≥ 80%, duplication ≤ 3%) **plus overall code** (Security rating A, all hotspots reviewed, Reliability rating C).
- Advice: AI code may already exist outside the new-code window, so also put conditions on overall code, and consider an overall coverage condition. (In SonarQube 10.7 the plain Sonar way gate was enforced on projects marked as containing AI code.)

**Metric definitions.**
- Duplicated lines density = duplicated lines / lines × 100, also computed for new code.
- A duplicated block (non-Java): at least 100 successive duplicated tokens spread over at least 10 lines (30 for COBOL, 20 for ABAP); Java: at least 10 successive duplicated statements. Indentation and string-literal differences are ignored. Not supported for Terraform and similar IaC, or CSS.
- Complexity: cyclomatic complexity (1 + conditional branches per function) and cognitive complexity (how hard the control flow is to understand).

## Key quotes
1. "Traditional quality profiles and quality gates like *Sonar way* were tuned for human developers." (Set your AI standards, 2026.4)
2. "AI often does better where humans fail but fails in areas that humans tend to do well." (Set your AI standards, 2026.4)
3. "Managing these dependency risks is critical because agents may autonomously install packages without manual vetting, which escalates the risk." (Quality gate for agentic AI)
4. "It’s possible that AI-generated code exists in your overall code, outside of the scope of your new code definition." (Quality gates for AI code, 2026.2)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-141 (GitClear) recommends "put a tripwire on duplicate blocks" | Sonar's default and agentic gates already fail new code with > 3% duplicated lines (blocks of ≥ 100 tokens / 10 lines) | ✅ an off-the-shelf tripwire exists |
| S-394: Cursor adopters' SonarQube warnings rose 30% and cognitive complexity 42% | The same analyzer's gate would block *new* issues at PR time if enforced; the study's projects evidently did not enforce it | ✅ consistent (gate vs. observation) |
| F-006: fixed checks set the ceiling, failed checks force full review | A failed quality gate can block merge through the forge or fail CI | ✅ same mechanism |

## Relevance to our framework
- **(a) Pattern:** a *new-code ratchet*: conditions apply only to what this change adds, so legacy debt doesn't block work but nothing gets worse; a small-change exemption avoids noise; a stricter dependency condition for agent changes.
- **(b) Lightest adoption:** if the client runs SonarQube or SonarCloud, onboarding records its gate status as a required status in `mergeTiers.*.require` for every tier above "full review" (docs/agents: a missing or failed status means full review). The factory does not pick Sonar; it maps the capability "new-code quality gate" to whatever the client has (*Seams, not vendors*). For clients with nothing, the free path is jscpd's baseline plus linter rules (S-398, S-399). Sonar's 3% / 80% / 20-line defaults are good starting values to ship as defaults in the policy file.
- **(c) Values:** serves *Safe by structure* (CI decides, not a prompt), *Borrow proven parts* and *The client owns it* (the gate lives in the client's tool). The dependency-risk condition overlaps our security design (docs/security pins and package checks) and should not be duplicated. Strains *Thin by default* only if we require a Sonar licence; we must not.
