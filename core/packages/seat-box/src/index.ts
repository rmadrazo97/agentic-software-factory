// @asf/seat-box: containment candidate A on the `seat` route (v0.6 plan §3.4). Deleted in v0.7
// with the route.
//
// Two places:
//   the microVM   a `Sandbox` (E2B): the worktree; agent commands, through the four tools only;
//                 no login, no token
//   the seat box  `vm/asf-seat-runner` behind a channel: the owner's login and the harness
//                 folder (run token); no worktree
// `createSeatBox` wires both and is the only way the service should use this package.

import type { Sandbox, SandboxHandle, SeatListener, StepKind } from '@asf/seams';
import { hashRunToken } from '@asf/seams';
import { SeatBoxHarnessHost } from './harness-host.js';
import type { SeatRunnerChannel } from './runner-channel.js';
import { mentionsSeatListener, SeatGuardedSandbox } from './seat-isolation.js';
import { SandboxTools } from './tools.js';

export { SeatBoxHarnessHost, type SeatBoxHostOptions } from './harness-host.js';
export {
  directSeatChannel,
  type SeatRunnerChannel,
  type SeatSshChannelOptions,
  sshSeatChannel,
} from './runner-channel.js';
export {
  checkSandboxProxy,
  isProxyVar,
  mentionsSeatListener,
  proxyEndpoint,
  SeatGuardedSandbox,
  type SeatGuardOptions,
  seatHarnessEnv,
} from './seat-isolation.js';
export { cutUtf8, SandboxTools, type SandboxToolsOptions, type StepBinding } from './tools.js';
export { parentRel, worktreeRelPath } from './worktree-path.js';

export interface SeatBoxOptions {
  /** The microVM adapter (E2B in wiring). */
  microVm: Sandbox;
  /** The seat box's runner (`sshSeatChannel` to `asf-seat-runner` in wiring). */
  seatRunner: SeatRunnerChannel;
  seat: SeatListener;
  /** Absolute path of the pinned harness binary in the seat box (the runner's `harness_bin`). */
  harnessBinary: string;
  coreutilsDir?: string;
}

export interface SeatBox {
  /** The microVM as the service must use it: refuses the seat listener and the run token. */
  readonly sandbox: SeatGuardedSandbox;
  /** What the MCP door calls for `sh`, `read`, `write`, `edit`. */
  readonly tools: SandboxTools;
  readonly host: SeatBoxHarnessHost;
  /**
   * A step's tools go live: its run token is refused in anything sent to the microVM, and its
   * hash is bound to the step's microVM. The returned `end` undoes both; call it when the step
   * ends, before `host.kill`.
   */
  startStep(i: { runToken: string; handle: SandboxHandle; kind: StepKind; env: Record<string, string> }): {
    end: () => void;
  };
}

export function createSeatBox(o: SeatBoxOptions): SeatBox {
  const sandbox = new SeatGuardedSandbox(o.microVm, { seat: o.seat });
  const tools = new SandboxTools({ sandbox, ...(o.coreutilsDir ? { coreutilsDir: o.coreutilsDir } : {}) });
  const host = new SeatBoxHarnessHost({ channel: o.seatRunner, binaryPath: o.harnessBinary, seat: o.seat });
  return {
    sandbox,
    tools,
    host,
    startStep(i) {
      for (const [k, v] of Object.entries(i.env)) {
        if (mentionsSeatListener(v, o.seat) || v.includes(i.runToken)) {
          throw new TypeError(`step environment ${k} names the seat listener or holds the run token`);
        }
      }
      const unprotect = sandbox.protect(i.runToken);
      let unbind: () => void;
      try {
        unbind = tools.bind(hashRunToken(i.runToken), { handle: i.handle, kind: i.kind, env: i.env });
      } catch (e) {
        unprotect();
        throw e;
      }
      return {
        end: () => {
          unbind();
          unprotect();
        },
      };
    },
  };
}
