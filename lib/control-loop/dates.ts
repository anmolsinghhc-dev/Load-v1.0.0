// Canonical IANA timezone LocalDate helpers for the control-loop extension.
// Strictly isolated from lib/stats.ts (whose isoWeekKey/isoWeekStart remain
// UTC-only by repo invariant).

const LOCAL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

let cachedTimeZones: Set<string> | null = null;

function getSupportedTimeZones(): Set<string> {
  if (!cachedTimeZones) {
    const supported =
      typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    cachedTimeZones = new Set(['UTC', ...supported]);
  }
  return cachedTimeZones;
}

export function isValidTimeZone(timezone: string): boolean {
  if (!timezone || timezone.length > 100) return false;
  if (timezone === 'UTC') return true;
  if (getSupportedTimeZones().has(timezone)) return true;
  try {
    // Fallback check for valid aliases accepted by Intl.DateTimeFormat.
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function assertValidTimeZone(timezone: string): string {
  if (!isValidTimeZone(timezone)) {
    throw new Error(`Invalid IANA timezone: ${timezone}`);
  }
  return timezone;
}

export function isValidLocalDateString(dateStr: string): boolean {
  const match = LOCAL_DATE_PATTERN.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function assertValidLocalDateString(dateStr: string): string {
  if (!isValidLocalDateString(dateStr)) {
    throw new Error(`Invalid local date string (expected YYYY-MM-DD): ${dateStr}`);
  }
  return dateStr;
}

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getDateFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = dateFormatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatterCache.set(timezone, formatter);
  }
  return formatter;
}

// Formats an instant into YYYY-MM-DD in the given IANA timezone.
// Uses formatToParts to avoid locale-dependent separator quirks.
export function toLocalDateString(instant: Date, timezone: string): string {
  const tz = assertValidTimeZone(timezone);
  const parts = getDateFormatter(tz).formatToParts(instant);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) {
    throw new Error(`Failed to format date in timezone ${tz}`);
  }
  return `${year}-${month}-${day}`;
}

// Converts a strict YYYY-MM-DD string to a UTC midnight Date for Prisma @db.Date columns.
export function localDateToUtcDate(dateStr: string): Date {
  assertValidLocalDateString(dateStr);
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day!));
}

// Formats a Prisma @db.Date value (UTC midnight) back to YYYY-MM-DD.
export function utcDateToLocalDateString(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// DST-safe integer calendar day difference (to - from).
export function localDateDiffDays(from: string, to: string): number {
  const fromMs = localDateToUtcDate(from).getTime();
  const toMs = localDateToUtcDate(to).getTime();
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

// DST-safe calendar day addition on YYYY-MM-DD.
export function addLocalDays(dateStr: string, days: number): string {
  if (!Number.isInteger(days)) {
    throw new Error(`days must be an integer, received ${days}`);
  }
  const d = localDateToUtcDate(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
  return utcDateToLocalDateString(d);
}

// Returns today's YYYY-MM-DD in the user's IANA timezone.
export function userLocalToday(timezone: string, now: Date = new Date()): string {
  return toLocalDateString(now, timezone);
}

// Enumerates inclusive local date strings from startDate through endDate.
export function enumerateLocalDates(startDate: string, endDate: string): string[] {
  const span = localDateDiffDays(startDate, endDate);
  if (span < 0) return [];
  const dates: string[] = [];
  for (let i = 0; i <= span; i++) {
    dates.push(addLocalDays(startDate, i));
  }
  return dates;
}

// Returns the UTC instant corresponding to 23:59:59.999 on `dateStr` in `timezone`.
// Uses two-pass local-wall-time offset probing so DST boundaries resolve accurately.
export function endOfLocalDayUtc(dateStr: string, timezone: string): Date {
  const tz = assertValidTimeZone(timezone);
  const [year, month, day] = assertValidLocalDateString(dateStr).split('-').map(Number);
  const wallAsUtcMs = Date.UTC(year!, month! - 1, day!, 23, 59, 59, 999);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const offsetAt = (utcMs: number): number => {
    const parts = formatter.formatToParts(new Date(utcMs));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const localAsUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
      999,
    );
    return localAsUtc - utcMs;
  };
  const firstGuess = wallAsUtcMs - offsetAt(wallAsUtcMs);
  return new Date(wallAsUtcMs - offsetAt(firstGuess));
}
