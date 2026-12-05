// v0.6 (plan-v0.6 §1, §5): the sandbox fields of `status`, `config` and the digest, as the CLI
// prints them. Codes and counts only: a denied host is never part of these views (the owner reads
// those one by one in the run's `egress.denied` events, `factory status <key>`).
import {
  type ActionOutput,
  type ConfigView,
  type Containment,
  DEFAULT_INSTANCE,
  type DeliveredIsolation,
  type EGRESS_ORDER,
  type LocalModeView,
  terminalLine as line,
  type RunReason,
} from '@asf/api';

type EgressMode = (typeof EGRESS_ORDER)[number];

/** The four v0.6 fields of a `status` row or run; each absent from an older service. */
export interface SandboxFields {
  isolation?: DeliveredIsolation | null | undefined;
  egress?: EgressMode | null | undefined;
  containment?: Containment | null | undefined;
  deniedEgress?: number | null | undefined;
}

/**
 * The run's sandbox line, as plan-v0.6 §1 shows it: `isolation vm · egress package-mirrors ·
 * containment candidate-a · denied egress: 3`. '' when no field is set (an older service, or a
 * run before v0.6). A run that has not created its sandbox yet shows `isolation not delivered yet`.
 */
export function renderSandbox(f: SandboxFields): string {
  const set = (v: unknown) => v !== null && v !== undefined;
  if (!set(f.isolation) && !set(f.egress) && !set(f.containment) && !set(f.deniedEgress)) return '';
  return [
    set(f.isolation) ? `isolation ${f.isolation}` : 'isolation not delivered yet',
    set(f.egress) ? `egress ${f.egress}` : '',
    set(f.containment) ? `containment ${f.containment}` : '',
    `denied egress: ${f.deniedEgress ?? 0}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** An open-items marker: only a run with denied requests (the count, never a host). */
export function deniedMarker(n: number | null | undefined): string {
  return n ? ` [denied egress ${n}]` : '';
}

/**
 * v0.6 §3.5, §3.6: what the two new fail reasons mean (fixed text). Call 9: these reach the
 * owner through the item's state change until v0.8's health pages.
 */
export const SANDBOX_REASON_NOTES: Partial<Record<RunReason, string>> = {
  'isolation-unavailable': 'no microVM isolation on this host (KVM or the sandbox adapter missing): nothing started',
  'proxy-lost': "the run's egress proxy stopped and the requeue attempts ran out",
};

/**
 * AU-9 (issue #7): local mode's sandbox line. Runs go to the Lima VM `asf` that setup made (the
 * PoC VM adapter, decision 80), with open egress; the cloud `sandbox` block does not apply.
 */
export const LOCAL_MODE_SANDBOX_LINE = "sandbox        Lima VM 'asf' (poc-vm), open egress — local mode";

/**
 * AU-9 with AU-11 (#18): the line for an instance; `default`'s VM is `asf`, any other's is
 * `asf-<name>` (as `poc.sh` names it).
 */
export function localModeSandboxLine(instance?: string): string {
  if (instance === undefined || instance === DEFAULT_INSTANCE) return LOCAL_MODE_SANDBOX_LINE;
  return LOCAL_MODE_SANDBOX_LINE.replace("'asf'", `'asf-${line(instance)}'`);
}

/** The `config` view's sandbox lines; [] from a service before v0.6 (absent). */
export function renderSandboxConfig(
  s: ConfigView['sandbox'],
  localMode?: LocalModeView | null,
  instance?: string,
): string[] {
  // AU-9 (issue #7): in local mode the cloud block's absence is not "no run starts".
  if (localMode && !s) return [localModeSandboxLine(instance)];
  if (s === undefined) return [];
  if (s === null) return ['sandbox        none configured: no run starts (isolation-unavailable)'];
  const out = [
    `sandbox        ${line(s.adapter)} delivers isolation ${s.delivers.isolation}, egress ${s.delivers.egress}; containment ${s.containment}; injection ${s.injection}`,
  ];
  if (s.lane) {
    const hosts = s.lane.allowHosts.length ? s.lane.allowHosts.map(line).join(', ') : 'none';
    out.push(`lane sandbox   isolation ${s.lane.isolation}, egress ${s.lane.egress}, allow hosts: ${hosts}`);
  } else {
    out.push('lane sandbox   none applied');
  }
  if (s.mirrors.length === 0) out.push('mirrors        none');
  for (const m of s.mirrors)
    out.push(`mirror         ${line(m.host)}${m.readOnly ? ' (read-only)' : ' (NOT read-only)'}`);
  return out;
}

type DeniedDigest = NonNullable<ActionOutput<'digest'>['deniedEgress']>;

/** The digest's denied-egress line: counts only (requests, of them internal, runs). */
export function renderDeniedDigest(d: DeniedDigest): string {
  if (d.total === 0) return 'Denied egress: none';
  const runs = `${d.runs} run${d.runs === 1 ? '' : 's'}`;
  return `Denied egress: ${d.total} request${d.total === 1 ? '' : 's'} (${d.internal} to an internal address) in ${runs}`;
}
