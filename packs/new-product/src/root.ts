import { fileURLToPath } from 'node:url';

/** The pack folder: `src/` and `dist/` both sit one level below it. */
export const PACK_ROOT = fileURLToPath(new URL('..', import.meta.url));
