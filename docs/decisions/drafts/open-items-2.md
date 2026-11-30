# Open design items to close, round 2 (2026-11-29)

Owner's instruction: close open questions with Fable; keep the main idea, **simplicity and lightness**. Business questions stay with the owner. Security and telemetry questions are closed by their own consolidators.

| # | Item | Where |
|---|---|---|
| 16 | Line A (our managed line) as one VM per client, though ADR-0001 says multi-tenant | docs/runtime/README.md (open questions), docs/adr/0001-two-delivery-models.md, research/sources isolate-* (S-348: silo vs pool) |
| 17 | No live preview environments in v1, though ADR-0003 relies on previews | docs/runtime/README.md, docs/adr/0003-doors-not-a-harness.md |
| 18 | Solo needs an always-on KVM host for `isolation: vm`; otherwise `gvisor` without nested Compose | docs/runtime/README.md |
| 19 | Docker Sandboxes (`sbx`, free, not stated open source) as default local microVM, or spike E2B Embed first | docs/runtime/README.md |
| 20 | Signals: built-in pattern masking by default, or opt-in only | docs/signals/README.md |
| 21 | Signals: cross-app items get comments only and a person completes them | docs/signals/README.md |
| 22 | Signals: should the factory ever draft customer replies | docs/signals/README.md |
