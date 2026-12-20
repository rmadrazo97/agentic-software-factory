// `factory context <app>`: the context browser on the command line. Lists the app's context files
// (long: its AGENTS.md and context/; medium: its recent answers; Shared: the control repo's; short:
// its build and fix reports), or with `--show` prints one, masked by the service. Reads the optional
// `contextFiles` and `contextFile` actions; an older service that does not serve them says so.
import {
  type ApiClient,
  ApiError,
  type ContextFileOutput,
  type ContextFileRow,
  type ContextFilesOutput,
  UuidSchema,
} from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { clean, line } from '../render.js';

/** What an older service answers for a route it does not hold. */
const OLDER = 'this factory does not serve context files yet (an older service): update it to browse context';

async function served<T>(call: (() => Promise<T>) | undefined): Promise<T> {
  if (!call) throw new CliError('this client cannot read context files');
  try {
    return await call();
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found' && e.message === 'no such action') throw new CliError(OLDER);
    throw e;
  }
}

const day = (at: string | null | undefined): string => (at ? `${at.slice(0, 10)} ${at.slice(11, 16)} UTC` : '—');

const size = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;

const GROUPS: { title: string; of: (r: ContextFileRow) => boolean }[] = [
  { title: 'Long · this app', of: (r) => r.kind === 'long' && r.scope === 'app' },
  { title: 'Medium · recent answers', of: (r) => r.kind === 'medium' },
  { title: 'Long · Shared (factory-wide)', of: (r) => r.kind === 'long' && r.scope === 'shared' },
  { title: 'Short · build and fix reports', of: (r) => r.kind === 'short' },
];

/** One row as a line, with what is served about it and nothing else. */
function rowLine(r: ContextFileRow): string {
  const notes: string[] = [];
  if (r.leftOut !== undefined) notes.push(`not readable: ${r.leftOut}`);
  if (r.overdue) notes.push(r.staleAfter ? `review was due ${day(r.staleAfter)}` : 'review date unreadable');
  if (r.kind === 'medium' && r.expiresAt) notes.push(`handed to agents until ${day(r.expiresAt)}`);
  if (r.kind === 'short' && r.expiresAt) notes.push(`kept until ${day(r.expiresAt)}`);
  if (r.kind === 'short' && r.step) notes.push(`step ${r.step}`);
  const head = `  ${r.path}   modified ${day(r.modifiedAt)}   ${size(r.bytes)}`;
  const out = [line(notes.length > 0 ? `${head}   (${notes.join('; ')})` : head)];
  if (r.match === 'text' && r.snippet) out.push(line(`      … ${r.snippet}`));
  return out.join('\n');
}

export function renderContextFiles(v: ContextFilesOutput, q?: string): string {
  const out: string[] = [];
  const short = (c: string | null) => (c === null ? 'could not be read' : `at ${c.slice(0, 7)}`);
  out.push(
    line(
      `${v.app}: ${v.files.length} ${v.files.length === 1 ? 'file' : 'files'}${q === undefined ? '' : ` matching "${q}"`} (app repo ${short(v.commits.app)}; Shared ${short(v.commits.shared)})`,
    ),
  );
  if (v.files.length === 0) out.push(q === undefined ? 'No context files.' : 'Nothing matches.');
  for (const g of GROUPS) {
    const rows = v.files.filter(g.of);
    if (rows.length === 0) continue;
    out.push('', g.title);
    for (const r of rows) out.push(rowLine(r));
  }
  if (v.truncated) out.push('', 'Some files are not listed.');
  return out.join('\n');
}

export function renderContextFile(f: ContextFileOutput): string {
  const meta: string[] = [`${f.kind}${f.scope === 'shared' ? ' · Shared' : ''}`];
  if (f.commit) meta.push(`@${f.commit.slice(0, 7)}`);
  if (f.behind !== undefined) meta.push(f.behind === 0 ? 'up to date' : `${f.behind} commits behind`);
  if (f.overdue) meta.push(f.staleAfter ? `review was due ${day(f.staleAfter)}` : 'review date unreadable');
  if (f.kind === 'short' && f.expiresAt) meta.push(`kept until ${day(f.expiresAt)}`);
  if (f.kind === 'medium' && f.expiresAt) meta.push(`handed to agents until ${day(f.expiresAt)}`);
  meta.push(`modified ${day(f.modifiedAt)}`);
  return [line(f.path), line(meta.join(' · ')), '', clean(f.body)].join('\n');
}

export async function contextCommand(
  deps: CliDeps,
  client: ApiClient,
  app: string,
  o: { search?: string; show?: string; shared?: boolean; json?: boolean },
): Promise<ExitCode> {
  if (o.show !== undefined) {
    if (o.search !== undefined) throw new CliError('context takes --search or --show, not both');
    const step = UuidSchema.safeParse(o.show).success;
    if (step && o.shared)
      throw new CliError('a step report is the app’s own: --shared names a file of the control repo');
    const input = step
      ? { app, step: o.show }
      : { app, scope: o.shared ? ('shared' as const) : ('app' as const), path: o.show };
    let f: ContextFileOutput;
    try {
      const call = client.contextFile;
      f = await served(call && (() => call(input)));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not-found') {
        throw new CliError(
          `no readable context file ${o.show} for ${app}${o.shared ? ' in Shared' : ''}: \`factory context ${app}\` lists them`,
        );
      }
      throw e;
    }
    deps.io.out(o.json ? JSON.stringify(f, null, 2) : renderContextFile(f));
    return EXIT.ok;
  }
  if (o.shared) throw new CliError('--shared goes with --show <path>');
  const input = { app, ...(o.search === undefined ? {} : { q: o.search }) };
  const call = client.contextFiles;
  const v = await served(call && (() => call(input)));
  deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderContextFiles(v, o.search));
  return EXIT.ok;
}
