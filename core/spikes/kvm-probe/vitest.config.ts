// Probe only: the unmodified contracts, over an adapter whose client is told where envd is.
import { fileURLToPath } from 'node:url';
import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

const conditions = ['source', ...defaultServerConditions];
const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig({
  root,
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  test: {
    server: { deps: { inline: [/@modelcontextprotocol\/sdk/, /eventsource-parser/] } },
    include: ['*.test.ts'],
    environment: 'node',
    testTimeout: Number(process.env.PROBE_TEST_TIMEOUT ?? 60_000),
    hookTimeout: 60_000,
  },
});
