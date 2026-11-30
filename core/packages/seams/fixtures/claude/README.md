# `claude -p --output-format json` fixtures — PROVISIONAL

**Status: provisional, written by WP-0b on 2026-11-30 before spike S0 ran.** None of these were
recorded from a real run. They follow the documented and commonly observed shape of the single
result object that `claude -p --output-format json` prints (Claude Code 2.1.x): `type: "result"`,
`subtype`, `is_error`, `num_turns`, `result`, `total_cost_usd`, `usage`, `modelUsage`,
`permission_denials`, `session_id`, and `structured_output` when `--json-schema` is given.
No real prompt was run to make them (`claude --help` was read for flags only).

Spike S0 (plan §5) replaces them with recorded output: the owner records one result per case on
the real VM and overwrites these files, keeping `cases.json` names. What S0 must confirm:

| Fixture | Assumption to confirm |
|---|---|
| `success-*.json` | `--json-schema` output arrives in `structured_output` (S0 question 2) |
| `success-result-text.json` | If it does not, the result text is the JSON (the parser's fallback) |
| `max-turns.json` | `subtype: "error_max_turns"` at the turn limit |
| `schema-failure.json` | `subtype: "error_max_structured_output_retries"` when the output never fits the schema |
| `plan-limit.json` | A plan limit is `is_error: true` with a "usage limit" message in `result` |
| `crash.json` | `subtype: "error_during_execution"` for a run that dies |
| `permission-denials.json` | Denied tools are listed in `permission_denials` |
| `version.txt` | `claude --version` prints `<semver> (Claude Code)` |

`cases.json` holds the `HarnessResult` each fixture must parse to; `harnessContract` checks every
adapter's `parseResult` against it. Model IDs are placeholders. Costs are invented numbers.
When S0 lands, set `"provisional": false` in `cases.json` and delete this status note.
