// AU-14 / AU-15 (plan-autonomy §3, owner 2026-12-05: a team of one engineer, one designer and one
// business person, each at their own depth). One digest, three depths, rendered by the CLI from
// the one shape the service serves (`DigestView`) plus `status`'s open items:
// - business: shipped, in progress, needs you, risks, cost;
// - product: what users will see, from the open items' brief titles;
// - engineering: pull requests, checks, security, dependencies.
// The default is one line of each. `factory digest --detail` prints the full digest as before.
// The digest itself holds no titles (the Slack door posts it to a channel); titles come from
// `status` on this door only, and are cleaned like every model-written string.
import { type ActionOutput, acceptCommand, localModeLine } from '@asf/api';
import { line } from './render.js';
import { resultsLines } from './render-digest.js';

export const DIGEST_AUDIENCES = ['business', 'product', 'engineering'] as const;
export type DigestAudience = (typeof DIGEST_AUDIENCES)[number];

type Digest = ActionOutput<'digest'>;
type FactoryStatus = Extract<ActionOutput<'status'>, { kind: 'factory' }>;
type OpenItem = FactoryStatus['items'][number];

const MAX_LINES = 6;

/** A needs-you row kind in words (one, many). */
const NEED_WORDS: Readonly<Record<string, [string, string]>> = {
  brief: ['brief to accept', 'briefs to accept'],
  question: ['question to answer', 'questions to answer'],
  raised: ['agent-raised item', 'agent-raised items'],
  'run-pr': ['pull request to review', 'pull requests to review'],
  'failed-run': ['failed run', 'failed runs'],
  'failed-triage': ['failed triage', 'failed triages'],
  'session-review': ['session review', 'session reviews'],
  'session-pr': ['session pull request', 'session pull requests'],
  'session-branch': ['branch without a pull request', 'branches without a pull request'],
  blocked: ['blocked run', 'blocked runs'],
  'level-wait': ['run waiting for a level', 'runs waiting for a level'],
  'context-pr': ['notes pull request waiting', 'notes pull requests waiting'],
};

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function short(text: string, max: number): string {
  const l = line(text);
  return l.length <= max ? l : `${l.slice(0, max - 1).trimEnd()}…`;
}

