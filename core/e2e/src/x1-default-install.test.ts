// inv-X-1 (plan-v1.x §3, §5; plan-v0.8-security §3 step 1): on v0.8's fixture install, what the
// install serves equals v0.8's. Ported from `v1x-wave1`; these snapshots were re-recorded once at the
// v0.8 tag (94af138), before the agentic-defence port; a pull request that changes one fails. The static catalogue
// in `api` may grow (`OPTIONAL_ACTIONS`, new step kinds, new `DeployConfig` fields); the served one
// may not. Recorded here: each door's action list and the API's routes and MCP tools, the loop's
// modules, the pass-through hosts, the Compose services, the image's third-party production
// dependencies, the `validate` output of the e2e fixture, and the core pack's text and goldens for
// v0.8's step kinds. The live half (bound listeners, loop ticks, loaded workspace packages: inv-X-2)
// belongs with `wiring.ts` and is the wave's wiring agent's to record.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCEPT_HANDOVER_TOOL,
  ACTION_NAMES,
  ACTIONS,
  DOOR_KINDS,
  doorHolds,
  HTTP_ACTION_NAMES,
  MCP_ACTION_NAMES,
  MCP_SESSION_ACTION_NAMES,
  SEAT_PASS_THROUGH_HOSTS,
  V08_STEP_KINDS,
} from '@asf/api';
import { corePack } from '@asf/pack-core';
import { MODULE_ORDER } from '@asf/service';
import { validateFactory } from '@asf/spec';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { appFiles, REPO } from './support/repo.js';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const PACK_CORE = fileURLToPath(new URL('../../../packs/core/', import.meta.url));
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

function walk(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

describe('inv-X-1: the default install serves what v0.8 serves', () => {
  it('each door’s actions, the API’s routes and the MCP door’s tools', () => {
    const doors = Object.fromEntries(DOOR_KINDS.map((d) => [d, ACTION_NAMES.filter((n) => doorHolds(d, n)).sort()]));
    expect({
      doors,
      routes: HTTP_ACTION_NAMES.map((n) => `POST ${ACTIONS[n].path}`).sort(),
      mcpOwnerTools: [...MCP_ACTION_NAMES.map((n) => ACTIONS[n].mcpTool), ACCEPT_HANDOVER_TOOL].sort(),
      mcpSessionTools: MCP_SESSION_ACTION_NAMES.map((n) => ACTIONS[n].mcpTool).sort(),
    }).toMatchSnapshot();
  });

  it('the loop’s modules and the pass-through hosts', () => {
    expect({ modules: [...MODULE_ORDER], passThrough: [...SEAT_PASS_THROUGH_HOSTS] }).toMatchSnapshot();
  });

  it('the Compose services', () => {
    const compose = parse(readFileSync(`${CORE}compose.yaml`, 'utf8')) as { services: Record<string, unknown> };
    expect(compose.services).toMatchSnapshot();
  });

  it('the image’s third-party production dependencies (core/packages/* and packs/core, as the image copies them)', () => {
    const manifests = [
      ...readdirSync(`${CORE}packages`).map((p) => join(CORE, 'packages', p, 'package.json')),
      join(PACK_CORE, 'package.json'),
    ];
    const deps = new Set<string>();
    for (const m of manifests) {
      const pkg = JSON.parse(readFileSync(m, 'utf8')) as { dependencies?: Record<string, string> };
      for (const d of Object.keys(pkg.dependencies ?? {})) if (!d.startsWith('@asf/')) deps.add(d);
    }
    expect([...deps].sort()).toMatchSnapshot();
  });

  it('`validate` of the e2e fixture install', () => {
    // Recorded on the default key route; pinned so `ASF_E2E_ROUTE=seat` checks the same install.
    const files = new Map(
      Object.entries(appFiles({ route: 'anthropic-api' })).map(([k, v]) => [k, Buffer.from(v)] as const),
    );
    const report = validateFactory(files, { commit: 'a'.repeat(40), controlRepo: REPO });
    expect(report.problems).toEqual([]);
    expect(report.config).toMatchSnapshot();
  });

  it('the core pack’s text for v0.8’s step kinds, and its goldens', () => {
    expect({
      kitText: Object.fromEntries(V08_STEP_KINDS.map((k) => [k, sha(corePack.kitText[k])])),
      stdin: Object.fromEntries(Object.entries(corePack.stdin).map(([k, v]) => [k, sha(v)])),
      session: sha(corePack.sessionKitText),
      goldens: Object.fromEntries(
        walk(join(PACK_CORE, 'golden')).map((p) => [
          relative(PACK_CORE, p).split('\\').join('/'),
          sha(readFileSync(p)),
        ]),
      ),
    }).toMatchSnapshot();
  });
});
