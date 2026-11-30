/** Refusal rule codes shared by adapters, fakes and contract suites. */
export const PREFLIGHT_RULES = {
  /** One per clear-list variable set on the host (invariant 3). */
  clearList: 'clear-list-variable',
  /** `.claude/**` or `.mcp.json` in the worktree differ from the protected head (invariant 5). */
  harnessConfig: 'harness-config-changed',
} as const;

/** `Sandbox.create` refusal codes (fail-closed checks of the runner's `create`). */
export const SANDBOX_CREATE_RULES = {
  leftoverProcess: 'leftover-process',
  hostReachable: 'host-reachable',
  hostMount: 'host-mount',
  /** A cron table, at job or linger flag exists for the run user (plan §3 "No cron, at or linger"). */
  scheduledJob: 'scheduled-job',
} as const;
