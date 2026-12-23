import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDocs = vi.fn();
const mockWhere = vi.fn((...args: unknown[]) => ({ __where: args }));
const mockAuth = { currentUser: null as null | { uid: string } };

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  collection: vi.fn((_, path) => path),
  query: vi.fn((col, ...constraints) => ({ col, constraints })),
  where: (...args: unknown[]) => mockWhere(...args),
  limit: vi.fn((n: number) => ({ __limit: n })),
  orderBy: vi.fn((field: string, dir?: string) => ({ __orderBy: field, dir })),
  startAfter: vi.fn((cursor: unknown) => ({ __startAfter: cursor })),
  getDocs: (...args: unknown[]) => mockGetDocs(...args)
}));

vi.mock('../../src/services/firebase/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase/config')>();
  return {
    ...actual,
    db: {},
    get auth() {
      return mockAuth;
    }
  };
});

import { listUserProjects } from '../../src/services/firebase/firestoreService';

describe('listUserProjects defensive auth & userId guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.currentUser = null;
  });

  it('returns [] without calling Firestore when auth.currentUser is missing', async () => {
    const result = await listUserProjects('part_1');
    expect(result).toEqual([]);
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  it('returns [] without calling Firestore when userId is empty or whitespace', async () => {
    mockAuth.currentUser = { uid: 'part_1' };

    expect(await listUserProjects('')).toEqual([]);
    expect(await listUserProjects('   ')).toEqual([]);
    expect(await listUserProjects(undefined as unknown as string)).toEqual([]);
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  it('queries Firestore scoped by memberIds when auth.currentUser and userId are valid', async () => {
    mockAuth.currentUser = { uid: 'part_1' };
    mockGetDocs.mockResolvedValueOnce({
      docs: [{ data: () => ({ id: 'proj_1', hackathonId: 'hack_a', memberIds: ['part_1'] }) }]
    });

    const result = await listUserProjects('part_1');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('proj_1');
    expect(mockWhere).toHaveBeenCalledWith('memberIds', 'array-contains', 'part_1');
    expect(mockGetDocs).toHaveBeenCalledTimes(1);
  });
});
