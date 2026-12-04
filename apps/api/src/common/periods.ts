// Reporting periods shared by the owner console and company reports.
import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { ApiError } from './http.js';

export const monthStartUtc = (d = new Date(), back = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1));

/** Periods for revenue and reports: last 7 days, last 4 weeks (from Monday) or last 3 months, oldest first. */
export function periods(kind: 'day' | 'week' | 'month', now = new Date()) {
  const DAY = 86_400_000;
  const day = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }).format(d);
  const out: Array<{ from: Date; to: Date; label: string }> = [];
  if (kind === 'day') {
    for (let i = 6; i >= 0; i--) {
      const from = new Date(day(now).getTime() - i * DAY);
      out.push({ from, to: new Date(from.getTime() + DAY), label: fmt(from, { day: 'numeric', month: 'short' }) + (i === 0 ? ' (today)' : '') });
    }
  } else if (kind === 'week') {
    const monday = new Date(day(now).getTime() - ((now.getUTCDay() + 6) % 7) * DAY);
    for (let i = 3; i >= 0; i--) {
      const from = new Date(monday.getTime() - i * 7 * DAY);
      const to = new Date(from.getTime() + 7 * DAY);
      const last = fmt(new Date(to.getTime() - DAY), { day: 'numeric', month: 'short' });
      out.push({ from, to, label: `${fmt(from, { day: 'numeric', month: 'short' })} to ${last}${i === 0 ? ' (so far)' : ''}` });
    }
  } else {
    for (let i = 2; i >= 0; i--) {
      const from = monthStartUtc(now, i);
      out.push({ from, to: monthStartUtc(now, i - 1), label: fmt(from, { month: 'short', year: 'numeric' }) + (i === 0 ? ' (this month)' : '') });
    }
  }
  return out;
}

/** Date range + grouping chosen on a report page: from/to are calendar days (UTC), `to` included. */
export const RangeQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-01-31'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-01-31'),
  group: z.enum(['day', 'week', 'month']).default('month'),
});

/**
 * The buckets of a report range: each day, each week from Monday, or each calendar month (UTC), with a label.
 * Throws a 400 for a range the reports do not allow (end before start, over 3 years, daily over 3 months).
 */
export function rangeBuckets(q: z.infer<typeof RangeQuery>) {
  const DAY = 86_400_000;
  const from = new Date(`${q.from}T00:00:00Z`);
  const to = new Date(new Date(`${q.to}T00:00:00Z`).getTime() + DAY);
  const bad = (msg: string, field: string) => new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', msg, [{ path: [field], message: msg }]);
  if (to <= from) throw bad('The end date is before the start date', 'to');
  if (to.getTime() - from.getTime() > 3 * 366 * DAY) throw bad('Pick at most 3 years', 'from');
  if (q.group === 'day' && to.getTime() - from.getTime() > 92 * DAY) throw bad('Daily view covers at most 3 months. Use Weekly or Monthly', 'group');
  const start = (d: Date) =>
    q.group === 'month' ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
      : q.group === 'week' ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY)
        : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const next = (d: Date) => (q.group === 'month' ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) : new Date(d.getTime() + (q.group === 'week' ? 7 : 1) * DAY));
  const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }).format(d);
  const buckets: Array<{ from: Date; to: Date; label: string }> = [];
  for (let b = start(from); b < to; b = next(b)) {
    buckets.push({
      from: b,
      to: next(b),
      label: q.group === 'month' ? fmt(b, { month: 'short', year: 'numeric' }) : q.group === 'week' ? `Week of ${fmt(b, { day: 'numeric', month: 'short' })}` : fmt(b, { day: 'numeric', month: 'short' }),
    });
  }
  return { from, to, buckets };
}
