import type { ProxySpec } from './types.js';

/**
 * v0.6 (plan-v0.6 §5, §9 (bc)): the variables that send a process's HTTP(S) through its run's
 * proxy, from the sandbox listener's `ProxySpec`. A `Sandbox` adds nothing to an exec's
 * environment, so the service puts these in a step's environment (the `sh` tool's, the evidence
 * re-run's). `NO_PROXY` is empty: nothing bypasses the proxy (it is the only way out anyway).
 */
export function proxyEnvFor(p: ProxySpec): Record<string, string> {
  return { HTTP_PROXY: p.url, HTTPS_PROXY: p.url, http_proxy: p.url, https_proxy: p.url, NO_PROXY: '', no_proxy: '' };
}
