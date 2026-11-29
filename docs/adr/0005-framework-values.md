# ADR-0005: Framework values

- **Status:** Accepted (2026-11-29, at the owner's request)
- **Date:** 2026-11-29
- **Spec:** [docs/values/README.md](../values/README.md)

## Context
The designs so far follow the same few ideas (thin, doors, vendor-neutral, proven open source, safe but autonomous, everyone builds), but those ideas were only implied by decisions. The owner asked for explicit values so every design follows them.

## Decision
1. The framework has nine values, each with a yes/no review test: see [docs/values/README.md](../values/README.md).
2. Every design's review checks the tests. A failed test is a blocker unless the Tensions table there says another value wins.
3. Changing a value needs a new ADR.

## Consequences
- Reviews get a short, shared checklist; a design that fails changes or records why in the [decision log](../decisions/README.md).
- Existing designs were the source of the values and are not re-reviewed now; they are checked at their next change.
- "Defer until named" is folded into "Thin by default". "Short and plain" is a writing rule in "How to use", not a value. "Protect human attention" and "The client owns it" stay: each has its own test.
