// Which answers of the commands behind `outsideVantages` count as open, refused or "could not try".
// The commands themselves run on the KVM host only (`conformance.real.test.ts`).
import { describe, expect, it } from 'vitest';
import { outsideVantages, type Ran, type Run } from './outside.js';

const to = { host: '10.11.0.1', port: 49983 };
const answer = (code: number | null, stdout = ''): Ran => ({ code, stdout, stderr: 'why' });

async function vantages(r: Ran, setUp = answer(0)) {
  const calls: { argv: string[]; uid?: number }[] = [];
  const scripts: string[] = [];
  const run: Run = async (argv, o) => {
    if (argv[1] === 'network') return answer(0, '172.17.0.1\n');
    if (argv[2]?.includes('asf-beyond')) {
      scripts.push(argv[2]);
      return argv[3] === 'set-up' ? setUp : answer(0);
    }
    calls.push({ argv, ...(o?.uid === undefined ? {} : { uid: o.uid }) });
    return r;
  };
  return { v: await outsideVantages(run), calls, scripts };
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

  it('another machine: no answer in time is refused; a place that is not there throws', async () => {
    const { v, calls } = await vantages(answer(0));
    expect(await v.otherMachine.connects(to)).toBe(true);
    expect(calls[0]?.argv.slice(0, 4)).toEqual(['ip', 'netns', 'exec', 'asf-outside']);
    for (const code of [1, 124]) expect(await (await vantages(answer(code))).v.otherMachine.connects(to)).toBe(false);
    for (const r of [answer(255), answer(null), { code: 1, stdout: '', stderr: 'Cannot open network namespace' }])
      await expect((await vantages(r)).v.otherMachine.connects(to)).rejects.toThrow('could not try');
  });

  it('the stand-in is let through ahead of any rule that refuses; the listener beyond the host gets no rule', async () => {
    const { v, scripts } = await vantages(answer(0));
    expect(scripts[0]?.match(/^iptables -[AI] .*$/gm)).toEqual([
      'iptables -I FORWARD -i asf-out0 -j ACCEPT',
      'iptables -I FORWARD -o asf-out0 -j ACCEPT',
    ]);
    expect(v.bridgeContainer.beyond).toEqual(v.otherMachine.beyond);
    expect('beyond' in v.hostUser).toBe(false);
    await v.close();
    expect(scripts[1]).not.toMatch(/ -[AI] FORWARD/);
  });

  it('a set-up that fails is taken down again and throws', async () => {
    await expect(vantages(answer(0), answer(1))).rejects.toThrow('could not try');
  });

  it('no Docker, no vantage points: the suite fails, it does not skip', async () => {
    await expect(outsideVantages(async () => answer(127))).rejects.toThrow('could not try');
  });
});
