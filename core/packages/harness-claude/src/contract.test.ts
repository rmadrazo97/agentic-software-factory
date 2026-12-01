import {
  harnessContract,
  harnessKeyRouteContract,
  harnessRaiseContract,
  harnessSeatContract,
} from '@asf/seams/contract';
import { ClaudeHarness } from './harness.js';

const make = async () => ({ harness: new ClaudeHarness({ binaryPath: '/opt/asf/harness/2.1.332/claude' }) });

harnessContract('ClaudeHarness', make);
harnessRaiseContract('ClaudeHarness', make);
// v0.6 §3.4 (inv-51): the seat-box launch of candidate A.
harnessSeatContract('ClaudeHarness', make);
// v0.7 (3.5; request V7-7 #1): a key-route launch in the microVM.
harnessKeyRouteContract('ClaudeHarness', make);
