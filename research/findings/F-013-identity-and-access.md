# F-013: Identity and access — the sandbox holds nothing; the service brokers short-lived, endpoint-bound credentials

> **Finding** · **ID:** F-013 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q26 · **Sources:** S-291 to S-312 · **Feeds:** [identity design](../../docs/identity/README.md), factory-as-code `Policy.apps.<name>.credentials` · **Revises:** F-004 (runs act *for* the requester, not *as* them)

## Conclusion
None of the 11 agent frameworks surveyed gives an agent its own identity; they rely on MCP authorization (OAuth) or their own token stores [S-298, S-299]. The large platforms (Entra Agent ID, AgentCore, Google) and the IETF AIMS draft converge on one shape: an identity per agent or run, a human sponsor, short-lived credentials, and an LLM that never sees them [S-291, S-296, S-297]. Proven open source covers each part: SPIFFE/SPIRE (CNCF graduated), OpenBao (MPL-2.0), forge app tokens, and credential-injecting proxies [S-292, S-293, S-294, S-309, S-310, S-311]. The agent-specific pieces (OpenShell, Keycloak agent delegation, gitsign on GitHub) are still pre-1.0, in preview, or not shown as verified on GitHub [S-301, S-309, S-312].

So the factory keeps credentials **out of the sandbox**. The service starts each sandbox behind its own Envoy proxy, injects test credentials bound to host, method and path, keeps forge access to itself, and logs every issue. Runs get test credentials only; deploy is CI. The only new spec surface is one Policy field (names only) and nine invariants. SPIRE, OpenBao and the client's IdP are added only at sizes where someone operates them.

## Changelog
- 2026-11-29: created from the Q26 research and three Fable reviews.
