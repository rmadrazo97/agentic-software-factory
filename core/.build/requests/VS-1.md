# VS-1 Triggers: requests (plan-v0.8-security §5)

1. **`@asf/service` depends on `@asf/webhooks`** (owner: VS-0 / coordinator; VS-6 needs it). The
   service's `package.json` gains `"@asf/webhooks": "workspace:*"`, its `tsconfig.json` a reference
   to `../webhooks`, then one `pnpm install`. Until then `service/src/triggers/hooks.ts` is written
   against `@asf/api` types only: `hooksIntakeOptions(ctx, deps)` returns exactly what
   `createHookIntake` takes (structurally), and VS-6 calls
   `createHookIntake(hooksIntakeOptions(...))` then `listenHooks(intake)` in `wiring.ts`.
2. **`spec/src/index.ts` exports** `effectiveAlertSources`, `type EffectiveAlertSource` and
   `isLogWatchSource` from `./effective.js` (one barrel line; not my file). Nothing in the service
   needs them yet (it uses `triggerAllowed(config, app, 'alert', hooks)`); the digest or `explain`
   may.
3. **Raise key: docs vs code** (VS-5's note). `docs/security/README.md` ("Production log watch") says
   `log:<app>:<rule>`; `@asf/api`'s `logRaiseKey` returns `log:<app>#<rule>`. Both pass
   `DEDUPE_KEY_PATTERN`. Recommend fixing the README: the code matches `scriptRaiseKey`'s
   `script:<script>#<hash>` form and VS-2's goldens use it. Neither file is VS-1's.
4. **Alert lanes in `factory.yaml`** (owner: VS-0 / VS-5). `packs/kit/log-watch/SETUP.md` step 3 tells
   the client to add `lanes.log-watch: { triggers: [alert], agent: security:log-triage }`, but
   `subset-table.ts`'s `laneTriggers` row still refuses any lane trigger but `request` and
   `session`, so that `factory.yaml` fails validation. Either admit an `alert` lane in the subset
   table (and give `EffectiveConfig` a slot for it), or drop the lane line from SETUP.md: VS-1's
   service path does not read one (the hook source's `lane` is the `scan` input's lane name, the
   agent comes from the source's field set, `Run.lane` is `maintenance`).
5. **`toRun` reads NULL as `''`** for an alert run's `workItemId`, `briefId` and `branch` (as for
   replay runs; `store/src/rows.ts`, not mine). Callers of `listRuns` must not treat `''` as an item.
6. *(optional)* `REJECT_REASONS` could gain `unknown_rule`; VS-1 answers a rule missing from
   `rules.yaml` with `bad_shape` (400), counted and signalled like any other bad body.
