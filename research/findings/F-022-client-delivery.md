# F-022: Client delivery — an eight-number heartbeat from data we already hold; handover judged by what client people can do

> **Finding** · **ID:** F-022 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q6, Q20, Q15, F-005 · **Sources:** S-422 to S-435, with S-014, S-057 · **Feeds:** [delivery design](../../docs/delivery/README.md)

## Conclusion
Self-reported speed misleads: in METR's study, developers felt faster with AI but were measured slower [S-429]. AI raises throughput, but it also raises instability and review load [S-431, S-432, S-434, S-435]. Measurement frameworks pair dimensions that check each other and avoid per-person numbers [S-430, S-433]. Understanding lives in people, not documents. A program stays "alive" only while people who hold its theory control changes [S-422, S-427, S-428]. Handovers work through paired real work, reverse shadowing and drills [S-424, S-425]. Projects survive losing key people only when others hold merge rights [S-426].

So the heartbeat is eight numbers, computed from the run log, the forge and the release status:
- released and lead time
- fail rate
- review wait and merge rate
- model cost and review minutes per accepted change
- health-gate trips

Each number:
- uses the same definitions as the client's own baseline
- shows only above 10 events
- never shows per-person data

Handover is three exit checks plus `CODEOWNERS`, run from month one in the existing `HANDOVER.md`. The client holds the database dump and the image from week one. With no active `.factory/**` owner for 8 weeks, auto-merge stops.

## Changelog
- 2026-11-30: created from the handover and heartbeat research and three Fable reviews, checked against the framework values (ADR-0005).
