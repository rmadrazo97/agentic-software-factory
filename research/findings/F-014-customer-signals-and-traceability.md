# F-014: Customer signals and traceability — signals stay in the client's tools; git carries only a key

> **Finding** · **ID:** F-014 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q27 · **Sources:** S-313 to S-332 · **Feeds:** [signals design](../../docs/signals/README.md), factory-as-code guardrails, [agent requests](../../docs/agent-requests/README.md)

## Conclusion
Support and product tools already turn a customer signal into evidence on a tracker item: a quote, a source link and the customer [S-313, S-315, S-316]. Trackers and release tools already trace issue → commit → release and react when an item is completed [S-320, S-322, S-323, S-327, S-328]. Customer text is attacker-writable, so it must stop before any privileged run [S-318, S-330, S-331].

So the factory builds no intake system. Any item a member did not create starts no run until a member accepts its brief (a generalised agent-requests invariant). Runs read only that brief. The service stamps an opaque tracker key on every commit and PR. A client-owned production deploy step completes the item per app, and a person replies to the customer.

## Changelog
- 2026-11-29: created from the Q27 research and three Fable reviews.
