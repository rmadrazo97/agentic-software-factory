// The per-sandbox CA and its one leaf (plan-v0.6 §3.3, §13 call 7), on `@peculiar/x509` (MIT): we
// write no crypto, only the DER of one name-constraints extension. The CA certificate is the only
// part a sandbox gets (`ProxyHandle.sandbox.caPem`, into the microVM's trust store). The CA's
// private key is generated non-extractable, signs the leaf and is then dropped: it is never
// written anywhere, so a stolen run folder cannot mint a certificate for another host. The leaf's
// key goes to the run folder's SDS file (0600) and is deleted with the run.
import 'reflect-metadata';
import { randomBytes, webcrypto } from 'node:crypto';
import {
  AuthorityKeyIdentifierExtension,
  BasicConstraintsExtension,
  cryptoProvider,
  ExtendedKeyUsage,
  ExtendedKeyUsageExtension,
  Extension,
  KeyUsageFlags,
  KeyUsagesExtension,
  PemConverter,
  SubjectAlternativeNameExtension,
  SubjectKeyIdentifierExtension,
  X509CertificateGenerator,
} from '@peculiar/x509';
import { hostProblem } from './hosts.js';

cryptoProvider.set(webcrypto as unknown as Parameters<typeof cryptoProvider.set>[0]);

/** A CA and one leaf whose SANs are every read host (mirrors, inject hosts) of the run's plan. */
export interface CaFiles {
  /** The CA certificate (PEM): the only part a sandbox gets. */
  caPem: string;
  /** The leaf certificate and key (PEM) Envoy's SDS file serves for the ended-TLS listener. */
  leafCertPem: string;
  leafKeyPem: string;
}

/** Refused before any key is made: no hosts, too many, or a host that is not a plain DNS name. */
export class CaRefused extends Error {
  override readonly name = 'CaRefused';
  constructor(readonly problems: string[]) {
    super(`per-sandbox CA refused: ${problems.join('; ')}`);
  }
}

/** A run's read hosts are few; the cap keeps a certificate (and its SAN list) small. */
export const CA_MAX_HOSTS = 64;
/** How long the CA and leaf are valid: one step's lifetime with margin; the run folder dies sooner. */
export const CA_VALID_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const EC = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const NAME_CONSTRAINTS_OID = '2.5.29.30';

/**
 * A fresh CA, name-constrained (critical) to exactly `hosts`, and one leaf for `hosts` (serverAuth,
 * SANs = `hosts`). Refuses an empty list, duplicates or a host that fails `hostProblem`.
 */
export async function makeSandboxCa(hosts: readonly string[], now: Date = new Date()): Promise<CaFiles> {
  const problems: string[] = [];
  if (hosts.length === 0) problems.push('no hosts');
  if (hosts.length > CA_MAX_HOSTS) problems.push(`more than ${CA_MAX_HOSTS} hosts`);
  if (new Set(hosts).size !== hosts.length) problems.push('duplicate hosts');
  hosts.forEach((h, i) => {
    if (typeof h !== 'string' || hostProblem(h) !== null || h !== h.toLowerCase()) problems.push(`hosts[${i}]`);
  });
  if (problems.length > 0) throw new CaRefused(problems);

  const notBefore = new Date(now.getTime() - CLOCK_SKEW_MS);
  const notAfter = new Date(now.getTime() + CA_VALID_MS);
  const runTag = randomBytes(8).toString('hex');

  // The CA key cannot be exported: it lives only in this call.
  const caKeys = (await webcrypto.subtle.generateKey(EC, false, ['sign', 'verify'])) as webcrypto.CryptoKeyPair;
  const ca = await X509CertificateGenerator.createSelfSigned({
    serialNumber: serial(),
    name: `CN=asf per-sandbox CA ${runTag}`,
    notBefore,
    notAfter,
    keys: caKeys,
    signingAlgorithm: SIGN,
    extensions: [
      new BasicConstraintsExtension(true, 0, true),
      new KeyUsagesExtension(KeyUsageFlags.keyCertSign | KeyUsageFlags.cRLSign, true),
      new Extension(NAME_CONSTRAINTS_OID, true, permittedDnsSubtrees(hosts)),
      await SubjectKeyIdentifierExtension.create(caKeys.publicKey),
    ],
  });

  const leafKeys = (await webcrypto.subtle.generateKey(EC, true, ['sign', 'verify'])) as webcrypto.CryptoKeyPair;
  const leaf = await X509CertificateGenerator.create({
    serialNumber: serial(),
    subject: `CN=${hosts[0]}`,
    issuer: ca.subject,
    notBefore,
    notAfter,
    publicKey: leafKeys.publicKey,
    signingKey: caKeys.privateKey,
    signingAlgorithm: SIGN,
    extensions: [
      new BasicConstraintsExtension(false, undefined, true),
      new KeyUsagesExtension(KeyUsageFlags.digitalSignature, true),
      new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth], false),
      new SubjectAlternativeNameExtension(
        hosts.map((value) => ({ type: 'dns' as const, value })),
        false,
      ),
      await AuthorityKeyIdentifierExtension.create(caKeys.publicKey),
    ],
  });
  const pkcs8 = await webcrypto.subtle.exportKey('pkcs8', leafKeys.privateKey);
  return {
    caPem: ca.toString('pem'),
    leafCertPem: leaf.toString('pem'),
    leafKeyPem: PemConverter.encode(pkcs8, 'PRIVATE KEY'),
  };
}

/** A positive 128-bit serial (the top bit cleared so DER needs no sign byte to stay positive). */
function serial(): string {
  const b = randomBytes(16);
  b[0] = ((b[0] ?? 0) & 0x7f) | 0x01;
  return b.toString('hex');
}

// ---- the one hand-written DER: NameConstraints { permittedSubtrees [0] { GeneralSubtree { dNSName } } } ----

function derLength(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  if (n < 0x10000) return Buffer.from([0x82, n >> 8, n & 0xff]);
  throw new CaRefused(['name constraints too long']);
}

function tlv(tag: number, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
}

/** DER of NameConstraints permitting exactly the given DNS names (and, per RFC 5280, their sub-domains). */
export function permittedDnsSubtrees(hosts: readonly string[]): ArrayBuffer {
  // GeneralSubtree ::= SEQUENCE { base GeneralName }; dNSName is [2] IA5String (implicit, primitive).
  const subtrees = hosts.map((h) => tlv(0x30, tlv(0x82, Buffer.from(h, 'ascii'))));
  // NameConstraints ::= SEQUENCE { permittedSubtrees [0] IMPLICIT GeneralSubtrees (constructed) }.
  const der = tlv(0x30, tlv(0xa0, Buffer.concat(subtrees)));
  return der.buffer.slice(der.byteOffset, der.byteOffset + der.byteLength) as ArrayBuffer;
}
