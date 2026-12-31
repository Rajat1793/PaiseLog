import { addDays, monthStart } from '../services/waiverService.ts';

export interface Period {
  id: string;
  label: string;
  from?: string;
  through?: string;
}

export function insightPeriods(today: string): Period[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const monthEnd = addDays(monthStart(year, month + 1), -1);
  return [
    { id: 'month', label: 'This month', from: monthStart(year, month), through: monthEnd },
    { id: 'last-month', label: 'Last month', from: monthStart(year, month - 1), through: addDays(monthStart(year, month), -1) },
    { id: 'quarter', label: 'Last 3 months', from: monthStart(year, month - 2), through: monthEnd },
    { id: 'year', label: 'This year', from: monthStart(year, 1), through: addDays(monthStart(year + 1, 1), -1) },
    { id: 'twelve', label: 'Last 12 months', from: monthStart(year, month - 11), through: monthEnd },
    { id: 'all', label: 'All time' },
  ];
}

/** Adds zero-spend months inside a bounded period so gaps and spikes are visible. */
export function fillMonths(
  months: { month: string; totalPaise: number }[],
  from?: string,
  through?: string,
): { month: string; totalPaise: number }[] {
  if (!from || !through) return months;
  const totals = new Map(months.map(({ month, totalPaise }) => [month, totalPaise]));
  const filled = [];
  for (let cursor = from.slice(0, 7); cursor <= through.slice(0, 7);) {
    filled.push({ month: cursor, totalPaise: totals.get(cursor) ?? 0 });
    cursor = monthStart(Number(cursor.slice(0, 4)), Number(cursor.slice(5, 7)) + 1).slice(0, 7);
  }
  return filled;
}
