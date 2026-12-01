// v0.8 agentic defence (VS-0): the store ports wave B fills are fail-closed stubs until then. Each
// method throws `StoreNotBuilt` (named by the port), never answers empty, so a caller that reaches
// one while its module is off fails loudly instead of reading "nothing there".
export class StoreNotBuilt extends Error {
  override readonly name = 'StoreNotBuilt';
  constructor(readonly port: 'triggers' | 'depwatch' | 'pages') {
    super(`store ${port}: not built`);
  }
}
