// Resolve layer, packs (plan-v0.3 §3.5, invariant 24): `factory.lock` must agree with
// `factory.yaml`'s `packs.core` (git URL and ref), and the URL must pass `packs.allow` (the built-in
// default, official packs only, unless a local policy sets the field). The locked entry becomes
// `EffectiveConfig.pack`. With `packs.core` declared and no lock, nothing is refused: the
// configuration applies with no pack, so every run fails start check `lock` until the lock pull
// request is merged (no built-in fallback). A lock that disagrees is refused.
import type { LockedPack, PolicySpec, SpecProblem } from '@asf/api';
import { SECURITY_PACK_ALIAS } from '@asf/api';

/** v1.x NPR: the new-product add-on's alias (an `ADD_ON_PACKS` entry). */
const NEW_PRODUCT_ALIAS = 'new-product' as const;

import { treePolicy } from '../combine.js';
import { CORE_PACK_ALIAS, LOADED_ADD_ON_PACKS } from '../core-pack.js';
import type { Factory } from '../generated/factory.js';
import type { SpecNotice } from '../problems.js';
import { notice, problem, quote } from '../problems.js';
import type { Tree } from '../tree.js';
import { packUrlAllowed } from './allow.js';
import { lockOf } from './lock.js';

export interface PackResolution {
  problems: SpecProblem[];
  notices: SpecNotice[];
  /** The locked `core` entry when the lock is present and agrees; else null. */
  pack: LockedPack | null;
  /**
   * v0.8 agentic defence (VS-6): the locked `security` add-on entry, only when the core pack
   * resolved, `factory.yaml` declares `packs.security` with the same git and ref, and its URL passes
   * `packs.allow`. Absent otherwise (the add-on is off; nothing is refused for it here).
   */
  security?: LockedPack<'security'>;
  /**
   * v1.x NPR (wave 3 wiring): the locked `new-product` add-on entry, on the same terms as `security`
   * (the core pack resolved, `packs.new-product` declared with the same source and ref, the URL
   * passes `packs.allow`). Absent otherwise.
   */
  newProduct?: LockedPack<'new-product'>;
  /** AU-19: the locked `visual` add-on entry, on the same terms as `newProduct`. Absent otherwise. */
  visual?: LockedPack<'visual'>;
  /** The effective `packs.allow`. */
  allow: string[];
}

/** AU-11: two `path`s name the same folder (both absent: the repo root). */
function samePackPath(a: string | undefined, b: string | undefined): boolean {
  return (a ?? null) === (b ?? null);
}

const FIX_LOCK = 'Run `factory install --update` and merge the lock change.';
const FIX_ALLOW = 'Point packs.core.git at an allowed source, or allow it with a packs.allow line in a local policy.';

/**
 * The effective `packs.allow`: local lines replace the official default; listed pack policies
 * (once the pack is loaded) can only narrow it.
 */
export function packsAllowOf(tree: Tree, packs: readonly PolicySpec[] = []): string[] {
  return treePolicy(tree, packs).packs?.allow ?? [];
}

