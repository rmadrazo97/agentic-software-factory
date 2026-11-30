# F-025: Model access — metered credentials for lanes; people bring their own seats through the doors

> **Finding** · **ID:** F-025 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q14 · **Sources:** S-464 to S-484, with S-356 to S-358, S-388 · **Feeds:** [model-access design](../../docs/model-access/README.md)

## Conclusion
Provider terms follow the account holder: liability, suspension and use classification all sit with whoever holds the account [S-464, S-466, S-469]. Workspaces and projects give each factory its own scoped key, spend cap and region [S-465, S-467]. The client's own cloud is an equal route [S-468 to S-470]. Claude plan logins are for people's own use in Anthropic's apps:
- third parties may not route requests through them
- automation and products use API keys or a cloud provider
- each seat belongs to one named person [S-471, S-478, S-480]

Open-source factories that stay within terms use metered keys, organisation billing or federated identity, and refuse subscription logins [S-474, S-475]. Account rotation is contested [S-477].

So the factory has two modes:
1. **Lanes use a metered credential the client owns.** The proxy holds it, in a provider account kept separate from the client's live product.
2. **People bring their own seats** through the CLI and MCP doors, and the factory never sees the token.

Plan API credits can top up lane funding. Lanes cannot run on Claude subscriptions. The model adapter injects only API-key or federated credentials, so a subscription token cannot drive a lane.

## Changelog
- 2026-11-30: created from the Q14 research and three Fable reviews, checked against the framework values (ADR-0005).
