import { harnessContract, harnessRaiseContract } from '@asf/seams/contract';
import { ClaudeHarness } from './harness.js';

const make = async () => ({ harness: new ClaudeHarness({ binaryPath: '/opt/asf/harness/2.1.332/claude' }) });

harnessContract('ClaudeHarness', make);
harnessRaiseContract('ClaudeHarness', make);