function money(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** One heartbeat number summed over the apps' blocks: count, numerator, denominator, and whether any block measured it. */
function number(d: Digest, n: number): { count: number; num: number; den: number; seen: boolean } {
  let count = 0;
  let num = 0;
  let den = 0;
  let seen = false;
  if (d.heartbeats) {
    for (const b of d.heartbeats) {
      for (const r of b.rows) {
        if (r.n !== n) continue;
        if (r.state === 'value') seen = true;
        count += r.count;
        num += r.totals?.numerator ?? 0;
        den += r.totals?.denominator ?? 0;
      }
    }
  } else {
    for (const r of d.heartbeat) {
      if (r.n !== n) continue;
      if (r.value !== null) seen = true;
      count += r.count;
      // v0.4's single block: a ratio or a per-change value over `count` events.
      num += r.value === null ? 0 : Math.round(r.value * r.count * 100) / 100;
      den += r.count;
    }
  }
  return { count, num, den, seen };
}

/** The facts each depth picks from. Counts, codes and keys; titles only from `status`. */
export interface DigestFacts {
  week: string;
  /** Decision 80: the local-mode line, or null in cloud mode. */
  localMode: string | null;
  shipped: number;
  inReview: OpenItem[];
  building: OpenItem[];
  waiting: OpenItem[];
  failed: OpenItem[];
  needsYou: number;
  needsYouKinds: string[];
  risks: string[];
  cost: string;
  /** The cost in a few words, for the one-screen summary. */
  costShort: string;
  prs: string;
  checks: string;
  checksShort: string;
  advisories: number;
  security: string;
  dependencies: string;
  /** V1 plan, item 9: the three numbers, or why one is missing; none from an older service. */
  results: string[];
  /** AU-17: rule suggestions served with the digest (0: none, or learning is off). */
  suggestions: number;
}

export function digestFacts(d: Digest, s: FactoryStatus | null): DigestFacts {
  const items = s?.items ?? [];
  const inReview = items.filter((i) => i.state === 'in_review');
  const building = items.filter((i) => i.state === 'queued' || i.state === 'running');
  const waiting = items.filter((i) => i.state === 'triaged' || i.state === 'created');
  const failed = items.filter((i) => i.state === 'failed');

  const kinds = new Map<string, number>();
  for (const r of d.needsYou) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1);

  const risks: string[] = [];
  if (d.limitFailures.length > 0) risks.push(`${plural(d.limitFailures.length, 'run')} failed at a limit`);
  const fail = number(d, 3);
  if (fail.num > 0) risks.push(`${fail.num} of ${fail.den} changes reverted`);
  if (d.security && d.security.advisories > 0)
    risks.push(`${plural(d.security.advisories, 'security advisory', 'security advisories')}`);
  if (d.alerts && d.alerts.alerts > 0) risks.push(plural(d.alerts.alerts, 'alert'));
  if (d.deniedEgress && d.deniedEgress.total > 0)
    risks.push(`${plural(d.deniedEgress.total, 'blocked network request')}`);
  if (d.noOwner) risks.push('no active owner of .factory/');
  if (d.budget && d.budget.notices.length > 0) risks.push(`budget notices: ${d.budget.notices.join(', ')}`);

  let cost = 'not measured';
  let costShort = 'not measured';
  if (d.budget) {
    costShort = `${money(d.budget.monthSpentUsd)} of ${money(d.budget.monthlyBudgetUsd)} this month`;
    cost = `${costShort}${d.budget.monthCounted ? '' : ' (reported, not counted)'}`;
  } else {
    const c = number(d, 6);
    if (c.den > 0) {
      costShort = `${money(c.num)} model use`;
      cost = `${money(c.num)} over ${plural(c.den, 'accepted change')} (harness-reported, list price)`;
    }
  }

  const tiers = new Map<string, number>();
  for (const i of inReview) if (i.tier) tiers.set(i.tier, (tiers.get(i.tier) ?? 0) + 1);
  const merge = number(d, 5);
  const prParts = [
    `${plural(inReview.length, 'open')}${tiers.size ? ` (${[...tiers].map(([t, n]) => `${n} ${t}`).join(', ')})` : ''}`,
    merge.den > 0 ? `${merge.num} of ${merge.den} merged` : '',
    d.autoMerge ? `would auto-merge ${d.autoMerge.would} of ${d.autoMerge.total}` : '',
  ].filter(Boolean);

  const ci = s?.health.ciCheck ?? [];
  const ciFailing = ci.filter((c) => c.status === 'fail').map((c) => line(c.app));
  const trips = number(d, 8);
  const refusals = d.refusals.reduce((a, r) => a + r.count, 0);
  const checkParts = [
    s
      ? ciFailing.length
        ? `ci check failing: ${ciFailing.join(', ')}`
        : `ci check ok (${plural(ci.length, 'app')})`
      : '',
    trips.seen ? `health-gate trips ${trips.num || trips.count}` : '',
    refusals
      ? `${plural(refusals, 'refusal')} (${d.refusals.map((r) => `${r.check} ${r.count}`).join(', ')})`
      : 'no refusals',
  ].filter(Boolean);

  const sec = d.security;
  const securityParts = [
    sec
      ? `${plural(sec.advisories, 'advisory', 'advisories')} opened${sec.medianHoursToPr === null ? '' : `, ${sec.medianHoursToPr} h median to a fix PR`}`
      : 'security watch off',
    d.alerts ? plural(d.alerts.alerts, 'alert') : '',
    d.deniedEgress ? `${d.deniedEgress.total} denied egress in ${plural(d.deniedEgress.runs, 'run')}` : '',
  ].filter(Boolean);

  return {
    week: d.window.week,
    localMode: d.localMode ? localModeLine(d.localMode) : null,
    shipped: number(d, 1).count,
    inReview,
    building,
    waiting,
    failed,
    needsYou: d.needsYou.length + d.needsYouMore,
    needsYouKinds: [...kinds].map(([k, n]) => `${n} ${(NEED_WORDS[k] ?? [k, k])[n === 1 ? 0 : 1]}`),
    risks,
    cost,
    costShort,
    prs: prParts.join('; '),
    checks: checkParts.join('; '),
    checksShort: s
      ? ciFailing.length
        ? `ci check failing (${ciFailing.join(', ')})`
        : 'ci check ok'
      : 'ci check not read',
    advisories: sec?.advisories ?? 0,
    security: securityParts.join('; '),
    dependencies: sec
      ? `lockfiles not watched ${sec.notWatched}, packages not checked ${sec.notChecked}, waiting ${sec.waiting}`
      : 'the dependency watch is off',
    results: resultsLines(d),
    suggestions: 0,
  };
}

function itemRow(label: string, i: OpenItem): string {
  return `  ${label.padEnd(10)} ${i.key.padEnd(9)} ${short(i.app, 16)}  ${short(i.title ?? '(triage running)', 52)}`;
}

/** Decision 80: local mode heads every view of the digest, above the verdict (absent in cloud mode). */
function cap(f: DigestFacts, head: string, body: string[], more: string, keep: string[] = []): string[] {
  // AU-17: a rule-suggestion line keeps its slot, just above the pointer to the rest.
  const tail = [
    ...keep,
    ...(f.suggestions > 0
      ? [`${f.suggestions === 1 ? '1 rule suggestion' : `${f.suggestions} rule suggestions`} (not applied)`]
      : []),
  ];
  const room = MAX_LINES - 1 - tail.length;
  const lines =
    body.length <= room
      ? [head, ...body, ...tail, `more: ${more}`]
      : [head, ...body.slice(0, room), ...tail, `+${body.length - room} more: ${more}`];
  return f.localMode ? [f.localMode, ...lines] : lines;
}

