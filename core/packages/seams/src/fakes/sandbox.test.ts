import { sandboxContract } from '../contract/sandbox.js';
import { FakeSandbox } from './sandbox.js';

sandboxContract('FakeSandbox', async () => {
  const sandbox = new FakeSandbox();
  return { sandbox, pathOf: (h) => sandbox.pathOf(h), cleanup: () => sandbox.cleanup() };
});
