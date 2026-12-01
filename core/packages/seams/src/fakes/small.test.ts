import { describe, expect, it } from 'vitest';
import { systemClock } from '../clock.js';
import { clockContract, modelRouteContract, telemetryContract } from '../contract/small.js';
import { ExportFailed } from '../errors.js';
import { noopTelemetry } from '../telemetry.js';
import { FakeClock } from './clock.js';
import { fakeSeatRoute } from './route.js';
import { RecordingTelemetry } from './telemetry.js';

modelRouteContract('fakeSeatRoute', async () => fakeSeatRoute);
telemetryContract('noopTelemetry', async () => noopTelemetry);
telemetryContract('RecordingTelemetry', async () => new RecordingTelemetry());
clockContract('systemClock', async () => ({ clock: systemClock }));
clockContract('FakeClock', async () => {
  const clock = new FakeClock();
  return { clock, advance: (ms) => clock.advance(ms) };
});

describe('v0.4: flush on the two in-process telemetries', () => {
  it('noopTelemetry sends nothing and resolves zeros', async () => {
    noopTelemetry.event({ event: 'gate.refused' });
    await expect(noopTelemetry.flush()).resolves.toEqual({ sent: 0, rejected: 0 });
  });

  it('RecordingTelemetry counts, fails once on demand, and reports rejects', async () => {
    const t = new RecordingTelemetry();
    t.event({ event: 'gate.refused', logId: 3, at: new Date(0) });
    t.event({ event: 'kill_switch', logId: 4 });
    t.failNextFlush(503);
    const err = await t.flush().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExportFailed);
    expect((err as ExportFailed).status).toBe(503);
    expect((err as ExportFailed).message).toBe('OTLP export failed: 503');
    t.event({ event: 'gate.refused', logId: 3 });
    t.rejectNext(1);
    await expect(t.flush()).resolves.toEqual({ sent: 0, rejected: 1 });
    await expect(t.flush()).resolves.toEqual({ sent: 0, rejected: 0 });
    expect(t.flushes).toBe(3);
    expect(t.calls).toHaveLength(3);
    t.throwOnCall();
    expect(() => t.event({ event: 'gate.refused' })).toThrow();
  });
});
