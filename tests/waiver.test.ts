import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feeYear, monthWithin, waiverProgress } from '../src/services/waiverService.ts';

const goal = { accountId: 'credit-1', annualTargetPaise: 20_000_000, yearStartMonth: 4, yearStartDay: 1 };

test('finds the fee year around a date, including leap-day anniversaries', () => {
  assert.deepEqual(feeYear('2026-03-31', 4, 1), { start: '2025-04-01', end: '2026-03-31' });
  assert.deepEqual(feeYear('2026-04-01', 4, 1), { start: '2026-04-01', end: '2027-03-31' });
  assert.deepEqual(feeYear('2027-03-01', 2, 29), { start: '2027-02-28', end: '2028-02-28' });
  assert.deepEqual(feeYear('2028-02-29', 2, 29), { start: '2028-02-29', end: '2029-02-27' });
  assert.deepEqual(monthWithin('2026-04-15', { start: '2026-04-10', end: '2027-04-09' }),
    { start: '2026-04-10', end: '2026-04-30' });
  assert.deepEqual(monthWithin('2026-12-15', feeYear('2026-12-15', 1, 1)), { start: '2026-12-01', end: '2026-12-31' });
});

test('computes remaining spend, required monthly pace, and on-track status', () => {
  const start = waiverProgress(goal, '2026-04-01', 0, 0);
  assert.deepEqual([start.daysLeft, start.requiredPerMonthPaise, start.monthlyPacePaise], [364, Math.ceil(20_000_000 * 365 / (12 * 364)), 1_666_667]);
  const behind = waiverProgress(goal, '2026-09-30', 6_000_000, 500_000);
  assert.equal(behind.status, 'behind');
  assert.equal(behind.remainingPaise, 14_000_000);
  assert.equal(behind.monthDeltaPaise, 500_000 - 1_666_667);
  assert.equal(behind.requiredPerMonthPaise, Math.ceil(14_000_000 * 365 / (12 * 182)));
  assert.equal(waiverProgress(goal, '2026-09-30', 10_100_000, 0).status, 'on_track');
  const lastDay = waiverProgress(goal, '2027-03-31', 19_000_000, 0);
  assert.deepEqual([lastDay.daysLeft, lastDay.requiredPerMonthPaise, lastDay.projectedPaise], [0, 1_000_000, 19_000_000]);
  const met = waiverProgress(goal, '2026-06-01', 25_000_000, 0);
  assert.deepEqual([met.status, met.remainingPaise, met.requiredPerMonthPaise], ['met', 0, 0]);
});
