// Entry point: `node dist/main.js`. Exits 1, with a masked one-line reason, when a file is
// missing, too widely readable or invalid, or Slack refuses the tokens.
import { SlackStartError } from './bolt.js';
import { SlackConfigError } from './config.js';
import { errorName, stderrLogger } from './log.js';
import { runSlackDoor } from './run.js';

const logger = stderrLogger();

try {
  const running = await runSlackDoor({ logger });
  const shutdown = () => {
    void running.stop().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (e) {
  if (e instanceof SlackConfigError || e instanceof SlackStartError) logger.error(`not started: ${e.message}`);
  else logger.error(`not started (${errorName(e)})`);
  process.exit(1);
}
