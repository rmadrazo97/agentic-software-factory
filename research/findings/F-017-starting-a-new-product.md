# F-017: Starting a new product — an ordinary app that starts empty; people own the first moves

> **Finding** · **ID:** F-017 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q29 · **Sources:** S-368 to S-387 · **Feeds:** [new-product design](../../docs/new-product/README.md)

## Conclusion
Practitioners fix the time and let scope vary. They start with a one-page pitch and the thinnest end-to-end slice [S-368, S-369, S-370, S-373]. They choose boring stacks, start with one monolith, and use the framework's own scaffolder [S-374, S-375, S-377, S-379]. They buy auth, payments and email, and deploy from day one with CI [S-372, S-383, S-384]. Going live is a human step: domain, live keys, data region and paid plans [S-384, S-385, S-386].

So the factory adds one skill (`core:new-product`) and nothing else. The order is:
1. a pitch
2. client-owned accounts and a region
3. a scaffold commit pushed by a person
4. `core:onboard`
5. the walking skeleton
6. the baseline checklist
7. a human go-live gate

Existing rules make the path safe: no run without `Policy.apps`; `.github/**` and deploys are human or client CI; there are no production credentials. v1 has one stack reference (Next.js, TypeScript, Postgres, Render) and no stack packs.

## Changelog
- 2026-11-29: created from the Q29 research and three Fable reviews.
