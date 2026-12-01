// @asf/tracker-github: the tracker door on GitHub Issues (plan v0.8 §3.2, V8-3). Only
// `service/src/wiring.ts` imports it.
export { formatKey, ISSUE_LIMITS, issueNumberOf, MERGED_LABEL } from './mapping.js';
export {
  DEFAULT_API_BASE_URL,
  DEFAULT_KEY_PREFIX,
  DEFAULT_LABEL,
  DEFAULT_WEB_BASE_URL,
  type GitHubTrackerOptions,
} from './options.js';
export * from './proposed-contract.js';
export { createGitHubTracker, GitHubTracker } from './tracker.js';
