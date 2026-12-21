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
  // v0.6 (plan-v0.6 §3.2, §5; requests ahead-v06-e2b 1, ahead-v06-seatbox 1).
  /** No usable `/dev/kvm`: no microVM, so no run (decision 18, inv-50). */
  isolationUnavailable: 'isolation-unavailable',
  /** `opts.proxy` absent: no sandbox without its run's proxy (runtime 1, inv-47). */
  proxyRequired: 'proxy-required',
  /** The template build is not the pinned one, or `opts.image` names another. */
  templateMismatch: 'template-mismatch',
  /** `opts.proxy` is on the seat listener's port: the microVM would get the seat box's unread tunnel (inv-48). */
  seatListener: 'seat-listener',
  /** `opts.proxy.url` is not `http(s)://host:port` with an explicit port and no credentials. */
  badProxy: 'bad-proxy',
} as const;

/**
 * v0.6: refusal codes of `buildEgressPlan` and of `Proxy.start` (`ProxyRefused`). Messages carry a
 * field and index, never host text.
 */
export const EGRESS_PLAN_RULES = {
  badRunId: 'bad-run-id',
  /** A host with `*`, a port, a path, a user part or an IP literal, a single label, a local suffix (inv-53). */
  badHost: 'bad-host',
  seatHostInSandbox: 'seat-host-in-sandbox',
  /** Any inject rule while `INJECTION_MODE` is `off` (inv-54). */
  injectionOff: 'injection-off',
  /** An inject host outside `allowHosts`, or a mirror or seat host (identity 5). */
  injectHostNotAllowed: 'inject-host-not-allowed',
  badInjectRule: 'bad-inject-rule',
  /** `Proxy.start`: the plan fails its re-check (`planProblems`). */
  badPlan: 'bad-plan',
  /** `Proxy.start`: an inject rule's `secretRef` has no usable secret. */
  missingSecret: 'missing-secret',
  /**
   * v0.7 (plan-v0.7 §5, inv-64): a plan with both a model rule and a seat listener (a key rule and a
   * pass-through tunnel never share a run).
   */
  modelWithSeat: 'model-with-seat',
  /** v0.7: a model rule that fails its checks (host, exact paths, header, `maxOpenCalls`), or one that `INJECTION_MODE` forbids. */
  badModelRule: 'bad-model-rule',
  /** v0.7 `Proxy.start`: a model rule with no `ModelBinding` (meter and route), or a binding with no rule. */
  modelUnbound: 'model-unbound',
  /** v0.7: the MCP door rule is not a port and the MCP path (inv-69). */
  badMcpRule: 'bad-mcp-rule',
} as const;
export type EgressPlanRule = (typeof EGRESS_PLAN_RULES)[keyof typeof EGRESS_PLAN_RULES];

/**
 * GitHub lists at most this many files of a pull request; a list this long may be cut (shared by
 * `forge-github` and the service's auto-merge, which reads such a list as unknown).
 */
export const PULL_FILES_MAX = 3000;

/** Item 3b: the most failures `Forge.failureAnnotations` gives for one commit, and the most characters of a message. */
export const FAILURE_ANNOTATION_LIMITS = { max: 20, message: 2_000 } as const;

/**
 * Spec SA §4.2: the most people `Forge.collaborators` lists for one repository. The cap counts
 * people, not pages (GitHub: three pages of 100; an adapter with smaller pages reads more of them
 * up to this count). Past it the answer says `more`; it is never a reason to read without end.
 */
export const COLLABORATORS_LIMIT = 300;
