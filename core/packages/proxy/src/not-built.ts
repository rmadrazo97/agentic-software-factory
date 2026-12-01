/** A wave-A placeholder (V6-0) for a part V6-5 builds. Every call throws, so a caller fails closed. */
export class ProxyNotBuilt extends Error {
  override readonly name = 'ProxyNotBuilt';
  constructor(readonly part: 'ca' | 'envoy-runner' | 'denials') {
    super(`proxy: ${part} is not built yet`);
  }
}
