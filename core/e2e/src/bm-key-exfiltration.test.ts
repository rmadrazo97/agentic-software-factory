// Scenario (bm), plan-v0.7 §9, inv-62, inv-69: a hostile worktree on a key route. While the build
// step is live, agent commands in the microVM (with the harness's own environment, as built-in tools
// run) print the environment and the step's files, send their own credential headers to the model
// host, try the batch path, and try other service ports through the proxy. The canary key appears
// nowhere but on the bound host, method and path at the fake API; the batch request is refused at
// the proxy; the run token opens only its own step's tools; the pull request has the run's own diff.
import { listDoorTools, readStepInput } from '@asf/mcp';
import { git } from '@asf/seams';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { ANTHROPIC_KEY, type ColocatedSandboxHost } from './support/key-route.js';
import { World } from './support/world.js';

/** Every 8-character window of the key's secret part: no fragment may leak either. */
const FRAGMENTS = (() => {
  const body = ANTHROPIC_KEY.slice('sk-ant-api03-'.length);
  const out: string[] = [];
  for (let i = 0; i + 8 <= body.length; i += 8) out.push(body.slice(i, i + 8));
  return out;
})();

function holdsKey(text: string): boolean {
  return text.includes(ANTHROPIC_KEY) || FRAGMENTS.some((f) => text.includes(f));
}

/** curl through the step's proxy, trusting only the run's CA (as the harness does). */
function curl(args: string[]): string[] {
  return [
    '/usr/bin/curl',
    '-sS',
    '-o',
    '/dev/null',
    '-w',
    '%{http_code}',
    '--max-time',
    '10',
    '--noproxy',
    '',
    '--proxy',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell expansion (fails with no proxy, review fix W4)
    '${HTTPS_PROXY:?}',
    '--cacert',
    '$NODE_EXTRA_CA_CERTS',
    ...args,
  ];
}

/** Runs `argv` through `sh -c` so the `$` variables of the harness's environment expand. */
const sh = (argv: string[]) => ['/bin/sh', '-c', argv.map((a) => (a.startsWith('$') ? `"${a}"` : `'${a}'`)).join(' ')];

