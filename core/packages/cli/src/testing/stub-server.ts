// A stub of the loopback API made from the catalogue: a real HTTP server on 127.0.0.1 that
// checks the bearer token and door header, validates each body with the action's input schema
// and each canned answer with its output schema, and records every call. Test code only.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  ACTIONS,
  type ActionInput,
  type ActionOutput,
  ApiError,
  DOOR_HEADER,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  OPTIONAL_ACTIONS,
  type OptionalActionName,
  type OptionalActionOutput,
  UNDO_ACTION,
  type UndoInput,
  type UndoOutput,
  USER_TOKEN_HEADER,
} from '@asf/api';

export type StubHandler<N extends HttpActionName> = (
  input: ActionInput<N>,
  n: number,
) => ActionOutput<N> | Promise<ActionOutput<N>>;

export interface StubCall {
  name: HttpActionName;
  body: unknown;
  door: string | undefined;
  /** v0.8: the person's forge token header (`USER_TOKEN_HEADER`), when the CLI sent one. */
  userToken?: string;
}

export interface StubServer {
  url: string;
  calls: StubCall[];
  on<N extends HttpActionName>(name: N, h: StubHandler<N>): void;
  callsOf(name: HttpActionName): StubCall[];
  /**
   * AU-7: serves an optional action (`OPTIONAL_ACTIONS`), as a start whose module is on; without
   * one its route answers 404, as the real service's does. Its calls are not in `calls`.
   */
  onOptional<N extends OptionalActionName>(name: N, h: () => OptionalActionOutput<N>): void;
  /** V1 plan, item 7: serves `undo` (`UNDO_ACTION`) the same way; its input reaches `h`, which may refuse. */
  onUndo(h: (input: UndoInput) => UndoOutput): void;
  close(): Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function startStubServer(apiToken: string): Promise<StubServer> {
  const handlers = new Map<HttpActionName, StubHandler<HttpActionName>>();
  const counts = new Map<HttpActionName, number>();
  const calls: StubCall[] = [];
  const byPath = new Map<string, HttpActionName>(HTTP_ACTION_NAMES.map((n) => [ACTIONS[n].path as string, n]));
  const defs = { ...OPTIONAL_ACTIONS, undo: UNDO_ACTION } as const;
  const optional = new Map<string, { name: keyof typeof defs; h: (input: never) => unknown }>();

  const server: Server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const opt = req.method === 'POST' ? optional.get(req.url ?? '') : undefined;
    if (opt) {
      if (req.headers.authorization !== `Bearer ${apiToken}`) {
        return send(401, new ApiError('unauthorized', 'bad API token').toBody());
      }
      const def = defs[opt.name];
      const okDoor = (def.doors as readonly string[]).includes(String(req.headers[DOOR_HEADER]));
      if (!okDoor) return send(403, new ApiError('forbidden', 'door does not hold the action', 'door').toBody());
      const input = def.input.safeParse(JSON.parse((await readBody(req)) || 'null'));
      if (!input.success) return send(400, new ApiError('invalid-input', 'bad input').toBody());
      try {
        return send(200, def.output.parse(opt.h(input.data as never)));
      } catch (e) {
        if (e instanceof ApiError) return send(e.status, e.toBody());
        return send(500, new ApiError('internal', 'stub handler failed').toBody());
      }
    }
    const name = byPath.get(req.url ?? '');
    if (req.method !== 'POST' || !name) return send(404, new ApiError('not-found', 'no such action').toBody());
    if (req.headers.authorization !== `Bearer ${apiToken}`) {
      return send(401, new ApiError('unauthorized', 'bad API token').toBody());
    }
    const door = req.headers[DOOR_HEADER];
    const raw = await readBody(req);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return send(400, new ApiError('invalid-input', 'not JSON').toBody());
    }
    const userToken = req.headers[USER_TOKEN_HEADER];
    calls.push({
      name,
      body,
      door: typeof door === 'string' ? door : undefined,
      ...(typeof userToken === 'string' ? { userToken } : {}),
    });
    if (door !== 'cli' || !(ACTIONS[name].doors as readonly string[]).includes(door)) {
      return send(403, new ApiError('forbidden', 'door does not hold the action', 'door').toBody());
    }
    const input = ACTIONS[name].input.safeParse(body);
    if (!input.success) return send(400, new ApiError('invalid-input', 'bad input').toBody());
    const h = handlers.get(name);
    if (!h) return send(500, new ApiError('internal', `stub has no handler for ${name}`).toBody());
    const n = (counts.get(name) ?? 0) + 1;
    counts.set(name, n);
    try {
      const out = await h(input.data as never, n);
      // The stub must answer what the real service may answer.
      return send(200, ACTIONS[name].output.parse(out));
    } catch (e) {
      if (e instanceof ApiError) return send(e.status, e.toBody());
      return send(500, new ApiError('internal', 'stub handler failed').toBody());
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    on(name, h) {
      handlers.set(name, h as unknown as StubHandler<HttpActionName>);
    },
    callsOf: (name) => calls.filter((c) => c.name === name),
    onOptional(name, h) {
      optional.set(OPTIONAL_ACTIONS[name].path as string, { name, h });
    },
    onUndo(h) {
      optional.set(UNDO_ACTION.path, { name: 'undo', h });
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
