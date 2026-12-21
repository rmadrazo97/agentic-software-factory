// v1.x PRS scenarios (plan-v1.x §4 "PRS"; wave 3 wiring). With `DeployConfig.redactor` set, the
// service loads `@asf/redactor-presidio` (wiring's dynamic import) and asks the Analyzer about every
// text triage reads, before the model sees it. The card names no acceptance scenario (its live proof
// is the recall spike); these are its invariants, end to end on a fake Analyzer:
// E-PRS-a (ours): a name in a request reaches triage as `[person]`; the Analyzer itself is sent the
//   masked text only (PRS-1: the built-in mask runs as well, before and after).
// PRS-2: the Analyzer down means triage queues: no step, the item stays `created`, no text in a log;
//   back up, the same item triages, redacted.
// PRS-3: the Compose overlay publishes no port, sits on an internal network only (no egress) and
//   logs nothing it is sent; the redactor URL must name an internal host.
// Off (inv-X-1): no redactor block, nothing loaded or logged, triage as v0.8. X-4: a wrong block,
// or an Analyzer that fails the start-up check, refuses the start naming `redactor`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isInternalRedactorHost } from '@asf/api';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { dropTemplates, hasDatabase } from './support/db.js';
import { FakePresidio } from './support/presidio.js';
import { World } from './support/world.js';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const TEXT = 'Ana Lopez says the export drops rows; reply to ana.lopez@example.com when fixed';

function redactorBlock(url: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'presidio',
    url,
    timeoutMs: 2000,
    fields: { 'request.text': { entities: ['PERSON', 'EMAIL_ADDRESS'] } },
    ...over,
  };
}

async function prsWorld(tag: string, redactor: unknown, o: { local?: boolean } = {}): Promise<World> {
  return World.create(tag, {
    ...(o.local ? { local: true, route: 'seat' as const } : {}),
    deployExtra: { redactor },
  });
}

describe.skipIf(!hasDatabase)('(dp) PRS: the Presidio redactor in front of triage', () => {
  let w: World | undefined;
  let fake: FakePresidio;
  beforeEach(async () => {
    fake = await FakePresidio.start();
  });
  afterEach(async () => {
    await w?.close();
    w = undefined;
    await fake.close();
  });
  afterAll(dropTemplates);

  for (const local of [false, true]) {
    it(`E-PRS-a${local ? ' (local mode)' : ''}: a name reaches triage as [person]; the Analyzer is sent masked text only`, async () => {
      w = await prsWorld(local ? 'dplocal' : 'dp', redactorBlock(fake.url), { local });
      const key = await w.request(TEXT);
      const triage = w.sandbox.of('triage');
      expect(triage).toHaveLength(1);
      const stdin = triage[0]?.stdin ?? '';
      expect(stdin).toContain('[person] says the export drops rows');
      expect(stdin).not.toContain('Ana Lopez');
      expect(stdin).not.toContain('ana.lopez@example.com');
      expect((await w.item(key)).item.state).toBe('triaged');
      // PRS-1: the mask ran first, so the Analyzer never saw the address.
      expect(fake.analyzed).toHaveLength(1);
      expect(fake.analyzed[0]).toContain('Ana Lopez');
      expect(fake.analyzed[0]).not.toContain('ana.lopez@example.com');
      // PRS-3 (code half): the operator log has codes and numbers only. Two spans: triage reads the
      // tracker item's title (the text's first line) and body, so the name is there twice.
      const calls = w.log.lines.filter((l) => l.includes('"redactor.call"'));
      expect(calls.map((l) => JSON.parse(l))).toEqual([
        expect.objectContaining({ redactor: 'presidio', field: 'request.text', ok: true, spans: 2 }),
      ]);
      expect(w.log.lines.join('\n')).not.toMatch(/Ana Lopez|ana\.lopez/);
    }, 120_000);
  }

  it('PRS-2: the Analyzer down means triage queues; raw text never goes on; back up, it triages', async () => {
    w = await prsWorld('dpdown', redactorBlock(fake.url));
    fake.down = true;
    const key = await w.request(TEXT);
    await w.tick();
    expect(w.sandbox.of('triage')).toHaveLength(0);
    const waiting = await w.item(key);
    expect(waiting.item.state).toBe('created');
    expect(waiting.brief).toBeNull();
    const refused = w.log.lines
      .map((l) => JSON.parse(l))
      .filter((l) => l.event === 'intake.triage.redactor-unavailable');
    expect(refused[0]).toMatchObject({ level: 'warn', key, reason: 'http-error' });
    expect(w.log.lines.join('\n')).not.toMatch(/Ana Lopez|ana\.lopez/);
    expect(JSON.stringify(await w.events())).not.toContain('Ana Lopez');

    fake.down = false;
    await w.tick();
    const triage = w.sandbox.of('triage');
    expect(triage).toHaveLength(1);
    expect(triage[0]?.stdin).toContain('[person]');
    expect(triage[0]?.stdin).not.toContain('Ana Lopez');
    expect((await w.item(key)).item.state).toBe('triaged');
  }, 120_000);

  it('off (inv-X-1): without DeployConfig.redactor nothing is loaded or asked; triage reads the masked text as v0.8', async () => {
    w = await World.create('dpoff');
    const key = await w.request(TEXT);
    expect(w.sandbox.of('triage')[0]?.stdin).toContain('Ana Lopez says the export drops rows');
    expect((await w.item(key)).item.state).toBe('triaged');
    expect(fake.analyzed).toEqual([]);
    expect(w.log.lines.some((l) => /redactor/.test(l))).toBe(false);
  }, 120_000);

  it('X-4: a wrong block, or an Analyzer that fails its start-up check, refuses the start naming redactor', async () => {
    // A public host (PRS-3: internal network only).
    await expect(prsWorld('dpx1', redactorBlock('https://presidio.example.com'))).rejects.toThrow(/redactor/);
    // No `request.text` field: triage would ask for a field the redactor refuses.
    await expect(
      prsWorld('dpx2', redactorBlock(fake.url, { fields: { 'item.body': { entities: ['PERSON'] } } })),
    ).rejects.toThrow(/redactor presidio: fields\.request\.text is required/);
    // A length cap below the triage text cap.
    await expect(prsWorld('dpx3', redactorBlock(fake.url, { maxChars: 100 }))).rejects.toThrow(
      /redactor presidio: maxChars/,
    );
    // An entity the Analyzer cannot find.
    await expect(
      prsWorld('dpx4', redactorBlock(fake.url, { fields: { 'request.text': { entities: ['IBAN_CODE'] } } })),
    ).rejects.toThrow(/redactor presidio: the analyzer start-up check failed: unsupported-entity \(IBAN_CODE, en\)/);
    // The Analyzer down at start.
    fake.down = true;
    await expect(prsWorld('dpx5', redactorBlock(fake.url))).rejects.toThrow(
      /redactor presidio: the analyzer start-up check failed: http-error/,
    );
    // Five refused starts, each with its own database: more than the default 5 s under full load.
  }, 60_000);
});

