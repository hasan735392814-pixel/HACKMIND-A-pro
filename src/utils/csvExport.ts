import type { AuditLogEntry } from '../types/domain';
import { formatTimestampIso } from './timestamps';

const FORMULA_LEADING_PATTERN = /^\s*[=+\-@]|^\s/;

/**
 * Neutralizes CSV / Spreadsheet formula & DDE injection (CWE-1236) and wraps
 * the escaped value strictly as an RFC-4180 double-quoted literal string.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const normalized = FORMULA_LEADING_PATTERN.test(raw) ? `'${raw}` : raw;
  const escaped = normalized.replace(/"/g, '""');
  return `"${escaped}"`;
}

function formatCreatedAtCell(createdAt: unknown): string {
  const iso = formatTimestampIso(createdAt);
  if (iso) return iso;
  return typeof createdAt === 'string' ? createdAt : '';
}

export function buildAuditLogsCsv(logs: AuditLogEntry[]): string {
  const headers = [
    'ID',
    'Actor ID',
    'Actor Name',
    'Action',
    'Target Collection',
    'Target ID',
    'Hackathon ID',
    'Created At',
    'Details'
  ];

  const rows = logs.map((l) => [
    sanitizeCsvCell(l.id),
    sanitizeCsvCell(l.actorId),
    sanitizeCsvCell(l.actorName || ''),
    sanitizeCsvCell(l.action),
    sanitizeCsvCell(l.targetCollection),
    sanitizeCsvCell(l.targetId),
    sanitizeCsvCell(l.hackathonId || ''),
    sanitizeCsvCell(formatCreatedAtCell(l.createdAt)),
    sanitizeCsvCell(l.details || '')
  ]);

  return [headers.map((h) => sanitizeCsvCell(h)).join(','), ...rows.map((r) => r.join(','))].join('\n');
}
