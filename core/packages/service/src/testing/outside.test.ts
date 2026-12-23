// Which answers of the commands behind `outsideVantages` count as open, refused or "could not try".
// The commands themselves run on the KVM host only (`conformance.real.test.ts`).
import { describe, expect, it } from 'vitest';
import { outsideVantages, type Ran, type Run } from './outside.js';

const to = { host: '10.11.0.1', port: 49983 };
const answer = (code: number | null, stdout = ''): Ran => ({ code, stdout, stderr: 'why' });

async function vantages(r: Ran) {
  const calls: { argv: string[]; uid?: number }[] = [];
  const run: Run = async (argv, o) => {
    if (argv[1] === 'network') return answer(0, '172.17.0.1\n');
    calls.push({ argv, ...(o?.uid === undefined ? {} : { uid: o.uid }) });
    return r;
  };
  return { v: await outsideVantages(run), calls };
}

describe('outsideVantages', () => {
  it('a user that is not root: exit 0 is open, 1 or its time limit is refused, anything else throws', async () => {
    const { v, calls } = await vantages(answer(0));
    expect(await v.hostUser.connects(to)).toBe(true);
    expect(calls[0]?.uid).toBe(65534);
    expect(calls[0]?.argv.slice(-2)).toEqual(['10.11.0.1', '49983']);
    for (const code of [1, null]) expect(await (await vantages(answer(code))).v.hostUser.connects(to)).toBe(false);
    await expect((await vantages(answer(127))).v.hostUser.connects(to)).rejects.toThrow('could not try');
  });

  it('a container on the bridge: exit 1 is refused; an exit of Docker itself throws', async () => {
    const { v, calls } = await vantages(answer(0));
    expect(v.bridgeContainer.hostAddress).toBe('172.17.0.1');
    expect(await v.bridgeContainer.connects(to)).toBe(true);
    expect(calls[0]?.argv).toEqual(expect.arrayContaining(['--network', 'bridge']));
    expect(await (await vantages(answer(1))).v.bridgeContainer.connects(to)).toBe(false);
    for (const code of [125, 126, 127, null])
      await expect((await vantages(answer(code))).v.bridgeContainer.connects(to)).rejects.toThrow('could not try');
  });

  it('another machine: only its own word counts; a set-up that failed throws', async () => {
    expect(await (await vantages(answer(0, 'open\n'))).v.otherMachine.connects(to)).toBe(true);
    expect(await (await vantages(answer(0, 'closed\n'))).v.otherMachine.connects(to)).toBe(false);
    for (const r of [answer(1), answer(0), answer(1, 'open\n')])
      await expect((await vantages(r)).v.otherMachine.connects(to)).rejects.toThrow('could not try');
  });

  it('no Docker, no vantage points: the suite fails, it does not skip', async () => {
    await expect(outsideVantages(async () => answer(127))).rejects.toThrow('could not try');
  });
});
