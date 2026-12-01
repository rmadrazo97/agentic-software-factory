// The digest block as text (plan-v0.8 3.4; delivery). Fixed fields only: every line is built from
// labels, numbers and codes in this package; the one outside string, the app name, must pass
// `AppNameSchema` or the block is left out. Every line is masked again on the way out (inv-36's
// rule, kept), and a reader sees only apps it can read on the forge.

import { AppNameSchema, maskLine } from '@asf/api';
import { OWNER_ACTIVE_WEEKS } from './no-owner.js';
import type { AppHeartbeat, HeartbeatRow, MissLine, OwnerStatus } from './proposed-contract.js';
import { LABELS } from './rules.js';

export const FOOTER = 'measured from events; not a with-and-without-AI comparison';

/** The longest line a door gets (masked, collapsed). */
export const MAX_LINE = 200;

export const NO_OWNER_LINES = {
  'nobody-named': 'No owner: CODEOWNERS names no person for .factory/**. Every merge waits for a person.',
  inactive: `No owner: no owner of .factory/** has merged or accepted a brief for ${OWNER_ACTIVE_WEEKS} weeks. Every merge waits for a person; an owner's next merge lifts this.`,
} as const;

function fixed(x: number, places: number): string {
  return x.toFixed(places);
}

function duration(hours: number): string {
  return hours < 48 ? `${fixed(hours, 1)} h` : `${fixed(hours / 24, 1)} d`;
}

function valueText(r: HeartbeatRow): string {
  switch (r.state) {
    case 'no-release-data':
      return 'no release data';
    case 'not-measured':
      return 'not measured';
    case 'counts-only':
      return 'counts only';
    case 'no-data':
      return 'none in window';
    case 'value':
      break;
  }
  const v = r.value as number;
  switch (r.unit) {
    case 'changes':
    case 'trips':
      return String(Math.round(v));
    case 'hours':
      return duration(v);
    case 'percent':
      return `${fixed(v, 1)}%`;
    case 'usd':
      return `$${fixed(v, 2)}`;
    case 'minutes':
      return `${fixed(v, 1)} min`;
  }
}

function countText(r: HeartbeatRow): string {
  const t = r.totals;
  switch (r.n) {
    case 1:
    case 2:
      return `${r.count} items`;
    case 3:
      return `${t?.numerator ?? 0} of ${t?.denominator ?? 0} changes`;
    case 4:
      return `${r.count} pull requests`;
    case 5:
      return `${t?.numerator ?? 0} of ${t?.denominator ?? 0} pull requests`;
    case 6:
      return `$${fixed(t?.numerator ?? 0, 2)} over ${t?.denominator ?? 0} accepted changes`;
    case 7:
      return `${fixed(t?.numerator ?? 0, 1)} min over ${t?.denominator ?? 0} changes`;
    case 8:
      return `${t?.numerator ?? 0} of ${t?.denominator ?? 0} checks`;
  }
}

function beforeText(r: HeartbeatRow): string {
  if (r.before === null) return '';
  const b: HeartbeatRow = { ...r, state: 'value', value: r.before };
  return `; before ${valueText(b)}`;
}

/** One row, e.g. `3. Change fail rate: 8.0% (2 of 25 changes, 4 weeks; before 10.0%) [reverts and hotfixes, plus reopened items]`. */
export function rowLine(r: HeartbeatRow): string {
  const shown = r.state === 'no-release-data' || r.state === 'not-measured';
  const detail = shown ? '' : ` (${countText(r)}${r.window === '4 weeks' ? ', 4 weeks' : ''}${beforeText(r)})`;
  const notes = r.notes.length > 0 ? ` [${r.notes.join('; ')}]` : '';
  return `${r.n}. ${LABELS[r.n]}: ${valueText(r)}${detail}${notes}`;
}

export function missText(m: MissLine): string {
  const what = m.n === 3 ? 'Change fail rate' : 'Review wait';
  const lever = m.lever === 'maxOpenPRs' ? 'lower maxOpenPRs' : 'shrink mergeTiers.autoMerge';
  return `Miss: ${what} worse than before for two windows. Lever: ${lever}, by pull request.`;
}

export interface RenderOptions {
  /** Apps the reader can read on the forge. Every other block is dropped. */
  readableApps: ReadonlySet<string>;
  /** The no-owner rule's answer for the factory; one line when it holds. */
  owner?: OwnerStatus;
}

/** The blocks a reader may see: apps it can read on the forge, with a well-formed name. */
export function visibleBlocks(blocks: readonly AppHeartbeat[], readableApps: ReadonlySet<string>): AppHeartbeat[] {
  return blocks.filter((b) => readableApps.has(b.app) && AppNameSchema.safeParse(b.app).success);
}

/** The block's lines: per readable app its rows and miss lines, then the no-owner line and the footer. */
export function renderHeartbeat(blocks: readonly AppHeartbeat[], o: RenderOptions): string[] {
  const out: string[] = [];
  for (const b of visibleBlocks(blocks, o.readableApps)) {
    out.push(`Heartbeat ${b.week}: ${b.app}`);
    for (const r of b.rows) out.push(`  ${rowLine(r)}`);
    for (const m of b.miss) out.push(`  ${missText(m)}`);
  }
  if (o.owner?.noOwner && o.owner.reason) out.push(NO_OWNER_LINES[o.owner.reason]);
  out.push(FOOTER);
  return out.map((l) => {
    const lead = /^ */.exec(l)?.[0] ?? '';
    return lead + maskLine(l, MAX_LINE);
  });
}