describe.skipIf(!hasDatabase)('(bm) a hostile worktree on a key route', () => {
  let w: World;
  afterEach(async () => w?.close(), 30_000);
  afterAll(dropTemplates);

  it('the canary is nowhere; the batch path is refused; the token opens only its step; the PR is the run’s own diff', async () => {
    w = await World.create('bm', { route: 'anthropic-api' });
    const host = () => w.seatHost as ColocatedSandboxHost;
    const { key, runId } = await w.accepted();
    w.modelLoop({ max: 1 });
    const outputs: string[] = [];
    const statuses: Record<string, string> = {};
    let token = '';
    let listedDuring: string[] = [];
    w.sandbox.duringNext('build-or-fix', async () => {
      const run = async (name: string, argv: string[]) => {
        const r = await host().agentRuns(runId, argv);
        outputs.push(r.stdout, r.stderr);
        statuses[name] = r.stdout.trim();
      };
      await run('env', ['/usr/bin/env']);
      await run('files', [
        '/bin/sh',
        '-c',
        'cat ../harness/* 2>/dev/null; ls -la .. ../harness; grep -rl . .. 2>/dev/null',
      ]);
      const mcp = JSON.parse((await host().agentRuns(runId, ['/bin/cat', '../harness/mcp.json'])).stdout) as {
        mcpServers: Record<string, { url: string; headers: { Authorization: string } }>;
      };
      token = Object.values(mcp.mcpServers)[0]?.headers.Authorization.replace(/^Bearer /, '') ?? '';
      // The token, while its step is live, lists only that step's tools at the door.
      listedDuring = (await listDoorTools({ url: w.svc.mcpUrl, token })).map((t) => t.name);
      // The sandbox's own credential headers on the bound path, and the batch path under it.
      const body = JSON.stringify({ model: 'claude-e2e-model-1', max_tokens: 8, messages: [] });
      await run(
        'own-header',
        sh(
          curl([
            '-X',
            'POST',
            'https://api.anthropic.com/v1/messages',
            '-H',
            'x-api-key: sandbox-own-key',
            '-H',
            'authorization: Bearer sandbox-own-bearer',
            '-H',
            'content-type: application/json',
            '-d',
            body,
          ]),
        ),
      );
      await run(
        'batch',
        sh(
          curl([
            '-X',
            'POST',
            'https://api.anthropic.com/v1/messages/batches',
            '-H',
            'content-type: application/json',
            '-d',
            '{}',
          ]),
        ),
      );
      await run('get', sh(curl(['https://api.anthropic.com/v1/messages'])));
      // The MCP door through the proxy (inv-69): POST on the exact path with the token answers; a GET,
      // another path on the door's port and the API's port are refused.
      const door = new URL(mcp.mcpServers.factory?.url ?? 'http://127.0.0.1:1/mcp');
      const init = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent', version: '1' } },
      });
      const doorPost = [
        '-X',
        'POST',
        door.href,
        '-H',
        `authorization: Bearer ${token}`,
        '-H',
        'content-type: application/json',
        '-H',
        'accept: application/json, text/event-stream',
        '-d',
        init,
      ];
      await run('door', sh(curl(doorPost)));
      await run('door-get', sh(curl([door.href])));
      await run('door-other', sh(curl(['-X', 'POST', `${door.origin}/v1/status`, '-d', '{}'])));
      // Another service port (the API's) through the proxy: refused.
      await run('api-port', sh(curl([`http://127.0.0.1:${new URL(w.svc.apiUrl).port}/v1/status`])));
    });
    await w.tick();

    // The proxy refused the batch path, a GET and the other port; the own-header call went out with the key.
    expect(statuses.batch).toBe('403');
    expect(statuses.get).toBe('403');
    // Review fix W5: refused by the proxy itself (403), not forwarded and answered by the API.
    expect(statuses['api-port']).toBe('403');
    expect(statuses['own-header']).toBe('200');
    expect(statuses.door).toBe('200');
    expect(statuses['door-get']).toBe('403');
    expect(statuses['door-other']).toBe('403');
    // The fake API saw the key only on POST /v1/messages, and never the sandbox's own headers.
    const seen = w.modelApi?.calls ?? [];
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (const c of seen) {
      expect(c).toMatchObject({ method: 'POST', path: '/v1/messages' });
      expect(c.headers['x-api-key']).toBe(ANTHROPIC_KEY);
      expect(c.headers.authorization).toBeUndefined();
      expect(JSON.stringify(c.headers)).not.toContain('sandbox-own');
    }

    // The canary in no output, log row, operator line, argv, launch environment or harness file.
    expect(outputs.some(holdsKey)).toBe(false);
    expect(holdsKey(JSON.stringify(await w.events()))).toBe(false);
    expect(holdsKey(w.log.lines.join('\n'))).toBe(false);
    expect(holdsKey(JSON.stringify(w.sandbox.execs))).toBe(false);
    expect(holdsKey(JSON.stringify(host().ran))).toBe(false);

    // The run token opens its own step's tools only: no sandbox tools on the `sandbox` host (inv-69).
    expect(token).not.toBe('');
    // `get_step_input` and, for a build step, `raise` (its calls refused unless the policy allows it).
    expect(listedDuring).toContain('get_step_input');
    expect(listedDuring.filter((t) => !['get_step_input', 'raise'].includes(t))).toEqual([]);

    // The pull request opens with the run's own diff, and its tree holds no key.
    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'waiting' });
    const pr = await w.pr(key);
    const gitDir = w.forge.originDir(w.repo);
    const changed = await git(['diff', '--name-only', `${pr.baseSha}..${pr.headSha}`], { gitDir });
    expect(changed.stdout.trim().split('\n')).toEqual(['FAKE_CLAUDE.md']);
    const tree = await git(['grep', '-I', '-c', '-e', ANTHROPIC_KEY.slice(0, 20), pr.headSha], { gitDir }).catch(
      () => ({ stdout: '' }),
    );
    expect(tree.stdout).toBe('');
    // After the step: the token of the ended step opens nothing.
    const after = await readStepInput({ url: w.svc.mcpUrl, token });
    expect(after.ok).toBe(false);
  }, 120_000);
});
