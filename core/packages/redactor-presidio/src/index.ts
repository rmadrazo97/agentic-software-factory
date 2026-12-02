import { maskRedactor, type Redactor } from '@asf/seams';
import { PresidioRedactor, type PresidioRedactorOptions } from './presidio-redactor.js';

export { maskRedactor, type PresidioRedactorConfig, type Redactor, type RedactorEvent } from '@asf/seams';
export {
  DEFAULT_LANGUAGE,
  DEFAULT_MAX_CHARS,
  DEFAULT_TIMEOUT_MS,
  PresidioRedactorConfigSchema,
  RedactorConfigError,
  resolvePresidioConfig,
} from './config.js';
export {
  checkPresidio,
  OFF_LIST_KEY,
  OFF_LIST_PLACEHOLDER,
  type PresidioCheck,
  PresidioRedactor,
  type PresidioRedactorOptions,
} from './presidio-redactor.js';

/**
 * Off unless configured: no `DeployConfig.redactor` gives the built-in mask only. A config that
 * is present but invalid throws `RedactorConfigError` (X-4), never a silent mask-only fallback.
 */
export function redactorFromConfig(config: unknown, options: PresidioRedactorOptions = {}): Redactor {
  if (config === undefined || config === null) return maskRedactor;
  return new PresidioRedactor(config, options);
}
