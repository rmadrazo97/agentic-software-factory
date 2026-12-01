// The `new_host` flag: does the new copy name an absolute URL whose host is neither in the
// script's `hosts` nor anywhere else in the inventory? A metadata hint for triage, not a control:
// a skimmer can build its host at run time, and this scan never sees that. The bytes are scanned
// as Latin-1 (any byte sequence decodes) with one linear pattern, and only host names leave here.

const URL_HOST = /(?:https?|wss?):\/\/([a-z0-9.-]{1,253})/gi;
/** Distinct hosts kept per script: a file listing more is itself worth the flag. */
const HOSTS_MAX = 500;

export function referencedHosts(bytes: Uint8Array): { hosts: ReadonlySet<string>; truncated: boolean } {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  const hosts = new Set<string>();
  for (const m of text.matchAll(URL_HOST)) {
    const h = (m[1] as string).toLowerCase().replace(/\.+$/, '');
    if (h === '' || h.startsWith('.') || h.includes('..')) continue;
    hosts.add(h);
    if (hosts.size > HOSTS_MAX) return { hosts, truncated: true };
  }
  return { hosts, truncated: false };
}

/** True when the copy names a host the inventory does not (or names too many to tell). */
export function namesNewHost(bytes: Uint8Array, known: ReadonlySet<string>): boolean {
  const { hosts, truncated } = referencedHosts(bytes);
  if (truncated) return true;
  for (const h of hosts) if (!known.has(h)) return true;
  return false;
}
