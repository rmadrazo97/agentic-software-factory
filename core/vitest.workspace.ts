// Vitest configuration for the whole workspace. Vitest 4+ dropped the separate workspace file,
// so this file is a normal config with one inline project per package; scripts pass it with
// --config. The `source` export condition lets tests import sibling packages from src/ without
// a build. `pnpm --filter <pkg> test` runs only that package's project.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

const coreDir = fileURLToPath(new URL('.', import.meta.url));
const packageDirs = [
  ...readdirSync(join(coreDir, 'packages'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(coreDir, 'packages', d.name)),
  join(coreDir, 'e2e'),
  join(coreDir, '..', 'packs', 'core'),
  join(coreDir, '..', 'packs', 'security'),
  join(coreDir, '..', 'packs', 'new-product'),
];

const conditions = ['source', ...defaultServerConditions];

function packageName(dir: string): string {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string };
  return manifest.name;
}

export default defineConfig({
  root: coreDir,
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  test: {
    // Empty packages exist until their work package lands; remove once every package has tests.
    passWithNoTests: true,
    // The MCP SDK's client imports `eventsource-parser`, whose exports carry a `source` condition
    // pointing at .ts files; Node cannot strip types under node_modules, so Vite transforms both.
    server: { deps: { inline: [/@modelcontextprotocol\/sdk/, /eventsource-parser/] } },
    projects: packageDirs.map((dir) => ({
      extends: true,
      test: {
        name: packageName(dir),
        root: dir,
        include: ['src/**/*.test.ts'],
        environment: 'node',
      },
    })),
  },
});