describe('inv-PRS-3: the Presidio overlay (deploy/compose.presidio.yaml)', () => {
  interface Svc {
    image?: string;
    ports?: unknown;
    expose?: unknown;
    network_mode?: string;
    networks?: Record<string, { ipv4_address?: string }>;
    environment?: Record<string, string>;
    volumes?: unknown;
    read_only?: boolean;
    cap_drop?: string[];
    security_opt?: string[];
    build?: unknown;
  }
  const text = readFileSync(`${CORE}deploy/compose.presidio.yaml`, 'utf8');
  const overlay = parse(text) as {
    services: Record<string, Svc>;
    networks: Record<string, { internal?: boolean; ipam?: { config?: { subnet: string }[] } }>;
  };

  it('one container, no port, on one internal network only (no egress), the service untouched', () => {
    expect(Object.keys(overlay.services)).toEqual(['presidio-analyzer']);
    const a = overlay.services['presidio-analyzer'] as Svc;
    expect(a.ports).toBeUndefined();
    expect(a.expose).toBeUndefined();
    expect(a.network_mode).toBeUndefined();
    expect(Object.keys(a.networks ?? {})).toEqual(['presidio']);
    expect(overlay.networks.presidio?.internal).toBe(true);
    expect(Object.keys(overlay.networks)).toEqual(['presidio']);
    // Its fixed address is one the redactor URL may name (an internal host).
    const address = a.networks?.presidio?.ipv4_address ?? '';
    expect(isInternalRedactorHost(address)).toBe(true);
    expect(text).toContain(`url: http://${address}:3000`);
  });

  it('logs nothing it is sent, holds nothing of the host, runs with no privilege, by digest', () => {
    const a = overlay.services['presidio-analyzer'] as Svc;
    expect(a.environment?.LOG_LEVEL).toBe('CRITICAL');
    expect(a.volumes).toBeUndefined();
    expect(a.build).toBeUndefined();
    expect(a.read_only).toBe(true);
    expect(a.cap_drop).toEqual(['ALL']);
    expect(a.security_opt).toContain('no-new-privileges:true');
    expect(a.image).toMatch(/^\$\{ASF_PRESIDIO_ANALYZER_IMAGE:\?.*@sha256/);
    expect(text).not.toMatch(/docker\.sock|privileged:\s*true|presidio-anonymizer/);
  });

  it('the default compose.yaml has no Presidio (inv-X-1)', () => {
    expect(readFileSync(`${CORE}compose.yaml`, 'utf8')).not.toMatch(/presidio/i);
  });
});