export function resolvePacks(tree: Tree, packPolicies: readonly PolicySpec[] = []): PackResolution {
  const out: PackResolution = { problems: [], notices: [], pack: null, allow: [] };
  const f = tree.factory;
  if (tree.mode !== 'factory' || !f) return out;
  out.allow = packsAllowOf(tree, packPolicies);
  const declared = (f.parsed.value as Factory).spec.packs?.[CORE_PACK_ALIAS];
  const corePath = ['spec', 'packs', CORE_PACK_ALIAS];

  if (declared && !packUrlAllowed(declared.git, out.allow)) {
    out.problems.push(
      problem(
        'resolve',
        'resolve.pack-not-allowed',
        f.path,
        f.parsed.locate([...corePath, 'git']),
        `pack core's git URL ${quote(declared.git)} does not pass packs.allow`,
        FIX_ALLOW,
      ),
    );
  }

  const lockFile = tree.lock;
  if (!lockFile) {
    if (declared) {
      out.notices.push(
        notice(
          `${tree.base}factory.lock`,
          null,
          'lock-missing',
          'no factory.lock: no pack is applied and every run fails start check lock until `factory install --update` writes one',
        ),
      );
    }
    return out;
  }
  const read = lockOf(lockFile);
  if (!read.ok) {
    out.problems.push(...read.problems);
    return out;
  }
  // v1.x wave 1 fix (correctness review 5): a pinned add-on the service does not load is refused,
  // never silently ignored.
  const unloaded = Object.keys(read.lock.packs).filter(
    (a) => a !== CORE_PACK_ALIAS && !LOADED_ADD_ON_PACKS.includes(a),
  );
  for (const alias of unloaded) {
    out.problems.push(
      problem(
        'resolve',
        'resolve.lock-pack-unsupported',
        lockFile.path,
        lockFile.parsed.locate(['packs', alias]),
        `the lock pins pack ${quote(alias)}, which the service does not load yet`,
        'Remove the pin until its module is wired.',
      ),
    );
  }
  if (unloaded.length > 0) return out;
  const locked = read.lock.packs.core;
  const lockLine = (k?: 'git' | 'ref') =>
    lockFile.parsed.locate(['packs', CORE_PACK_ALIAS, ...(k === undefined ? [] : [k])]);
  if (!declared) {
    out.problems.push(
      problem(
        'resolve',
        'resolve.lock-mismatch',
        lockFile.path,
        lockLine(),
        'the lock pins pack core, which factory.yaml spec.packs does not declare',
        FIX_LOCK,
      ),
    );
    return out;
  }
  for (const k of ['git', 'ref'] as const) {
    if (locked[k] !== declared[k]) {
      out.problems.push(
        problem(
          'resolve',
          'resolve.lock-mismatch',
          lockFile.path,
          lockLine(k),
          `the lock's ${k} ${quote(locked[k])} differs from factory.yaml's packs.core.${k} ${quote(declared[k])}`,
          FIX_LOCK,
        ),
      );
    }
  }
  // AU-11: a pack pinned from a folder of its repo (`path`): the lock and factory.yaml name the same
  // folder, or both name none (the repo root, as before).
  if (!samePackPath(locked.path, declared.path)) {
    out.problems.push(
      problem(
        'resolve',
        'resolve.lock-mismatch',
        lockFile.path,
        lockFile.parsed.locate(['packs', CORE_PACK_ALIAS, ...(locked.path === undefined ? [] : ['path'])]),
        `the lock's path ${quote(locked.path ?? '(the repo root)')} differs from factory.yaml's packs.core.path ${quote(declared.path ?? '(the repo root)')}`,
        FIX_LOCK,
      ),
    );
  }
  // A URL outside packs.allow (checked above) or a disagreeing lock leaves no pack.
  if (out.problems.length === 0) out.pack = locked;
  const sec = read.lock.packs[SECURITY_PACK_ALIAS];
  const secDeclared = (f.parsed.value as Factory).spec.packs?.[SECURITY_PACK_ALIAS];
  if (
    out.pack !== null &&
    sec &&
    secDeclared &&
    sec.git === secDeclared.git &&
    sec.ref === secDeclared.ref &&
    samePackPath(sec.path, secDeclared.path) && // AU-11
    packUrlAllowed(sec.git, out.allow)
  )
    out.security = sec;
  // v1.x NPR (wave 3 wiring; correctness review 5): the new-product pin is checked like the core
  // pin, never ignored: the lock and `factory.yaml` must agree (both or neither, same source and
  // ref) and the URL must pass `packs.allow`. Any disagreement refuses the version; agreement with a
  // resolved core pack turns the pack on.
  const np = read.lock.packs[NEW_PRODUCT_ALIAS];
  const npDeclared = (f.parsed.value as Factory).spec.packs?.[NEW_PRODUCT_ALIAS];
  const npPath = ['spec', 'packs', NEW_PRODUCT_ALIAS];
  const npLock = (k?: 'git' | 'ref') => lockFile.parsed.locate(['packs', NEW_PRODUCT_ALIAS, ...(k ? [k] : [])]);
  const before = out.problems.length;
  if (np && !npDeclared) {
    out.problems.push(
      problem(
        'resolve',
        'resolve.lock-mismatch',
        lockFile.path,
        npLock(),
        `the lock pins pack ${quote(NEW_PRODUCT_ALIAS)}, which factory.yaml spec.packs does not declare`,
        FIX_LOCK,
      ),
    );
  } else if (!np && npDeclared) {
    out.problems.push(
      problem(
        'resolve',
        'resolve.lock-mismatch',
        f.path,
        f.parsed.locate(npPath),
        `factory.yaml declares pack ${quote(NEW_PRODUCT_ALIAS)}, which the lock does not pin`,
        FIX_LOCK,
      ),
    );
  } else if (np && npDeclared) {
    for (const k of ['git', 'ref'] as const) {
      if (np[k] !== npDeclared[k]) {
        out.problems.push(
          problem(
            'resolve',
            'resolve.lock-mismatch',
            lockFile.path,
            npLock(k),
            `the lock's ${k} ${quote(np[k])} differs from factory.yaml's packs.${NEW_PRODUCT_ALIAS}.${k} ${quote(npDeclared[k])}`,
            FIX_LOCK,
          ),
        );
      }
    }
    // AU-11: the same folder, or none on both sides.
    if (!samePackPath(np.path, npDeclared.path)) {
      out.problems.push(
        problem(
          'resolve',
          'resolve.lock-mismatch',
          lockFile.path,
          npLock(),
          `the lock's path for pack ${quote(NEW_PRODUCT_ALIAS)} differs from factory.yaml's packs.${NEW_PRODUCT_ALIAS}.path`,
          FIX_LOCK,
        ),
      );
    }
    if (!packUrlAllowed(npDeclared.git, out.allow)) {
      out.problems.push(
        problem(
          'resolve',
          'resolve.pack-not-allowed',
          f.path,
          f.parsed.locate([...npPath, 'git']),
          `pack ${NEW_PRODUCT_ALIAS}'s git URL ${quote(npDeclared.git)} does not pass packs.allow`,
          FIX_ALLOW,
        ),
      );
    }
  }
  if (out.problems.length > before) out.pack = null;
  else if (out.pack !== null && np && npDeclared) out.newProduct = np;
  // ---- AU-19: the visual pin, checked exactly as the new-product pin (both or neither, same
  // source and ref, an allowed URL); any disagreement refuses the version. ----
  const visual = pinnedAddOn(VISUAL_ALIAS, tree, read.lock.packs[VISUAL_ALIAS], out.allow);
  if (visual.problems.length > 0) {
    out.problems.push(...visual.problems);
    out.pack = null;
  } else if (out.pack !== null && visual.entry) out.visual = visual.entry;
  // ---- end AU-19 ----
  return out;
}

