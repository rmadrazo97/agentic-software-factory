# WP-2 requests (optional; nothing is blocked)

## 1. `EffectiveLane.name`: widen the literal to the lane's name
- What: in `packages/api/src/config.ts`, `name: 'development'` fixes the request lane's name, so WP-2 refuses a request lane named anything else (`unsupported-in-v0.1`). The full spec lets lanes have any DNS-label name.
- Why: a later rung (or the owner) may name the lane otherwise; the literal makes that a schema-free narrowing that only an api change removes.
- Diff (when wanted):
  ```diff
  -  name: 'development';
  +  /** The request lane's name in factory.yaml. */
  +  name: string;
  ```
  WP-2 then drops the name check in `subset-table.ts` (`laneEntry`) and sets `name` from the lane key in `effective.ts`.
- Workaround in place: the request lane must be named `development` (as in plan §9).
