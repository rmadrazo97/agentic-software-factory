// The MCP door's contract with the service (plan §10). `@asf/mcp` (WP-9) is a transport: it
// checks the bearer token's kind and form, then asks the service for the input. The service
// (WP-12) implements `StepInputSource`; wiring (WP-10) starts the door with it.
import type { SessionInput, StepInput } from './steps.js';

export interface StepInputSource {
  /**
   * The input of the step whose run-token hash is `tokenHash`, only while that step is
   * `running`; null otherwise (wrong token, other step, ended step). Triage has no token.
   */
  forRunToken(tokenHash: string): Promise<Exclude<StepInput, SessionInput> | null>;
  /** The item's accepted brief as a session input; null when the item has no accepted brief. */
  forSession(key: string): Promise<SessionInput | null>;
}

export interface McpDoorOptions {
  /** Always `127.0.0.1`. */
  host: string;
  port: number;
  /** The API token: the HMAC key of session tokens. Never logged. */
  apiToken: string;
  source: StepInputSource;
  now: () => Date;
}

/** Refusal codes the MCP door answers with (as an MCP tool error); no other detail is given. */
export const MCP_REFUSALS = [
  'no-token',
  'malformed',
  'bad-signature',
  'expired',
  'too-long',
  'not-running',
  'no-brief',
] as const;
export type McpRefusal = (typeof MCP_REFUSALS)[number];

export interface McpDoor {
  readonly url: string;
  close(): Promise<void>;
}
