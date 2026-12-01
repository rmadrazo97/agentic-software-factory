// @asf/seat-box: containment candidate A on the `seat` route (v0.6 plan §3.4). Deleted in v0.7
// with the route.
//
// Two places, two `Sandbox` instances that must never be the same:
//   the microVM   the worktree; agent commands, through the four tools only; no login, no token
//   the seat box  the owner's login and the harness folder (run token); no worktree
// `createSeatBox` wires both and is the only way the service should use this package.
import { hashRunToken } from '@asf/api';
import type { Sandbox, SandboxHandle, StepKind } from '@asf/seams';
import { SeatBoxHarnessHost } from './harness-host.js';
import type { SeatListener } from './proposed-contract.js';
import { mentionsSeatListener, SeatGuardedSandbox } from './seat-isolation.js';
import { SandboxTools } from './tools.js';

export { SeatBoxHarnessHost, type SeatBoxHostOptions } from './harness-host.js';
export * from './proposed-contract.js';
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
  /** The seat box (the PoC VM's runner in wiring). */
  seatBox: Sandbox;
  seat: SeatListener;
  /** Absolute path of the pinned harness binary in the seat box. */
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
  if (o.microVm === o.seatBox) throw new TypeError('the microVM and the seat box must be different sandboxes');
  const sandbox = new SeatGuardedSandbox(o.microVm, { seat: o.seat });
  const tools = new SandboxTools({ sandbox, ...(o.coreutilsDir ? { coreutilsDir: o.coreutilsDir } : {}) });
  const host = new SeatBoxHarnessHost({ seatBox: o.seatBox, binaryPath: o.harnessBinary, seat: o.seat });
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
