# V8-AM2 requests (decision 75: review-optional repos)

## 1. forge-github: report the force-push and deletion blocks (owner: forge-github, V8-OC1's path)

`BranchRules` (seams) gained two optional fields:

```ts
blocksForcePush?: boolean | null;  // a `non_fast_forward` rule applies to the branch
blocksDeletion?: boolean | null;   // a `deletion` rule applies to the branch
```

Absent or null reads as "not blocked" (fail closed). The §11 CI credential check
(`service/src/gates/ci-check.ts`) and the auto-merge switch (`gates/auto-merge.ts`) require both to
be `true` on a repo marked `apps.<name>.reviews: optional` whose reviews are relaxed. Until the
GitHub adapter sets them, such a repo fails §11 on real GitHub with `branch-force-push` and
`branch-deletion` (and auto-merge refuses `branch-rules`). Unmarked repos are unaffected.

Asked:
- `packages/forge-github/src/mapping.ts` `mapBranchRules`: `blocksForcePush: rules.some((r) => r.type === 'non_fast_forward')`,
  `blocksDeletion: rules.some((r) => r.type === 'deletion')` over the rules
  `GET /repos/{o}/{r}/rules/branches/{branch}` returns (every active ruleset, org ones too). If a
  rule's ruleset could be bypassed by the App, report `null` for that field as `appCanBypass` does,
  or keep it simple (presence only): the App bypass already fails §11 on its own.
- Update the expectations in `mapping.test.ts`, `forge.test.ts` (`branchRules(...).toEqual({...})`
  at lines ~307, 348, 367, 391) and the contract env's `defaultBranchRules` (ruleset 1 holds both
  rules, so `true`/`true`), and `live.test.ts` if it compares the whole shape.
