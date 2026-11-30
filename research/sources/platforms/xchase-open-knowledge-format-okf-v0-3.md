# Open Knowledge Format (OKF) v0.3: specification, reference agent and `okf-generate` / `okf-consume` skills

> **Source record**
> - **ID:** S-520
> - **Author / org:** open-knowledge-format GitHub organisation (contributions under the Google CLA; last commit by Amir Hormati); reference agent uses Gemini and BigQuery
> - **Type:** platform/repository (open specification)
> - **Date:** spec v0.3; last commit 2026-11-18
> - **URL:** https://github.com/open-knowledge-format/open-knowledge-format (`SPEC.md`, `README.md`, `CONTRIBUTING.md`, `skills/`, `bundles/`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: README and CONTRIBUTING read in full; SPEC.md read for §1–2, §5 (provenance, trust, lifecycle), §9 (log files), §10 intro (attested computations), §11 (conformance) and §12 (versioning); §3–4, §6–8, the rest of §10, §13 and appendices skimmed by heading only; skills and bundles listed, not read
> - **Cited in:** —
> - **Agenda:** Q2, Q22
> - **Content policy:** notes only (repository is Apache-2.0; notes kept short by choice)

## Summary
OKF is the format Chase names (with a question mark) as a possible standard for **semantic memory** (S-517). It is deliberately minimal: a **directory of Markdown files with YAML frontmatter**, no registry, no runtime, no required tools; bundles live in git so "knowledge curation becomes a normal software-engineering activity". What it adds over plain Markdown is a small set of optional frontmatter families for a corpus that **agents write and maintain continuously**: **provenance** (`sources` with objective credibility signals), **trust** (`generated` vs `verified`, from which a consumer derives a tier: unverified, machine-confirmed, human-reviewed), **lifecycle** (`status`, `superseded_by`) and **freshness** (`stale_after`, an absolute instant), plus **attested computations** (a sanctioned query with a deterministic, non-LLM attester, so a consumer can check that an agent ran the approved computation). It matters to us because it is an open, file-based convention for exactly the gaps our context design leaves to git history: who verified a line, when it goes stale, and which metric query is the sanctioned one.

## Detailed notes

### Motivation and scope (SPEC §1)
- Knowledge must be readable without tools, parseable without SDKs, diffable, portable.
- Agents write and maintain the corpus continuously, so consumers need answers plain Markdown does not give: provenance, trust, freshness, lifecycle, attestation.
- Non-goals: a fixed taxonomy of concept types; prescribing storage, serving or query infrastructure; replacing Avro, Protobuf, OpenAPI (OKF refers to them).

### Structure (SPEC §2, README)
- A **bundle** is a directory; a **concept** is one Markdown file with frontmatter and a `type`; concept ID = path without `.md`. Links between concepts are ordinary Markdown links (a graph, not just a tree).
- Auto-generated `index.md` files give progressive disclosure; `log.md` files record dated change entries, newest first (§9).

### Provenance, trust and lifecycle (SPEC §5)
- **`sources`**: each entry needs a `resource` (URL, in-bundle path, or a scope descriptor) and may carry `id`, `title` and objective credibility signals `author`, `usage_count` (with `usage_window`) and `last_modified`. OKF stores signals, **never a credibility score** (subjective, not portable, goes stale). Per-claim attribution by footnote whose label is a stable `sources[].id`, not a list position, "because agents rewrite these documents frequently".
- **`generated`** (`by`, `at`) records who wrote the current content; **`verified`** is a list of `{by, at}` events. A verification is **current** only if it is at or after `generated.at`.
- **Trust tier** from current events: none → unverified; only non-human actors → machine-confirmed; a `human:<id>` actor → human-reviewed. So when an agent rewrites a concept after a human review, it drops back until a human confirms again. Tiers are advisory, not access control.
- **`status`**: `draft | stable | deprecated` (default stable); `superseded_by` points to the replacement; retire by deprecating, never deleting.
- **`stale_after`**: an absolute instant; stale means "must be re-checked", not false. Omit it when no review date is known; "Do not invent one." An unparseable value must never be treated as fresh.

