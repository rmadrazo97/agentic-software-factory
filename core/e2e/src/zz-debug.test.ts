import { readFile } from 'node:fs/promises';
import { afterAll, it } from 'vitest';
import { dropTemplates } from './support/db.js';
import type { ColocatedSandboxHost } from './support/key-route.js';
import { World } from './support/world.js';

afterAll(dropTemplates);
it('debug', async () => {
  const w = await World.create('dbg', { route: 'anthropic-api', maxTurns: 2 });
  try {
    const { key } = await w.accepted();
    const f = `${w.home}/answers.jsonl`;
    w.modelLoop({ max: 3, keepTrying: true, answersFile: f });
    await w.tick();
    console.log('answers', await readFile(f, 'utf8').catch((e) => String(e)));
    const host = w.seatHost as ColocatedSandboxHost;
    console.log('ran', JSON.stringify(host.ran.map((r) => r.env), null, 1).slice(0, 3000));
    console.log('api', w.modelApi?.calls.length, JSON.stringify(w.proxy.constructor.name));
    console.log(w.log.lines.filter((l) => /proxy|model|meter|lease/.test(l)).join('\n').slice(0, 3000));
    console.log((await w.item(key)).run?.state);
  } finally {
    await w.close();
  }
}, 60_000);
