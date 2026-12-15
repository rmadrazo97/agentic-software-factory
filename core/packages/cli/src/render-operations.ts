// plan-ofs WP7b: the optional `operations` action's answer (served only on an OFS install), as
// `factory operations` prints it, and the lines `factory status` adds while it is served
// (§7.1a `restart-needed`, §7.4 "emergency stop not in code" and "stop PR pending", §7.7 drift).
import { terminalLine as line, type OperationsView } from '@asf/api';

type Scope = OperationsView['scopes'][number];
type Pr = NonNullable<Scope['stopPr']>;

function scopeName(s: Scope): string {
  return s.scope.kind === 'factory' ? 'factory' : `app ${line(s.scope.app)}`;
}

function prLine(pr: Pr): string {
  return `#${pr.number} ${pr.state} ${line(pr.url)}`;
}

/** Who holds a scope's stop, in words. */
function holder(s: Scope): string {
  if (!s.paused) return 'running';
  const by = [s.emergency ? 'emergency flag' : null, s.codePaused ? 'code' : null].filter(Boolean).join(' and ');
  return `paused (${by})`;
}

/** `factory operations`. */
export function renderOperations(v: OperationsView): string {
  const o = v.operations;
  const out: string[] = [];
  out.push(`applied      ${v.appliedCommit?.slice(0, 12) ?? '-'}`);
  out.push(
    `factory      ${o.paused ? `paused${o.pauseReason ? ` (${line(o.pauseReason)})` : ''}` : 'running'}; daily run cap ${o.dailyRunCap}; live steps ${o.liveSteps}; session poll ${o.sessionPollSeconds} s`,
  );
  out.push(`paused apps  ${o.pausedApps.length > 0 ? o.pausedApps.map(line).join(', ') : 'none'}`);
  const code = Object.entries(v.code)
    .map(([k, val]) => `${k}: ${line(JSON.stringify(val))}`)
    .join('; ');
  out.push(`in code      ${code || 'no x-asf.operations (the defaults)'}`);
  out.push('');
  out.push('Stops');
  for (const s of v.scopes) {
    out.push(`  ${scopeName(s).padEnd(20)} ${holder(s)}`);
    if (s.stopPr) out.push(`    stop PR    ${prLine(s.stopPr)}`);
    if (s.resumePr)
      out.push(`    resume PR  ${s.resumePr === 'pending' ? 'pending (not opened yet)' : prLine(s.resumePr)}`);
    if (s.stopPrPending) out.push('    stop PR pending: the service opens it when the forge answers');
    if (s.notInCode) out.push('    emergency stop not in code');
  }
  out.push('');
  out.push(
    v.restartNeeded.length > 0
      ? `restart-needed: ${v.restartNeeded.map(line).join(', ')} (restart the service: scripts/poc.sh restart)`
      : 'restart-needed: none',
  );
  out.push(
    `drift        ${v.drift.checkedAt ? `app repos checked ${v.drift.checkedAt}` : 'app repos not checked yet'}`,
  );
  if (v.drift.items.length === 0) out.push('  none');
  for (const d of v.drift.items) {
    out.push(
      `  ${d.level === 'blocks' ? 'BLOCKS' : 'notice'} ${line(d.check)}${d.app ? ` (${line(d.app)})` : ''}: ${line(d.reason)}`,
    );
  }
  return out.join('\n');
}

/** The lines `factory status` adds on an OFS install (none when nothing needs the owner). */
export function operationsStatusLines(v: OperationsView): string[] {
  const out: string[] = [];
  if (v.restartNeeded.length > 0) out.push(`restart      needed: ${v.restartNeeded.map(line).join(', ')}`);
  for (const s of v.scopes) {
    if (s.stopPrPending) out.push(`stop         ${scopeName(s)}: stop PR pending`);
    if (s.notInCode) out.push(`stop         ${scopeName(s)}: emergency stop not in code`);
    if (s.resumePr) {
      out.push(
        `resume       ${scopeName(s)}: ${s.resumePr === 'pending' ? 'resume PR pending' : `resume PR ${prLine(s.resumePr)}`}`,
      );
    }
  }
  for (const d of v.drift.items) {
    if (d.level === 'blocks') out.push(`drift        ${line(d.check)} blocks applying: ${line(d.reason)}`);
  }
  return out;
}
