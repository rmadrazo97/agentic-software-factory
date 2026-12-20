// `factory pipeline <app>`: the pipeline screen on the command line. The blueprint's stages in file
// order, each with its worker, gates, next stages and the app's 30-day step stats, compactly; `--json`
// prints the answer as it is. Reads the optional `pipeline` action; an older service that does not
// serve it says so. A stage the store does not count on its own says "not counted separately".
import { type ApiClient, ApiError, type PipelineOutput, type PipelineStageStats } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';

const OLDER = 'this factory does not serve the pipeline yet (an older service): update it to see the pipeline';

const duration = (ms: number): string => {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 === 0 ? '' : ` ${s % 60}s`}`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};

const MARK = { passed: '+', failed: 'x', waiting: '.', running: '>' } as const;

function statsText(s: PipelineStageStats | null | undefined): string {
  if (!s) return 'not counted separately';
  if (s.wait) return `a wait, no step: ${s.live} waiting now`;
  const parts = [`${s.steps30d} in 30d`];
  if (s.live > 0) parts.push(`${s.live} live`);
  if (s.medianMs !== null) parts.push(`median ${duration(s.medianMs)}`);
  if (s.recent.length > 0) parts.push(`[${s.recent.map((o) => MARK[o]).join('')}]`);
  if (s.includes.length > 0) parts.push(`counts ${s.includes.join(', ')} too`);
  return parts.join(', ');
}

export function renderPipeline(app: string, v: PipelineOutput): string {
  const out: string[] = [];
  const from = v.firstLine > 1 ? ` (from line ${v.firstLine})` : '';
  out.push(line(`${app}: ${v.stages.length} stages from ${v.source.path}${from} @${v.source.ref.slice(0, 7)}`));
  out.push(line(`orchestrator ${v.worker}; starts at ${v.start}`));
  const width = Math.min(24, Math.max(0, ...v.stages.map((s) => s.id.length)));
  for (const s of v.stages) {
    out.push('');
    out.push(
      line(
        `${s.id.padEnd(width)}  ${s.displayName} · ${s.worker || '—'} · ${statsText(Object.hasOwn(v.stats, s.id) ? v.stats[s.id] : null)}`,
      ),
    );
    for (const g of s.gates) out.push(line(`${''.padEnd(width)}  gate ${g.id} when ${g.when || '—'}`));
    if (s.to.length > 0) {
      const to = s.to.map((e) => (e.when === null ? e.stage : `${e.stage} (${e.when})`)).join(', ');
      out.push(line(`${''.padEnd(width)}  → ${to}`));
    }
  }
  out.push('', 'Outcomes, oldest first: + passed, x failed, > running.');
  if (v.stagesTruncated) out.push(`Only the first ${v.stages.length} stages are listed.`);
  if (v.truncated) out.push('The YAML text is cut at 64 KiB.');
  if (v.source.url) out.push(line(`Source: ${v.source.url}`));
  return out.join('\n');
}

export async function pipelineCommand(
  deps: CliDeps,
  client: ApiClient,
  app: string,
  o: { json?: boolean },
): Promise<ExitCode> {
  const call = client.pipeline;
  if (!call) throw new CliError('this client cannot read the pipeline');
  let v: PipelineOutput;
  try {
    v = await call({ app });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found' && e.message === 'no such action') throw new CliError(OLDER);
    if (e instanceof ApiError && e.code === 'not-found') throw new CliError(`no app ${app} in the applied config`);
    throw e;
  }
  deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderPipeline(app, v));
  return EXIT.ok;
}