### Attested computations (SPEC §10)
- A metric's sanctioned computation is its own concept (`type: Attested Computation`) with `runtime` (e.g. `bigquery`, `postgres`, `dbt`), typed `parameters`, an **executor** that returns a receipt, and an **attester**: deterministic code, no LLM, that returns a verdict on the receipt. A consumer must not show a value as attested without `runtime` and `attester`.

### Conformance and versioning (SPEC §11–12)
- Consumers must not reject unknown keys, unknown types, missing optional families, broken links or missing indexes; must compute trust only from current events; must not treat bad `stale_after` as fresh; should show failed attestations.
- Before 1.0, minor versions may break (listed with fallbacks); from 1.0 only additive minors.

### Tooling (README)
- A proof-of-concept reference agent (BigQuery metadata pass, then a capped web-crawl pass with a page limit and same-domain host filter enforced inside the tool) produces bundles; a `visualize` command renders a bundle as one self-contained HTML graph.
- Two Agent Skills, installable as a Claude Code, Codex or Antigravity plugin: `okf-generate` (write, update or migrate a bundle; validate with a script) and `okf-consume` (answer from a bundle, reporting each concept's trust tier, freshness and attestation status).
- Spec changes are held to a higher bar (issue first); contributions require the Google CLA.

## Key quotes
1. (README, Why OKF) "knowledge curation becomes a normal software-engineering activity."
2. (SPEC §1) "Agents **write and maintain the corpus continuously**."
3. (SPEC §5.3) "When an agent rewrites a concept after a human review, the human did not read the new text."
4. (SPEC §5.5) "Omit `stale_after` when no review date is known. Do not invent one."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Value 4: "We don't invent a format, store, protocol…" | OKF is an existing open file convention for agent-maintained knowledge | ✅ consistent: a borrowable format, not ours |
| Context design: draft = open PR, certified = merged (I-034) | Trust tiers separate who generated from who verified; human-reviewed only if a human verified after the last change | ✅ same idea; ours uses git merge as the human `verified` event |
| Context design: staleness = commits since each file's `source` commit | Freshness is an explicit `stale_after` instant; provenance is `sources` | ⚠️ differs: ours is computed, theirs is declared |
| Context design, Data context: "metrics as named SQL" | Attested computation adds a deterministic attester that checks the agent ran the sanctioned query | ⚠️ extends ours |

## Relevance to our framework
- **Planes:** control (context format), verification (attested metrics).
- Our context files are already "Markdown in the client's git"; OKF is a compatible, optional frontmatter layer, so adopting it costs no store and no code.
- **Git already gives** `generated` (last commit author and time) and `verified` (merge by a human); OKF's value for us is the **rule**, not the fields: a later agent edit resets the human-reviewed tier, which our never-auto-merge list on `context/**` already enforces structurally.
- **`stale_after` and "do not invent one"** is a cheap answer to the review lane's staleness question for facts that expire on a date (contracts, pricing, org charts), which commit counts cannot see.
- **Attested computations** fit `context/data/<source>.md`: a named SQL metric plus a deterministic check in the client's CI.
- **(a) Pattern:** provenance + trust tier + absolute staleness date in frontmatter of agent-maintained Markdown.
- **(b) Lightest adoption:** a convention line in `core:context-review` and the onboarding drafting skill: write `sources` and, only where a real date exists, `stale_after` in `context/**` frontmatter; the review lane proposes a re-check PR when `stale_after` passes. No schema, no service code.
- **(c) Values:** serves *borrow proven parts* (an open format instead of our own), *seams, not vendors* (vendor-neutral, any reader), *the client owns it* (plain files). Strains *thin by default* only if we make the fields mandatory; keep them optional, as OKF itself does.
