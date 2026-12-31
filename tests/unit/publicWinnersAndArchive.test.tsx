// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { filterPublishedHackathons } from '../../src/utils/discoveryUtils';
import type { Hackathon, HackathonResults } from '../../src/types/domain';

const mockAuthState = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string; displayName: string },
  profile: null,
  isAdmin: false,
  emailVerified: false
}));

const mockFirestore = vi.hoisted(() => ({
  getHackathonById: vi.fn(),
  getHackathonResults: vi.fn(),
  listPublishedHackathons: vi.fn(),
  listUserRegistrations: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

import { PublicWinnersPage } from '../../src/pages/PublicWinnersPage';
import { DiscoveryPage } from '../../src/pages/DiscoveryPage';

const baseHackathon: Hackathon = {
  id: 'hack_winners_1',
  organizerId: 'org_1',
  organizerName: 'HackMind Labs',
  title: 'Future Cities AI Hackathon 2027',
  tagline: 'Build smart urban systems.',
  description: 'Full innovation challenge.',
  coverImageUrl: '',
  startDate: '2027-01-10',
  endDate: '2027-01-20',
  registrationDeadline: '2027-01-05',
  submissionDeadline: '2027-01-19',
  mode: 'online',
  location: 'Global Online',
  tracks: ['Smart Mobility', 'Climate Tech'],
  technologies: ['React', 'TypeScript', 'Firebase'],
  eligibility: 'Open globally',
  rules: 'Original code only',
  prizes: ['1st Place: $10,000 + Recognition Certificate', '2nd Place: $5,000'],
  sponsors: ['CityTech'],
  rubric: [],
  rubricVersion: 2,
  maxTeamSize: 4,
  status: 'completed',
  resultsPublished: true
};

const publishedResultsDoc: HackathonResults = {
  hackathonId: 'hack_winners_1',
  organizerId: 'org_1',
  published: true,
  rubricVersion: 2,
  computationMethod: 'fair_judging_v2_z_panel',
  integrityHash: 'a1b2c3d4e5f678901234567890abcdef1234567890abcdef1234567890abcdef',
  publishedAt: '2027-01-25T15:30:00Z',
  rankings: [
    {
      submissionId: 'sub_1',
      teamId: 'team_1',
      teamName: 'Metro Pulse',
      projectTitle: 'Adaptive Traffic Twin',
      track: 'Smart Mobility',
      averageScore: 91.5,
      normalizedScore: 92.4,
      judgeCount: 3,
      disagreementSpread: 2.1,
      anomalyFlag: false,
      rank: 1,
      explanation: 'Top overall score'
    },
    {
      submissionId: 'sub_2',
      teamId: 'team_2',
      teamName: 'Solar Grid',
      projectTitle: 'Microgrid Load Balancer',
      track: 'Climate Tech',
      averageScore: 88.0,
      normalizedScore: 88.9,
      judgeCount: 3,
      disagreementSpread: 3.0,
      anomalyFlag: false,
      rank: 2,
      explanation: 'Top climate tech score'
    }
  ]
};

describe('Public Winners Page & Discovery Archive Filtering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockAuthState.user = null;
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it('refuses to fetch or display results on PublicWinnersPage when resultsPublished is false', async () => {
    mockFirestore.getHackathonById.mockResolvedValue({
      ...baseHackathon,
      status: 'judging',
      resultsPublished: false
    });

    render(
      <MemoryRouter initialEntries={['/hackathons/hack_winners_1/winners']}>
        <LanguageProvider>
          <Routes>
            <Route path="/hackathons/:hackathonId/winners" element={<PublicWinnersPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Official Results Have Not Been Published Yet')).toBeTruthy();
    });
    expect(mockFirestore.getHackathonResults).not.toHaveBeenCalled();
    expect(screen.queryByText('Adaptive Traffic Twin')).toBeNull();
  });

  it('refuses to render draft rankings if results document published flag is false', async () => {
    mockFirestore.getHackathonById.mockResolvedValue(baseHackathon);
    mockFirestore.getHackathonResults.mockResolvedValue({
      ...publishedResultsDoc,
      published: false
    });

    render(
      <MemoryRouter initialEntries={['/hackathons/hack_winners_1/winners']}>
        <LanguageProvider>
          <Routes>
            <Route path="/hackathons/:hackathonId/winners" element={<PublicWinnersPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Official Results Have Not Been Published Yet')).toBeTruthy();
    });
    expect(screen.queryByText('Adaptive Traffic Twin')).toBeNull();
  });

  it('renders official public winners, integrity hash, prizes, and supports track filtering for anonymous visitors', async () => {
    mockFirestore.getHackathonById.mockResolvedValue(baseHackathon);
    mockFirestore.getHackathonResults.mockResolvedValue(publishedResultsDoc);

    render(
      <MemoryRouter initialEntries={['/hackathons/hack_winners_1/winners']}>
        <LanguageProvider>
          <Routes>
            <Route path="/hackathons/:hackathonId/winners" element={<PublicWinnersPage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Future Cities AI Hackathon 2027')).toBeTruthy();
    });
    expect(screen.getAllByText('Adaptive Traffic Twin').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Microgrid Load Balancer').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(publishedResultsDoc.integrityHash!)).toBeTruthy();
    expect(screen.getAllByText(/1st Place: \$10,000/).length).toBeGreaterThanOrEqual(1);

    const trackSelect = screen.getByLabelText('Filter by track') as HTMLSelectElement;
    fireEvent.change(trackSelect, { target: { value: 'Climate Tech' } });

    await waitFor(() => {
      expect(screen.getByText('Track Rankings: Climate Tech')).toBeTruthy();
    });
    expect(screen.queryByText('Adaptive Traffic Twin')).toBeNull();
    expect(screen.getAllByText('Microgrid Load Balancer').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Track #1')).toBeTruthy();
    expect(screen.getByText('#1 / #2')).toBeTruthy();
  });

  it('filterPublishedHackathons accurately filters Open, Judging, Completed Archive, and Published Winners', () => {
    const openHack: Hackathon = { ...baseHackathon, id: 'h_open', status: 'published', resultsPublished: false };
    const judgeHack: Hackathon = { ...baseHackathon, id: 'h_judge', status: 'judging', resultsPublished: false };
    const doneHack: Hackathon = { ...baseHackathon, id: 'h_done', status: 'completed', resultsPublished: true };
    const list = [openHack, judgeHack, doneHack];

    const base = { searchQuery: '', modeFilter: 'all' as const, techFilter: 'all' };
    expect(filterPublishedHackathons(list, { ...base, statusFilter: 'all' }).map((h) => h.id)).toEqual([
      'h_open',
      'h_judge',
      'h_done'
    ]);
    expect(filterPublishedHackathons(list, { ...base, statusFilter: 'published' }).map((h) => h.id)).toEqual([
      'h_open'
    ]);
    expect(filterPublishedHackathons(list, { ...base, statusFilter: 'judging' }).map((h) => h.id)).toEqual([
      'h_judge'
    ]);
    expect(filterPublishedHackathons(list, { ...base, statusFilter: 'completed' }).map((h) => h.id)).toEqual([
      'h_done'
    ]);
    expect(filterPublishedHackathons(list, { ...base, statusFilter: 'with_results' }).map((h) => h.id)).toEqual([
      'h_done'
    ]);
  });

  it('DiscoveryPage filters Completed Archive / Published Winners and links directly to public winners page', async () => {
    const openHack: Hackathon = {
      ...baseHackathon,
      id: 'h_open',
      title: 'Live Open Hack',
      status: 'published',
      resultsPublished: false
    };
    const archivedHack: Hackathon = {
      ...baseHackathon,
      id: 'h_archive',
      title: 'Archived Winners Hack',
      status: 'completed',
      resultsPublished: true
    };
    mockFirestore.listPublishedHackathons.mockResolvedValue([openHack, archivedHack]);

    render(
      <MemoryRouter>
        <LanguageProvider>
          <DiscoveryPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Live Open Hack')).toBeTruthy();
      expect(screen.getByText('Archived Winners Hack')).toBeTruthy();
    });

    const winnersLink = screen.getByRole('link', { name: 'Winners' });
    expect(winnersLink.getAttribute('href')).toBe('/hackathons/h_archive/winners');

    fireEvent.click(screen.getByRole('button', { name: 'Published Winners' }));
    await waitFor(() => {
      expect(screen.queryByText('Live Open Hack')).toBeNull();
      expect(screen.getByText('Archived Winners Hack')).toBeTruthy();
    });
  });
});
