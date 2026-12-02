// v1.x CUR: the curator's branch space, on its own so code a default start loads (the development
// lane's open-PR count, `run/checks.ts`) can name it without importing `curator.ts`, which loads
// `@asf/curator` (inv-X-2).

/** The curator's branch prefix: one branch per proposal (`factory/context-review/<id>`). */
export const CURATOR_BRANCH_PREFIX = 'factory/context-review/';

/** True for a curator proposal's branch. Its pull request is the curator's, not a lane slot. */
export function isCuratorBranch(ref: string): boolean {
  return ref.startsWith(CURATOR_BRANCH_PREFIX);
}
