import { systemClock } from '../clock.js';
import { clockContract, modelRouteContract, telemetryContract } from '../contract/small.js';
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
