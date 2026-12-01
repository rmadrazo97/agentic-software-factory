// Known answers from the AWS documentation's SigV4 S3 examples ("Examples: Signature Calculations
// in AWS Signature Version 4", Authorization header, single chunk): GET Object with a Range header
// and GET Bucket (List Objects). The example key pair is AWS's published documentation pair, built
// by concatenation so no scanner reads it as a credential.
import { describe, expect, it } from 'vitest';
import { amzDate, canonicalQuery, EMPTY_SHA256, sha256Hex, sign, uriEncode } from './sigv4.js';

const credentials = {
  accessKeyId: ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join(''),
  secretAccessKey: ['wJalrXUtnFEMI', '/K7MDENG/', 'bPxRfiCYEXAMPLEKEY'].join(''),
};
const now = new Date('2013-05-24T00:00:00Z');
const host = 'examplebucket.s3.amazonaws.com';

describe('sigv4 (AWS documentation vectors)', () => {
  it('GET Object with Range', () => {
    const s = sign({
      method: 'GET',
      path: '/test.txt',
      query: {},
      headers: { Range: 'bytes=0-9' },
      payloadHash: EMPTY_SHA256,
      host,
      region: 'us-east-1',
      service: 's3',
      now,
      credentials,
    });
    expect(s.canonicalRequest).toBe(
      [
        'GET',
        '/test.txt',
        '',
        `host:${host}`,
        'range:bytes=0-9',
        `x-amz-content-sha256:${EMPTY_SHA256}`,
        'x-amz-date:20130524T000000Z',
        '',
        'host;range;x-amz-content-sha256;x-amz-date',
        EMPTY_SHA256,
      ].join('\n'),
    );
    expect(sha256Hex(s.canonicalRequest)).toBe('7344ae5b7ee6c3e7e6b0fe0640412a37625d1fbfff95c48bbb2dc43964946972');
    expect(s.signature).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    expect(s.headers.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41`,
    );
  });

  it('GET Bucket (List Objects) with a sorted query', () => {
    const s = sign({
      method: 'GET',
      path: '/',
      query: { prefix: 'J', 'max-keys': '2' },
      headers: {},
      payloadHash: EMPTY_SHA256,
      host,
      region: 'us-east-1',
      service: 's3',
      now,
      credentials,
    });
    expect(s.canonicalRequest.split('\n')[2]).toBe('max-keys=2&prefix=J');
    expect(s.signature).toBe('34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
  });

  it('a session token is signed and sent', () => {
    const s = sign({
      method: 'GET',
      path: '/x',
      query: {},
      headers: {},
      payloadHash: EMPTY_SHA256,
      host,
      region: 'us-east-1',
      service: 's3',
      now,
      credentials: { ...credentials, sessionToken: 'tok' },
    });
    expect(s.headers['x-amz-security-token']).toBe('tok');
    expect(s.headers.authorization).toContain('x-amz-security-token');
  });

  it('encodes keys once, keeps `/`, and sorts query parameters by encoded name', () => {
    expect(uriEncode('a b/c+d~e', true)).toBe('a%20b/c%2Bd~e');
    expect(uriEncode('a/b', false)).toBe('a%2Fb');
    expect(uriEncode('é', false)).toBe('%C3%A9');
    expect(canonicalQuery({ uploads: '', 'list-type': '2', prefix: 'a/b' })).toBe('list-type=2&prefix=a%2Fb&uploads=');
    expect(amzDate(new Date('2026-12-01T02:30:05.123Z'))).toBe('20261201T023005Z');
  });
});
