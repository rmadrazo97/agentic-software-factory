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

- Applied by wave-0 owner 2026-11-30: `EffectiveLane.name: string`. Spec still narrows to `development` until WP-2 drops the check in `subset-table.ts` and sets the name in `effective.ts` (spec/src untouched). `Run.lane` / `LANES` stay lane kinds (`development` = the request lane).
