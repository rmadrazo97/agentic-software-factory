import { harnessContract } from '@asf/seams/contract';
import { ClaudeHarness } from './harness.js';

harnessContract('ClaudeHarness', async () => ({
  harness: new ClaudeHarness({ binaryPath: '/opt/asf/harness/2.1.332/claude' }),
}));
