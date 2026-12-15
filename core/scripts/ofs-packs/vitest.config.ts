// plan-ofs WP4: the workspace's vitest projects with `@asf/pack-core`'s `corePack` built by
// `packFromVendored` (`pack-core.ts` here). Run the tests that take that corePack with it, unchanged:
//   pnpm run test:ofs-packs
import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vitest/config';
import base from '../../vitest.workspace.ts';

export default mergeConfig(base, {
  resolve: {
    alias: [{ find: /^@asf\/pack-core$/, replacement: fileURLToPath(new URL('./pack-core.ts', import.meta.url)) }],
  },
});
