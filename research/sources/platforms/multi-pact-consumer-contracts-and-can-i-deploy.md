# Pact: consumer-driven contract testing, the Pact Matrix, `record-deployment` and `can-i-deploy` (independent deploys of clients and servers)

> **Source record**
> - **ID:** S-235
> - **Author / org:** Pact Foundation (docs.pact.io)
> - **Type:** platform/repository (official documentation)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://docs.pact.io/pact_broker/can_i_deploy (+ https://docs.pact.io/; raw source https://github.com/pact-foundation/docs.pact.io/blob/master/website/docs/pact_broker/can_i_deploy.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the can-i-deploy page read in full (raw Markdown); the Pact introduction page read through a fetch-tool summary only. Recording deployments/releases, provider verification, "Should you use Pact?" and pending/WIP pacts pages not read.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (license of the docs repository not confirmed), short quotes

## Summary
Pact tests integrations between applications (HTTP and messages) with **consumer-driven contracts**: the consumer's own tests generate a contract of concrete request/response examples ("contract by example"), the provider verifies it, and only what consumers actually use is tested. The Pact Broker keeps a **matrix** of which consumer and provider versions were verified against each other, and deployment scripts call `record-deployment` so the Broker knows which version of each app runs in each environment. Before every deploy, `can-i-deploy` answers whether this exact version is compatible with everything already in the target environment (exit code 0 or 1), which replaces deploying pre-tested sets of applications together. For a factory changing clients and servers in separate repos, this is a mechanical, stack-agnostic gate on rollout order.

## Detailed notes

### Why
- You need to know whether the version about to be deployed is compatible with the versions of the other apps already in that environment. Deploying pre-tested sets together creates a bottleneck: fast work on one app is held back by slow work on another.
- Intro page: provider-only testing against an OpenAPI document doesn't prove consumers call the provider correctly, which is the gap consumer-driven contracts fill. Especially valuable with many microservices.

### Pact Matrix
- Table of every consumer version × provider version tested together, with pass/fail. Consumer version recorded when it publishes a pact; provider version and result recorded when it verifies. Reading from a known deployed version shows which counterpart versions are safe.

### Recording deployments
- After each successful deploy, notify the Broker: `pact-broker record-deployment --pacticipant Bar --version 56 --environment production` (also `record-release` for released artifacts such as mobile apps). Older Brokers use tags (`create-version-tag`), no longer recommended. Recommended in pre-production environments too. Environments (`test`, `production`) are created in the Broker.

### can-i-deploy
- `pact-broker can-i-deploy --pacticipant Foo --version 23 --to-environment production`. Checks the matrix for a successful verification between the candidate and every integrated version already deployed there.
- Exit 0 = safe ("Computer says yes"), exit 1 = not safe; output lists each integration and the verification URL.
- Options: poll/retry while a webhook-triggered provider verification is still running; ignore specific integrations (e.g. a provider without tests yet); dry run (always succeeds, to validate the pipeline before enforcing).
- Several apps at once: `--pacticipant Foo --version X --pacticipant Bar --version Y` ("can I deploy these together?"); mobile case with `--all prod` for every version of a consumer still in production.
- Advice: pass an exact `--version` to avoid race conditions; add `--to`/`--to-environment` so the Broker discovers new integrations in that environment.

### Pipeline pattern
- Before each deploy step: `can-i-deploy`; stop the pipeline on failure. After each deploy: `record-deployment`. Same in every environment so the Broker's view stays current.

## Key quotes
1. "you need to know whether or not the version you're about to deploy is compatible with the versions of the other apps that already exist in that environment" (introduction)
2. "deploying sets of pre-tested applications together, creating a bottleneck" (introduction)
3. "(exit code 0 means yes!)" (Using can-i-deploy)
4. "Using a specific version is the easiest way to ensure you get an accurate response that won't be affected by race conditions." (Recommendations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Merge tiers use fixed checks only (paths, size, status checks); a model may raise review, never lower it (factory-as-code spec) | can-i-deploy is exactly such a fixed, exit-code check that can be wired as a required status | ✅ consistent |

## Relevance to our framework
- **(a) Assessing/onboarding an existing codebase:** during assessment, record whether apps already have contracts (Pact files, OpenAPI/AsyncAPI specs) and a broker; their absence is a risk flag for autonomous cross-app work and a candidate first improvement.
- **(b) Declaring stacks and apps as code:** apps in `.factory/` can declare their integrations (`consumes`/`provides` with a contract reference), so the factory knows which pairs need verification; the broker remains the source of truth for versions and environments (derived state, not in files).
- **(c) Sharing context across apps:** a contract is the smallest shared context between a client and a server; the agent changing the server reads the consumer contracts rather than the consumer's whole repo.
- **(d) Stack-agnostic:** Pact has implementations across languages and the gate is a CLI exit code.
- **Fit with `.factory/`:** add "contract verified / can-i-deploy passes" as a `require` entry in Policy `mergeTiers` for changes touching API surfaces, and encode rollout order (consumers tolerant first, provider after) in a `cross-app-change` skill. This lets autonomous lanes ship client and server changes independently without a release train.
