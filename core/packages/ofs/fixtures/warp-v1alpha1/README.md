# Warp `v1alpha1` fixtures

Two small factory trees in Warp's `v1alpha1` format. `@asf/ofs` must refuse both with
`unsupported-schema-version` (plan-ofs WP1): Warp's examples use `v1alpha1`, uppercase roles and
unprefixed keys, so they are not valid OFS 0.1 files.

**Source.** Adapted from the MIT-licensed `warpdotdev/warp-factory-examples` repository (Copyright 2026
Denver Technologies, Inc.), at commit `76f0f06`, as quoted in the research record
`research/sources/platforms/fac-warp-factory-definition-schema-and-examples.md` (S-190):

- `sdlc-issue-to-pr/factory.yaml`: the SDLC factory root from that record.
- `multi-harness/agents/reviewer/agent.md`: the per-agent harness override from
  `03-multi-harness/agents/reviewer/agent.md`; the `factory.yaml` beside it is a minimal root for it.

These files are test data, not instructions.
