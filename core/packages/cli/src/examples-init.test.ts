// plan-ofs WP8c: docs/factory-as-code/examples/hello-world is byte for byte what
// `factory init --from-answers <these answers> --no-lock` writes from this checkout's packs/*. An
// init or pack change fails here until the example is written again (the command in the test name).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type FetchedPack, type PackPin, planInstall } from '@asf/factory';
import { describe, expect, it } from 'vitest';
import { InitAnswersSchema, initFiles } from './commands/init.js';
import { pinsOf, withBlueprint } from './commands/install-ofs.js';

const EXAMPLE = fileURLToPath(
  new URL('../../../../docs/factory-as-code/examples/hello-world/.factory/', import.meta.url),
);
const PACKS = fileURLToPath(new URL('../../../../packs/', import.meta.url));

/** The answers hello-world was written from (fake values only). */
const ANSWERS = InitAnswersSchema.parse({
  name: 'hello',
  controlRepo: 'acme/hello-world',
  app: 'hello',
  harnessVersion: '2.1.30',
  modelId: 'fake-model-id',
  packs: {
    core: { git: 'https://github.com/rmadrazo97/agentic-software-factory', ref: 'v0.9.0', path: 'packs/core' },
  },
});

function walk(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel)).flatMap((n) => {
    const p = rel ? `${rel}/${n}` : n;
    return statSync(join(dir, p)).isDirectory() ? walk(dir, p) : [p];
  });
}

/** A pin's pack as install fetches it: the `ofs/` and `x-asf/` files of `packs/<alias>`. */
function packAt(pin: PackPin): FetchedPack {
  const dir = join(PACKS, pin.alias);
  const files = new Map<string, Uint8Array>();
  for (const top of ['ofs', 'x-asf']) {
    for (const p of walk(dir, top)) files.set(p, new Uint8Array(readFileSync(join(dir, p))));
  }
  return { pin, commit: '1'.repeat(40), contentHash: `sha256:${'a'.repeat(64)}`, files };
}

describe('docs/factory-as-code/examples/hello-world', () => {
  it('equals `factory init --from-answers <answers> --no-lock` over packs/*', () => {
    const init = initFiles(ANSWERS);
    const factoryYaml = init.get('factory.yaml') as string;
    const { pins, allow } = pinsOf(factoryYaml);
    const r = planInstall({
      pins,
      allow,
      fetched: pins.map(packAt),
      oldLock: null,
      existing: new Map([...init].map(([p, t]) => [p, new TextEncoder().encode(t)])),
    });
    expect(r.ok ? [] : r.diagnostics.map((d) => `${d.code} ${d.file} ${d.message}`)).toEqual([]);
    if (!r.ok) return;

    const want = new Map<string, Buffer>();
    for (const [p, t] of init) if (p !== 'factory.yaml') want.set(p, Buffer.from(t));
    for (const [p, bytes] of r.plan.writes) want.set(p, Buffer.from(bytes));
    want.set('factory.yaml', Buffer.from(withBlueprint(factoryYaml, r.plan.blueprint)));

    const have = new Map(walk(EXAMPLE).map((p) => [p, readFileSync(join(EXAMPLE, p))]));
    expect([...have.keys()].sort(), 'the same files').toEqual([...want.keys()].sort());
    const differ = [...want].filter(([p, b]) => !b.equals(have.get(p) ?? Buffer.alloc(0))).map(([p]) => p);
    expect(differ, 'write hello-world again with factory init').toEqual([]);
  });
});
