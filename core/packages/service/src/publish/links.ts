// Physical symlink resolution inside one tree (§7 steps 2–5; invariants 9, 11, 12).
//
// The tar reader checks each link on its own, lexically: `d/e -> b/../..` normalises to `.`. On
// disk the kernel resolves segment by segment, so with `d/b -> ..` the same link points two levels
// above the repo. Here a target is walked one segment at a time, and every prefix that is itself
// a link in the tree is expanded first, as the kernel does.

/** Most links followed while resolving one target (the kernel's limit is 40). */
export const MAX_LINK_HOPS = 40;

export type LinkResolution =
  | {
      ok: true;
      /** Repo-relative path the link reaches; `''` is the repo root. */
      path: string;
      /** Every repo-relative prefix the walk stood on, the final path included. */
      via: string[];
    }
  | { ok: false; problem: 'symlink-escapes' | 'symlink-loop' };

/**
 * Resolves the link at `path` (target `target`) against `links` (path → target of every link in
 * the tree). Targets are relative; an absolute one has already been refused by the tar reader and
 * is reported as escaping here too.
 */
export function resolveLink(path: string, target: string, links: ReadonlyMap<string, string>): LinkResolution {
  const stack = path.split('/').slice(0, -1);
  if (target.startsWith('/')) return { ok: false, problem: 'symlink-escapes' };
  let pending = target.split('/');
  const via: string[] = [];
  let hops = 0;
  while (pending.length > 0) {
    const seg = pending.shift() as string;
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return { ok: false, problem: 'symlink-escapes' };
      stack.pop();
      via.push(stack.join('/'));
      continue;
    }
    stack.push(seg);
    const here = stack.join('/');
    const next = links.get(here);
    if (next === undefined) {
      via.push(here);
      continue;
    }
    hops += 1;
    if (hops > MAX_LINK_HOPS) return { ok: false, problem: 'symlink-loop' };
    if (next.startsWith('/')) return { ok: false, problem: 'symlink-escapes' };
    stack.pop();
    pending = [...next.split('/'), ...pending];
  }
  const final = stack.join('/');
  if (via[via.length - 1] !== final) via.push(final);
  return { ok: true, path: final, via };
}

/** True when two resolutions of the same link lead to the same place by the same walk. */
export function sameResolution(a: LinkResolution | null, b: LinkResolution): boolean {
  if (a === null) return false;
  if (!a.ok || !b.ok) return !a.ok && !b.ok && a.problem === b.problem;
  return a.path === b.path && a.via.length === b.via.length && a.via.every((v, i) => v === b.via[i]);
}