// ---- AU-19 ----
const VISUAL_ALIAS = 'visual' as const;

/** One add-on pin against `factory.yaml` and `packs.allow` (the new-product rules, for `visual`). */
function pinnedAddOn<A extends typeof VISUAL_ALIAS>(
  alias: A,
  tree: Tree,
  locked: LockedPack<A> | undefined,
  allow: readonly string[],
): { problems: SpecProblem[]; entry?: LockedPack<A> } {
  const f = tree.factory;
  const lockFile = tree.lock;
  if (!f || !lockFile) return { problems: [] };
  const declared = (f.parsed.value as Factory).spec.packs?.[alias];
  const at = (k?: 'git' | 'ref') => lockFile.parsed.locate(['packs', alias, ...(k ? [k] : [])]);
  const problems: SpecProblem[] = [];
  if (locked && !declared) {
    problems.push(
      problem(
        'resolve',
        'resolve.lock-mismatch',
        lockFile.path,
        at(),
        `the lock pins pack ${quote(alias)}, which factory.yaml spec.packs does not declare`,
        FIX_LOCK,
      ),
    );
  } else if (!locked && declared) {
    problems.push(
      problem(
        'resolve',
        'resolve.lock-mismatch',
        f.path,
        f.parsed.locate(['spec', 'packs', alias]),
        `factory.yaml declares pack ${quote(alias)}, which the lock does not pin`,
        FIX_LOCK,
      ),
    );
  } else if (locked && declared) {
    for (const k of ['git', 'ref'] as const) {
      if (locked[k] !== declared[k]) {
        problems.push(
          problem(
            'resolve',
            'resolve.lock-mismatch',
            lockFile.path,
            at(k),
            `the lock's ${k} ${quote(locked[k])} differs from factory.yaml's packs.${alias}.${k} ${quote(declared[k])}`,
            FIX_LOCK,
          ),
        );
      }
    }
    // P-L (AU-11): the same folder, or none on both sides, as the core and new-product pins.
    if (!samePackPath(locked.path, declared.path)) {
      problems.push(
        problem(
          'resolve',
          'resolve.lock-mismatch',
          lockFile.path,
          at(),
          `the lock's path for pack ${quote(alias)} differs from factory.yaml's packs.${alias}.path`,
          FIX_LOCK,
        ),
      );
    }
    if (!packUrlAllowed(declared.git, allow)) {
      problems.push(
        problem(
          'resolve',
          'resolve.pack-not-allowed',
          f.path,
          f.parsed.locate(['spec', 'packs', alias, 'git']),
          `pack ${alias}'s git URL ${quote(declared.git)} does not pass packs.allow`,
          FIX_ALLOW,
        ),
      );
    }
  }
  return problems.length > 0 || !locked || !declared ? { problems } : { problems, entry: locked };
}
// ---- end AU-19 ----
