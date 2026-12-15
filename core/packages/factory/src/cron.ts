// plan-ofs WP2b (§6.6, §10 S27): the cron rule of a `schedule/cron_fired` automation, copied from the
// service's `parseCron` (SV/triggers/clock.ts), which this package may not import (depcruise
// `factory-imports-only-api-ofs`). A schedule was refused at service start; in profile 1 it is code,
// so the same rule refuses it at validate and apply (§7.1a). Five fields in UTC (minute, hour, day
// of month, month, day of week); the minute is one number, so two due times are at least
// `SCHEDULE_MIN_INTERVAL_MINUTES` apart; names, `@` descriptors and seconds are refused.
import { SCHEDULE_MIN_INTERVAL_MINUTES } from '@asf/api';

/** `CronSchema`'s bounds (A/triggers.ts: `z.string().min(9).max(100)`). */
export const CRON_MIN_LENGTH = 9;
export const CRON_MAX_LENGTH = 100;

const FIELD_RE = /^(?:\*|\d{1,2}(?:-\d{1,2})?)(?:\/\d{1,2})?$/;

function fieldProblem(text: string, min: number, max: number, what: string): string | null {
  for (const part of text.split(',')) {
    if (!FIELD_RE.test(part)) return `${what}: not a cron field`;
    const [range = '', stepText] = part.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) return `${what}: bad step`;
    let lo = min;
    let hi = max;
    if (range !== '*') {
      const [a = '', b] = range.split('-');
      lo = Number(a);
      hi = b === undefined ? (stepText === undefined ? lo : max) : Number(b);
    }
    if (lo < min || hi > max || lo > hi) return `${what}: out of range`;
  }
  return null;
}

/** Why a cron line is refused (the service's `CronError` texts), or null when it is valid. */
export function cronProblem(line: string): string | null {
  // A/triggers.ts CronSchema: 9 to 100 characters (bounded before it is parsed).
  if (line.length < CRON_MIN_LENGTH || line.length > CRON_MAX_LENGTH) {
    return `${CRON_MIN_LENGTH} to ${CRON_MAX_LENGTH} characters`;
  }
  const parts = line.trim().split(/\s+/);
  if (parts.length !== 5) return 'five fields: minute hour day month weekday';
  const [m = '', h = '', dom = '', mon = '', dow = ''] = parts;
  if (!/^\d{1,2}$/.test(m)) {
    return `the minute is one number (at least ${SCHEDULE_MIN_INTERVAL_MINUTES} minutes between runs)`;
  }
  if (Number(m) > 59) return 'minute: out of range';
  return (
    fieldProblem(h, 0, 23, 'hour') ??
    fieldProblem(mon, 1, 12, 'month') ??
    fieldProblem(dom, 1, 31, 'day') ??
    fieldProblem(dow, 0, 7, 'weekday')
  );
}
