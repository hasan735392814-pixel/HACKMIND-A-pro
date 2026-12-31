// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mockFirestoreSdk = vi.hoisted(() => ({
  collection: vi.fn((_db: unknown, name: string) => ({ type: 'collection', name })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ type: 'where', field, op, value })),
  orderBy: vi.fn((field: string, direction = 'asc') => ({ type: 'orderBy', field, direction })),
  limit: vi.fn((count: number) => ({ type: 'limit', count })),
  query: vi.fn((col: unknown, ...constraints: unknown[]) => ({ col, constraints })),
  onSnapshot: vi.fn(() => vi.fn())
}));

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
  return {
    ...actual,
    collection: mockFirestoreSdk.collection,
    where: mockFirestoreSdk.where,
    orderBy: mockFirestoreSdk.orderBy,
    limit: mockFirestoreSdk.limit,
    query: mockFirestoreSdk.query,
    onSnapshot: mockFirestoreSdk.onSnapshot
  };
});

vi.mock('../../src/services/firebase/config', () => ({
  auth: { currentUser: null },
  db: { __mock: true },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write'
  },
  handleFirestoreError: (err: unknown) => {
    throw err;
  }
}));

import { subscribeUserNotifications } from '../../src/services/firebase/firestoreService';

describe('Production Readiness Repairs — Services & Server Hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('subscribeUserNotifications orders alerts by createdAt desc using the existing composite index', () => {
    const onData = vi.fn();
    subscribeUserNotifications('user_42', onData, undefined, 25);

    expect(mockFirestoreSdk.collection).toHaveBeenCalledWith(expect.anything(), 'notifications');
    expect(mockFirestoreSdk.where).toHaveBeenCalledWith('userId', '==', 'user_42');
    expect(mockFirestoreSdk.orderBy).toHaveBeenCalledWith('createdAt', 'desc');
    expect(mockFirestoreSdk.limit).toHaveBeenCalledWith(25);
    expect(mockFirestoreSdk.onSnapshot).toHaveBeenCalledTimes(1);

    const passedQuery = mockFirestoreSdk.query.mock.results[0]?.value as {
      constraints: Array<{ type: string; field?: string; direction?: string; count?: number }>;
    };
    expect(passedQuery.constraints.map((c) => c.type)).toEqual(['where', 'orderBy', 'limit']);
    expect(passedQuery.constraints[1]).toEqual({
      type: 'orderBy',
      field: 'createdAt',
      direction: 'desc'
    });
  });

  it('server.ts configures no-cache on SPA fallback HTML and registers SIGTERM/SIGINT graceful shutdown', () => {
    const serverSource = readFileSync(resolve(process.cwd(), 'server.ts'), 'utf8');
    expect(serverSource).toMatch(/res\.setHeader\('Cache-Control',\s*'no-cache'\);\s*res\.sendFile\(path\.join\(distDir,\s*'index\.html'\)\);/);
    expect(serverSource).toContain("process.once('SIGTERM'");
    expect(serverSource).toContain("process.once('SIGINT'");
    expect(serverSource).toContain('httpServer.close(');
  });
});
