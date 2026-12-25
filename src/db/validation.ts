export function calendarDate(year: number, month: number, day: number): string | undefined {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return undefined;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day > days[month - 1]) return undefined;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function validateDate(value: string): void {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match || calendarDate(Number(match[1]), Number(match[2]), Number(match[3])) !== value) {
    throw new Error('Expected a valid date in YYYY-MM-DD format.');
  }
}

export function validateAmount(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Expected a positive safe integer amount in paise.');
  }
}
