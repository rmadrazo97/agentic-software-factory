// The per-sandbox CA and its one leaf (plan-v0.6 §3.3, §13 call 7): V6-5 builds it on
// `@peculiar/x509` (MIT, a dependency of this package; "we write no crypto"). The CA certificate goes
// into the microVM's trust store (`ProxyHandle.sandbox.caPem`); its key never leaves the run folder
// (0700) and is deleted with the run. Wave-A placeholder: it throws, so a caller fails closed.
import { ProxyNotBuilt } from './not-built.js';

/** A CA and one leaf whose SANs are every read host (mirrors, inject hosts) of the run's plan. */
export interface CaFiles {
  /** The CA certificate (PEM): the only part a sandbox gets. */
  caPem: string;
  /** The leaf certificate and key (PEM) Envoy's SDS file serves for the ended-TLS listener. */
  leafCertPem: string;
  leafKeyPem: string;
}

/**
 * A fresh CA (short-lived, name-constrained to `hosts` where the library allows it) and one leaf
 * for `hosts`. Refuses an empty list or a host that fails `hostProblem` (V6-5).
 */
export async function makeSandboxCa(_hosts: readonly string[]): Promise<CaFiles> {
  throw new ProxyNotBuilt('ca');
}
