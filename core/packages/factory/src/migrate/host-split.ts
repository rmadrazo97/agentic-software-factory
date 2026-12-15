// plan-ofs WP8b (§7.1, §7.2): the host half of `convertLegacy` alone, for `poc-setup.sh`'s
// `render_host_yaml`. Setup renders the `service.yaml` keys it owns and derives `host.yaml`'s from
// them through the very split `factory migrate` runs, so a setup-written `host.yaml` holds what a
// migration of the same `service.yaml` would. Pure.
import { convertLegacy } from './convert.js';

/** A legacy tree that sets nothing, so the conversion contributes only the host split. */
const HOST_ONLY_TREE = {
  factory: { spec: {} },
  policy: { spec: {} },
  models: { provider: 'anthropic', plan: 'seat', tiers: {} },
} as const;

/**
 * `host.yaml`'s document for a raw (unparsed) `service.yaml`: bindings, trust anchors, `trust.*` and
 * secret bindings (§7.2). A key that moves into code is not in it. Throws `ConvertError` as
 * `convertLegacy` does (a key with no §7.1 row, a secret in a URL, …).
 */
export function hostOfServiceConfig(service: unknown): Record<string, unknown> {
  return convertLegacy(HOST_ONLY_TREE, { service }, { controlRepo: { owner: 'local', name: 'local' } }).host;
}
