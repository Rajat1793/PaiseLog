import { calendarDate, validateDate } from '../db/validation.ts';

export interface WaiverGoal {
  accountId: string;
  annualTargetPaise: number;
  yearStartMonth: number;
  yearStartDay: number;
}

export interface DateSpan {
  start: string;
  end: string;
}

export type WaiverStatus = 'met' | 'on_track' | 'behind';

export interface WaiverProgress extends DateSpan {
  accountId: string;
  targetPaise: number;
  spentPaise: number;
  remainingPaise: number;
  daysLeft: number;
  /** Spend needed per 30.4-day month for the rest of the fee year. */
  requiredPerMonthPaise: number;
  /** A twelfth of the annual target. */
  monthlyPacePaise: number;
  /** Straight-line target through today. */
  expectedToDatePaise: number;
  aheadByPaise: number;
  /** Year-end spend if the pace so far continues. */
  projectedPaise: number;
  monthSpentPaise: number;
  monthDeltaPaise: number;
  status: WaiverStatus;
}

// Keeps target × days within the safe integer range.
export const MAX_WAIVER_TARGET_PAISE = 1_000_000_000_000;
const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
}

function fromUtc(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromUtc(toUtc(date) + days * DAY_MS);
}

function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

/** First day of a month; months outside 1-12 roll into adjacent years. */
export function monthStart(year: number, month: number): string {
  const index = year * 12 + month - 1;
  const y = Math.floor(index / 12);
  return `${String(y).padStart(4, '0')}-${String(index - y * 12 + 1).padStart(2, '0')}-01`;
}

/** The fee-year anniversary in a year; 29 February falls back to the 28th in common years. */
function anniversary(year: number, month: number, day: number): string {
  for (let candidate = day; candidate > 0; candidate--) {
    const date = calendarDate(year, month, candidate);
    if (date) return date;
  }
  throw new Error('Invalid fee-year start.');
}

export function validateWaiverGoal(goal: WaiverGoal): void {
  const { yearStartMonth: month, yearStartDay: day, annualTargetPaise: target } = goal;
  if (!Number.isInteger(month) || !Number.isInteger(day) || !calendarDate(2000, month, day)) {
    throw new Error('Enter a valid fee-year start day and month.');
  }
  if (!Number.isSafeInteger(target) || target < 1 || target > MAX_WAIVER_TARGET_PAISE) {
    throw new Error('Enter an annual spend target between ₹0.01 and ₹10,00,00,00,000.');
  }
}

export function feeYear(today: string, month: number, day: number): DateSpan {
  validateDate(today);
  const year = Number(today.slice(0, 4));
  const thisYear = anniversary(year, month, day);
  const startYear = today >= thisYear ? year : year - 1;
  return {
    start: startYear === year ? thisYear : anniversary(startYear, month, day),
    end: addDays(anniversary(startYear + 1, month, day), -1),
  };
}

/** The calendar month containing `today`, clipped to the fee year. */
export function monthWithin(today: string, year: DateSpan): DateSpan {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const start = monthStart(y, m);
  const end = addDays(monthStart(y, m + 1), -1);
  return { start: start < year.start ? year.start : start, end: end > year.end ? year.end : end };
}

export function waiverProgress(goal: WaiverGoal, today: string, spentPaise: number, monthSpentPaise: number): WaiverProgress {
  const span = feeYear(today, goal.yearStartMonth, goal.yearStartDay);
  const target = goal.annualTargetPaise;
  const yearDays = daysBetween(span.start, span.end) + 1;
  const daysLeft = daysBetween(today, span.end);
  const elapsedDays = yearDays - daysLeft;
  const remainingPaise = Math.max(0, target - spentPaise);
  const expectedToDatePaise = Math.round((target * elapsedDays) / yearDays);
  const monthlyPacePaise = Math.ceil(target / 12);
  const met = remainingPaise === 0;
  return {
    accountId: goal.accountId,
    ...span,
    targetPaise: target,
    spentPaise,
    remainingPaise,
    daysLeft,
    requiredPerMonthPaise: met ? 0
      : daysLeft === 0 ? remainingPaise
      : Math.ceil((remainingPaise * yearDays) / (12 * daysLeft)),
    monthlyPacePaise,
    expectedToDatePaise,
    aheadByPaise: spentPaise - expectedToDatePaise,
    projectedPaise: Math.round((spentPaise / elapsedDays) * yearDays),
    monthSpentPaise,
    monthDeltaPaise: monthSpentPaise - monthlyPacePaise,
    status: met ? 'met' : spentPaise >= expectedToDatePaise ? 'on_track' : 'behind',
  };
}
