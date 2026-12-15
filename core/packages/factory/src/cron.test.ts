// plan-ofs WP2b, §10 S27: the cron rule copied from the service's `parseCron` (SV/triggers/clock.ts).
import { describe, expect, it } from 'vitest';
import { cronProblem } from './cron.js';

describe('cronProblem (the service rule, at validate and apply)', () => {
  it.each(['0 3 * * *', '15 */2 * * 1-5', '0 0 1 1 *', '59 23 31 12 7', '5 1,13 * * *'])('accepts %s', (line) => {
    expect(cronProblem(line)).toBeNull();
  });

  it.each([
    ['*/30 * * * *', 'the minute is one number (at least 60 minutes between runs)'],
    ['0,30 * * * *', 'the minute is one number (at least 60 minutes between runs)'],
    ['@hourly', '9 to 100 characters'],
    ['@annually', 'five fields: minute hour day month weekday'],
    [`0 3 * * ${'1,'.repeat(48)}1`, '9 to 100 characters'],
    ['0 0 3 * * *', 'five fields: minute hour day month weekday'],
    ['60 * * * *', 'minute: out of range'],
    ['0 24 * * *', 'hour: out of range'],
    ['0 3 * JAN *', 'month: not a cron field'],
    ['0 3 32 * *', 'day: out of range'],
    ['0 3 * * 8', 'weekday: out of range'],
    ['0 3/0 * * *', 'hour: bad step'],
  ])('refuses %s', (line, why) => {
    expect(cronProblem(line)).toBe(why);
  });
});