function inProgress(f: DigestFacts): number {
  return f.inReview.length + f.building.length;
}

/** The verdict's word: what the reader should do first. */
function word(f: DigestFacts): string {
  return f.needsYou > 0 ? 'needs you' : f.risks.length > 0 ? 'attention' : 'ok';
}

function headline(f: DigestFacts, depth = ''): string {
  return `${word(f)} · ${depth}week ${f.week}: ${f.shipped} shipped, ${inProgress(f)} in progress, ${f.needsYou} need${f.needsYou === 1 ? 's' : ''} you`;
}

export function renderBusiness(f: DigestFacts, more: string): string[] {
  const body = [
    `shipped: ${plural(f.shipped, 'change')}`,
    `in progress: ${inProgress(f)} (${f.inReview.length} in review, ${f.building.length} being built)${f.waiting.length ? `; ${f.waiting.length} asked, not started` : ''}`,
    `needs you: ${f.needsYou ? `${f.needsYouKinds.join(', ')} (factory needs-you)` : 'nothing'}`,
    `risks: ${f.risks.length ? f.risks.join('; ') : 'none seen'}`,
    `cost: ${f.cost}`,
  ];
  return cap(f, headline(f, 'business, '), body, more);
}

export function renderProduct(f: DigestFacts, more: string): string[] {
  const body = [
    ...f.inReview.map((i) => itemRow('ready soon', i)),
    ...f.building.map((i) => itemRow('building', i)),
    ...f.waiting.map((i) => itemRow(i.state === 'triaged' ? 'to decide' : 'asked', i)),
  ];
  if (body.length === 0)
    body.push('nothing in progress; ask for something: factory request --app <app> "<what users should see>"');
  const head = `${word(f)} · product, week ${f.week}: ${plural(f.shipped, 'change')} shipped, ${f.inReview.length} ready soon, ${f.building.length} being built, ${f.waiting.length} asked`;
  const decide = f.waiting.find((i) => i.state === 'triaged');
  if (decide && body.length < MAX_LINES - 1) body.push(`decide: ${acceptCommand(decide.key)}`);
  return cap(f, head, body, more);
}

export function renderEngineering(f: DigestFacts, more: string): string[] {
  const body = [
    `pull requests: ${f.prs}`,
    `checks: ${f.checks}`,
    `security: ${f.security}`,
    `dependencies: ${f.dependencies}`,
  ];
  if (f.failed.length)
    body.push(
      `failed: ${f.failed.map((i) => `${i.key}${i.reason ? ` (${i.reason})` : ''}`).join(', ')}: factory retry <key>`,
    );
  const head = `${word(f)} · engineering, week ${f.week}: ${f.shipped} merged, ${plural(f.inReview.length, 'PR')} open, ${f.risks.length ? plural(f.risks.length, 'risk') : 'no risks seen'}`;
  return cap(f, head, body, more);
}

/** The three depths in one screen: a line of each, then how to go deeper. */
export function renderTop(f: DigestFacts, more: string): string[] {
  const next = f.inReview[0] ?? f.building[0];
  const body = [
    `business: ${plural(f.shipped, 'change')} shipped · ${f.risks.length ? plural(f.risks.length, 'risk') : 'no risks seen'} · cost ${f.costShort}`,
    `product: ${next ? `next to ship ${next.key} ${short(next.title ?? '(triage running)', 48)}` : 'nothing in progress'}${f.waiting.length ? ` · ${f.waiting.length} asked` : ''}`,
    `engineering: ${plural(f.inReview.length, 'PR')} open · ${f.checksShort}${f.security === 'security watch off' ? '' : ` · ${plural(f.advisories, 'security advisory', 'security advisories')}`}`,
    ...(f.results.length > 0 ? [`results: ${f.results.join(' · ')}`] : []),
  ];
  return cap(f, headline(f), body, more, [`deeper: factory digest --for ${DIGEST_AUDIENCES.join('|')}`]);
}

export function renderDigestDepth(
  d: Digest,
  status: FactoryStatus | null,
  audience: DigestAudience | null,
  more: string,
  extra: { suggestions?: number } = {},
): string[] {
  const f = { ...digestFacts(d, status), suggestions: extra.suggestions ?? 0 };
  switch (audience) {
    case 'business':
      return renderBusiness(f, more);
    case 'product':
      return renderProduct(f, more);
    case 'engineering':
      return renderEngineering(f, more);
    case null:
      return renderTop(f, more);
  }
}
