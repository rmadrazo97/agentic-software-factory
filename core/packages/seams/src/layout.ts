// The step folder layout every sandbox adapter and harness agree on. A step folder holds:
//   worktree/   the app checkout (git-initialised by putFiles); exec runs here
//   harness/    LaunchPlan.files (MCP config, kit text, schema); never exported
export const STEP_DIRS = { worktree: 'worktree', harness: 'harness' } as const;
/** How argv refers to harness files from the exec cwd (`STEP_DIRS.worktree`). */
export const HARNESS_DIR_FROM_CWD = '../harness';

/** Output caps of `Sandbox.exec`: longer output is cut, never an error. */
export const EXEC_STDOUT_CAP_BYTES = 1024 * 1024;
export const EXEC_STDERR_CAP_BYTES = 64 * 1024;

/** Caps the publish step applies to a worktree tar (WP-13 enforces; sandboxes need not). */
export const WORKTREE_TAR_CAPS = {
  maxEntryBytes: 10 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
  maxEntries: 50_000,
} as const;
