import { describe, expect, it } from 'vitest';
import { buildAuditLogsCsv, sanitizeCsvCell } from '../../src/utils/csvExport';
import {
  formatTimestampDate,
  formatTimestampDateTime,
  formatTimestampIso,
  toEpochMs,
  toEpochMsOrNull
} from '../../src/utils/timestamps';

describe('Timestamps Normalization & CSV Formula Injection Hardening', () => {
  it('normalizes Firestore Timestamps, serialized seconds, Date, numbers, and ISO strings cleanly', () => {
    const iso = '2026-12-08T12:34:56.789Z';
    const expectedMs = Date.parse(iso);

    expect(toEpochMs(iso)).toBe(expectedMs);
    expect(toEpochMs(new Date(expectedMs))).toBe(expectedMs);
    expect(toEpochMs(expectedMs)).toBe(expectedMs);
    expect(toEpochMs(String(expectedMs))).toBe(expectedMs);
    expect(toEpochMs({ toMillis: () => expectedMs })).toBe(expectedMs);
    expect(toEpochMs({ toDate: () => new Date(expectedMs) })).toBe(expectedMs);
    expect(toEpochMs({ seconds: Math.floor(expectedMs / 1000), nanoseconds: 789_000_000 })).toBe(
      expectedMs
    );
    expect(toEpochMs({ _seconds: Math.floor(expectedMs / 1000), _nanoseconds: 789_000_000 })).toBe(
      expectedMs
    );

    expect(toEpochMsOrNull(null)).toBeNull();
    expect(toEpochMsOrNull('not-a-date')).toBeNull();
    expect(toEpochMs(undefined)).toBe(0);

    expect(formatTimestampIso({ seconds: 1_765_197_296, nanoseconds: 0 })).toBe(
      '2025-12-08T12:34:56.000Z'
    );
    expect(formatTimestampDateTime(null, 'en')).toBe('—');
    expect(formatTimestampDate(undefined, 'ar', 'N/A')).toBe('N/A');
    expect(formatTimestampDateTime({ seconds: 1_765_197_296 }, 'en')).not.toBe('—');
    expect(formatTimestampDate({ seconds: 1_765_197_296 }, 'en')).not.toBe('—');
  });

  it('neutralizes BOM, vertical-tab, form-feed, and Unicode separator formula payloads and formats Firestore audit log createdAt', () => {
    expect(sanitizeCsvCell('\uFEFF=cmd|\'/C calc\'!A0')).toBe('"\'\uFEFF=cmd|\'/C calc\'!A0"');
    expect(sanitizeCsvCell('\x0B=SUM(A1:A2)')).toBe('"\'\x0B=SUM(A1:A2)"');
    expect(sanitizeCsvCell('\x0C+1+1')).toBe('"\'\x0C+1+1"');
    expect(sanitizeCsvCell('\u2028@IMPORT("evil")')).toBe('"\'\u2028@IMPORT(""evil"")"');
    expect(sanitizeCsvCell('\u2029-2+3')).toBe('"\'\u2029-2+3"');

    const csv = buildAuditLogsCsv([
      {
        id: 'aud_1',
        actorId: 'admin_1',
        actorName: 'Admin One',
        action: 'role_approved',
        targetCollection: 'users',
        targetId: 'user_2',
        hackathonId: '',
        details: 'Approved organizer',
        createdAt: { seconds: 1_765_197_296, nanoseconds: 0 }
      }
    ]);

    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"2025-12-08T12:34:56.000Z"');
  });
});
