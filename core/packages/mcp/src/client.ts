// The reference MCP client: the official SDK client reading `get_step_input` the way `claude`
// does (streamable HTTP, `Authorization: Bearer <token>`). Tests and e2e use it; it is not a door.
import { GET_STEP_INPUT_TOOL, type McpFault, type McpRefusal, type StepInput, StepInputSchema } from '@asf/api';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export type ReadStepInputResult =
  | { ok: true; input: StepInput }
  | { ok: false; refusal: McpRefusal | McpFault | 'unknown' };

/** Connects, lists the tools, calls `get_step_input` once and disconnects. */
export async function readStepInput(i: { url: string; token: string | null }): Promise<ReadStepInputResult> {
  const headers: Record<string, string> = i.token === null ? {} : { authorization: `Bearer ${i.token}` };
  const transport = new StreamableHTTPClientTransport(new URL(i.url), { requestInit: { headers } });
  const client = new Client({ name: 'asf-reference-client', version: '0.1.0' });
  await client.connect(transport);
  try {
    const result = await client.callTool({ name: GET_STEP_INPUT_TOOL, arguments: {} });
    const first = (result.content as { type: string; text?: string }[] | undefined)?.[0];
    const text = first?.type === 'text' ? (first.text ?? '') : '';
    if (result.isError) {
      const m = /^refused: ([a-z-]+)$/.exec(text);
      return { ok: false, refusal: m ? (m[1] as McpRefusal | McpFault) : 'unknown' };
    }
    return { ok: true, input: StepInputSchema.parse(JSON.parse(text)) };
  } finally {
    await client.close();
  }
}
