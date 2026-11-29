# Sentry: Issue Grouping (fingerprints, stack-trace grouping, AI-enhanced grouping)

> **Source record**
> - **ID:** S-289
> - **Author / org:** Sentry (Functional Software, Inc.), product documentation
> - **Type:** platform/repository (product docs)
> - **Date:** unknown (living documentation page)
> - **URL:** https://docs.sentry.io/concepts/data-management/event-grouping/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the main grouping page was read in full; the subpages with fingerprint-rule and stack-trace-rule syntax and the AI-grouping threshold were not read
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
Sentry is the reference product for turning a flood of machine-detected events into a short list of issues a human can work through. Every event gets a fingerprint; events with the same fingerprint are one issue. The default fingerprint comes from the stack trace (application frames only), then the exception type and value, then the message; teams can override it with fingerprint rules, stack-trace rules or SDK code, and can merge issues by hand. An optional AI layer embeds new errors and merges a semantically similar one into an existing issue, but never splits existing groups. Changes to the algorithm are versioned and only affect new events. This is a well-tested design for the dedupe step of agent-raised work.

## Detailed notes
**Core rule.** Every event has a fingerprint; same fingerprint, same issue. Errors are fingerprinted from `stacktrace`, `exception` and `message`; transactions from spans.

**Default priority.** (1) explicit fingerprint, (2) stack trace, (3) exception type and value, (4) message. Each issue shows which of these grouped it ("Event Grouping Information").

**Stack-trace grouping.** Uses only frames the SDK marks as in-app, so differences in library frames do not split issues. Per frame: module, normalised filename, normalised context line. Known problems: minified JavaScript (fix with source maps) and extra frames from decorators (hide them in the SDK).

**Fallbacks.** Without a stack trace: exception type and value (less reliable because messages vary). Without those: the message with parameters stripped, else the full message.

**Versioning.** Grouping changes ship as new algorithm versions; they apply to new events only, so existing issues are never regrouped. New projects get the latest version.

**Built-in rules.** Sentry ships fingerprint rules for error families that otherwise explode into many similar issues (chunk-load errors, hydration errors), shown as "Sentry Defined Fingerprint". Custom rules win over built-in ones.

**AI-enhanced grouping.** Runs only when the default algorithm would create a new group. It embeds the message and in-app frames with a transformer text-embedding model, compares against the project's existing embeddings, and merges the new error into an existing issue if it is within a similarity threshold. It never splits issues grouped by fingerprint, does not apply to fully custom fingerprints, and merged fingerprints are listed under "Merged Issues"; unmerging stops them being grouped again. (Model and threshold not stated on this page.)

**Customisation ladder** (least to most complex): merge issues manually; project fingerprint rules; project stack-trace rules; SDK-side fingerprints. None of these rewrite existing issues. Transaction (performance) grouping is not customisable.

## Key quotes
1. "A fingerprint is a way to uniquely identify an event, and all events have one." (Overview)
2. "Events with the same fingerprint are grouped together into an issue." (Overview)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 intake plane: alerts → normalized event bus → triage/classify → dedupe | Sentry's production design: fingerprint every event, group by fingerprint, optional semantic merge, manual merge/unmerge | ✅ confirmed as a workable pattern; adds detail on how |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** every agent-raised item carries a **deterministic fingerprint** built from its evidence: detector/rule id + normalised location (repo, file, symbol, not line number) + category. An item without a fingerprint cannot be filed.
- **(b) Dedupe and noise control:** before creating a work item, the intake step looks up the fingerprint; a match **adds an occurrence** (count, last seen, new evidence) to the existing item instead of creating a new one. Semantic (embedding) matching is a second pass that may only merge into an existing item, never split, and every merge is reversible and recorded ("Merged issues"). Changing the fingerprint scheme is versioned and only affects new findings, so a rules change never re-floods the queue. Ship built-in rules for known noisy families (e.g. flaky-test failures, dependency CVEs that share an advisory).
- **(c) Prioritisation and budgets:** occurrence count and spread (how many places, how many runs) become ranking inputs for the digest, so one item seen 40 times ranks above 40 separate items.
- **(d) Human triage and approval:** humans act on issues, not events; manual merge/unmerge is the triager's tool and feeds back into fingerprint rules.
- **(e) Routing into lanes and tiers:** the fingerprint's category picks the lane (runtime errors → lane B; code-quality findings → lane A backlog), and the intake records which grouping method matched, so routing decisions are auditable.
