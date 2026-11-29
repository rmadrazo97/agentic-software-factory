# actions/starter-workflows (README, `ci/node.js.yml`, `code-scanning/dependency-review.yml`) + GitHub Docs "GitHub security features" (what is free on which plan)

> **Source record**
> - **ID:** S-382
> - **Author / org:** GitHub
> - **Type:** platform/repository  (folder: `platforms/`)
> - **Date:** repository last commit 2026-08-03 (shallow clone); docs page undated
> - **URL:** https://github.com/actions/starter-workflows + https://docs.github.com/en/code-security/getting-started/github-security-features (+ https://docs.github.com/en/actions/how-tos/write-workflows/use-workflow-templates)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ starter-workflows README and the two named templates read in full (repo clone); 🟡 "GitHub security features" and "Use workflow templates" read through a fetch summary, not line by line
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (starter-workflows is MIT; GitHub Docs are CC BY 4.0; we keep notes and short quotes)

## Summary
GitHub offers "workflow templates" (starter workflows) from the `actions/starter-workflows` repository in the Actions tab of every repo. Templates are tagged with languages and tech stacks, and matching templates are shown more prominently, so a new repo gets a ready CI file (install, build, test on PR and push to the default branch) with one click. The repository is in maintenance: GitHub no longer takes contributions. On the security side, Dependabot alerts, security updates and version updates are on all plans; secret scanning, push protection, code scanning (CodeQL) and dependency review are free for **public** repositories but need paid Secret Protection or Code Security for private ones. For a new private product, that makes Dependabot the free default and the rest a billing decision.

## Detailed notes

### starter-workflows repository
- Directories: `ci` (53 templates in our clone), `deployments` (29, mostly AWS, Azure, Google Cloud, IBM, Tencent, OpenShift, Terraform; no Fly, Render or Vercel templates), `code-scanning` (76), `automation` (5), `pages` (9).
- Each template is a YAML file plus a `properties.json` with name, description, icon, creator and categories. Categories include continuous-integration, deployment, testing, code-quality, code-review, dependency-management, monitoring.
- Language and tech-stack categories drive matching: "templates that match the language and tech stacks will feature more prominently". Languages come from GitHub Linguist; tech stacks from a separate list.
- Variables substituted at creation: `$default-branch`, `$protected-branches`, `$cron-daily` (a random daily time).
- Templates can be hidden for testing with a `preview` label.
- Status note in the README: GitHub is "not taking contributions" to the repo; it still ships security updates and fixes major breakages.

### Example: `ci/node.js.yml`
- Triggers on push and pull request to the default branch; one `build` job on `ubuntu-latest` with a Node matrix of 18.x, 20.x, 22.x; steps `actions/checkout@v4`, `actions/setup-node@v4` with npm cache, then `npm ci`, `npm run build --if-present`, `npm test`.
- Observations (ours, from reading the file): actions are pinned to major tags, not commit SHAs (contrast S-209, S-215), the workflow sets no `permissions:` block, and the matrix still lists Node 18.

### Example: `code-scanning/dependency-review.yml`
- Runs `actions/dependency-review-action@v4` on pull requests to default and protected branches with `contents: read` and `pull-requests: write` (for the PR comment summary). Commented options: `fail-on-severity`, `deny-licenses`.

### "Use workflow templates" (docs)
- The "Choose a workflow" page shows recommended templates; you can search or filter by category. Some templates reference secrets that must be added to the repo. Many have accompanying build-and-test guides.

### "GitHub security features" (docs, via fetch summary)
- **All plans, public and private:** Dependabot alerts and security updates; Dependabot version updates; security policy; security advisories (public repos); secret scanning alerts for partners (public repos and npm); push protection for users (protects you when pushing to public repos).
- **Free for public repos, paid for private:** with GitHub Secret Protection: secret scanning alerts for users, push protection; with GitHub Code Security: code scanning, dependency review, Copilot Autofix, CodeQL CLI.
- **Paid only:** AI-detected secrets, custom patterns, delegated bypass, security overview, custom Dependabot auto-triage rules, security campaigns.

## Key quotes
1. "These are the workflow files for helping people get started with GitHub Actions." (starter-workflows README)
2. "When a user views the available templates, those templates that match the language and tech stacks will feature more prominently." (starter-workflows README, Valid properties)
3. "right now we are not taking contributions." (starter-workflows README, Note)
4. "Available for public repositories by default." (GitHub security features, said of secret scanning, push protection, code scanning and dependency review)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-209 / S-215: pin actions to full commit SHAs | GitHub's own starter templates pin to major tags (`@v4`) | ⚠️ differs: a factory scaffold must re-pin templates, not copy them as-is |
| Onboarding step 1 detects existing CI (docs/onboarding) | Starter workflows are the default CI a greenfield repo would get; they are matched by Linguist language | ✅ consistent (same detection signal, S-242) |

## Relevance to our framework
- **(a) Idea to first spec:** whether the repo is public or private is a founder decision with a direct cost effect: secret scanning, push protection, CodeQL and dependency review are free only on public repos. The first spec (or the scaffold step) should ask once and record it.
- **(b) Stack and scaffold:** a stack pack can start from the matching starter workflow (the same Linguist signal onboarding already uses) but must harden it: SHA pins, an explicit least-privilege `permissions:` block, a supported runtime matrix. Dependabot (alerts, security updates, version updates, with a cooldown per S-126/S-351) is the free supply-chain default on any plan; this also satisfies ASVS L1 15.1.1/15.2.1 if the remediation time frame is written down (S-381).
- **(c) First deploy and handover:** GitHub's deployment templates cover the big clouds, not Fly, Render or Vercel, which deploy from their own Git integration (S-383). So the lightest first deploy is "CI on GitHub, deploy by the PaaS's Git integration", and the factory's CI file is the same one onboarding later detects as existing CI.
