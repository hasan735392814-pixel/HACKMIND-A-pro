/**
 * Unified timestamp parsing and formatting helpers supporting Firestore
 * Timestamp objects, `{ seconds, nanoseconds }` / `{ _seconds }`, Date
 * instances, numeric epochs, and ISO strings.
 */

export function toEpochMsOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const asNum = Number(trimmed);
      return Number.isFinite(asNum) ? asNum : null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (typeof value === 'object') {
    const obj = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: unknown;
      nanoseconds?: unknown;
      _seconds?: unknown;
      _nanoseconds?: unknown;
    };

    if (typeof obj.toMillis === 'function') {
      try {
        const ms = obj.toMillis();
        if (Number.isFinite(ms)) return ms;
      } catch {
        // Fall through
      }
    }

    if (typeof obj.toDate === 'function') {
      try {
        const dt = obj.toDate();
        if (dt instanceof Date && Number.isFinite(dt.getTime())) {
          return dt.getTime();
        }
      } catch {
        // Fall through
      }
    }

    const rawSeconds = obj.seconds !== undefined ? obj.seconds : obj._seconds;
    if (rawSeconds !== undefined) {
      const secNum = Number(rawSeconds);
      if (Number.isFinite(secNum)) {
        const rawNanos = obj.nanoseconds !== undefined ? obj.nanoseconds : obj._nanoseconds;
        const nanoNum = rawNanos !== undefined ? Number(rawNanos) : 0;
        const nanoMs = Number.isFinite(nanoNum) ? Math.floor(nanoNum / 1_000_000) : 0;
        return secNum * 1000 + nanoMs;
      }
    }
  }

  return null;
}

export function toEpochMs(value: unknown): number {
  return toEpochMsOrNull(value) ?? 0;
}

export function formatTimestampIso(value: unknown): string {
  const ms = toEpochMsOrNull(value);
  if (ms === null) return '';
  const dt = new Date(ms);
  return Number.isNaN(dt.getTime()) ? '' : dt.toISOString();
}

export function formatTimestampDateTime(
  value: unknown,
  locale: 'en' | 'ar' | string = 'en',
  fallback = '—'
): string {
  const ms = toEpochMsOrNull(value);
  if (ms === null) return fallback;
  const dt = new Date(ms);
  if (Number.isNaN(dt.getTime())) return fallback;
  return dt.toLocaleString(locale === 'ar' ? 'ar' : 'en-US');
}

export function formatTimestampDate(
  value: unknown,
  locale: 'en' | 'ar' | string = 'en',
  fallback = '—'
): string {
  const ms = toEpochMsOrNull(value);
  if (ms === null) return fallback;
  const dt = new Date(ms);
  if (Number.isNaN(dt.getTime())) return fallback;
  return dt.toLocaleDateString(locale === 'ar' ? 'ar' : 'en-US');
}
