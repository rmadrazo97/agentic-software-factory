// What may enter the `ask` mount (ASK-1; design "Asking" 2): `AGENTS.md` and `context/**`, never
// code, minus `dataBoundaries.deny` (the rules are api `contextRefusal`), and never a recent note.
import { type ContextRefusal, contextRefusal, isRecentNotePath } from '@asf/api';

export { CONTEXT_DIR, CONTEXT_FILE, NOT_CONTEXT_SEGMENTS } from '@asf/api';

/** Why a path is not mounted, or null when it may be. */
export type MountRefusal = ContextRefusal | 'recent';

/**
 * `contextRefusal`, then the recent notes (`context/recent/`, at the repo root and at each app root):
 * what was answered lately is a hint for planning, not a fact to quote.
 */
export function mountRefusal(
  path: string,
  deny: readonly string[],
  scope: readonly string[] = [],
): MountRefusal | null {
  return contextRefusal(path, deny, scope) ?? (isRecentNotePath(path, rootsOf(scope)) ? 'recent' : null);
}

/** The app roots in a context-review scope (api `contextReviewScope`: `<root>/context/**\/*.md`). */
function rootsOf(scope: readonly string[]): string[] {
  const end = '/context/**/*.md';
  return scope.filter((g) => g.endsWith(end)).map((g) => g.slice(0, -end.length));
}

export function isMountable(path: string, deny: readonly string[], scope: readonly string[] = []): boolean {
  return mountRefusal(path, deny, scope) === null;
}
