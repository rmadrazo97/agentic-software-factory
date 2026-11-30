import { fileURLToPath } from 'node:url';

/** `core/vm/asf-runner` in this checkout. */
export const RUNNER_PATH = fileURLToPath(new URL('../../../../vm/asf-runner', import.meta.url));
