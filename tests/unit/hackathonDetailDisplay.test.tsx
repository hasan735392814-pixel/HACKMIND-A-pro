// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import type { Hackathon, UserProfile } from '../../src/types/domain';
import {
  parseCompetitionTracks,
  parseDescriptionContent,
  parseMetadataList,
  parseProposedText,
  parseTechnologies
} from '../../src/utils/hackathonDisplay';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'participant_1',
    displayName: 'Lina Builder',
    email: 'lina@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'participant_1',
    displayName: 'Lina Builder',
    accountRole: 'participant' as const,
    requestedRole: 'participant' as const,
    approvedRole: 'participant' as const,
    experienceLevel: 'intermediate' as const,
    availability: 'full_time' as const,
    teamPreference: 'looking_for_team' as const,
    preferredLanguages: ['English'],
    skills: ['TypeScript', 'React'],
    interests: ['Smart Cities'],
    preferredRoles: ['Full-Stack Developer'],
    title: 'Builder',
    bio: ''
  } as UserProfile,
  privateInfo: { aiCloudConsent: false },
  isAdmin: false,
  emailVerified: true,
  resendVerification: vi.fn(),
  reloadUserAndProfile: vi.fn(),
  updateCloudConsent: vi.fn(),
  logout: vi.fn()
}));

const mockFirestore = vi.hoisted(() => ({
  getHackathonById: vi.fn(),
  getHackathonResults: vi.fn(),
  listUserRegistrations: vi.fn(),
  registerForHackathon: vi.fn(),
  approveOwnPendingRegistration: vi.fn(),
  withdrawParticipantRegistration: vi.fn(),
  reapplyForHackathon: vi.fn(),
  createNotification: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

import { HackathonDetailPage } from '../../src/pages/HackathonDetailPage';

const FUTURE_CITIES_HACKATHON: Hackathon = {
  id: 'future_cities_2027',
  organizerId: 'org_future_cities',
  organizerName: 'Future Cities Lab',
  title: 'Future Cities Innovation Hackathon 2027',
  tagline: 'Proposed: Design resilient, low-carbon urban systems with AI and IoT',
  description:
    'Join urban engineers, architects, and AI developers to solve real-world city challenges.\nFocus on measurable impact, open standards, and deployable prototypes.\n\n[Proposed Schedule & Guidelines — Review before publishing]\nKickoff briefing at 18:00 UTC.\nFinal demo portal: https://futurecities.example.org/demo',
  coverImageUrl: '',
  startDate: '2027-03-10',
  endDate: '2027-03-12',
  registrationDeadline: '2027-03-01',
  submissionDeadline: '2027-03-12',
  mode: 'online',
  location: 'Global Remote (Proposed)',
  status: 'published',
  registrationApprovalMode: 'auto',
  maxTeamSize: 4,
  tracks: [
    'Smart Mobility: Build AI routing',
    'traffic signal optimization',
    'and EV charging platforms.',
    'Urban Energy: Optimize microgrids, battery storage, and solar forecasting.\nInclude a live telemetry view.',
    'Civic Resilience — Climate risk dashboards using satellite imagery and citizen reports.'
  ],
  technologies: [
    'Artificial IntelligenceMachine LearningIoTReactTypeScriptFirebase',
    'react',
    'PostgreSQL, TensorFlow; Node.js | Python'
  ],
  prizes: ['1st Place: $25,000 USD', 'Community Choice Award (Proposed)', 'Best IoT Prototype — TBD'],
  sponsors: ['UrbanTech Alliance', 'GreenGrid Partners (Proposed)'],
  eligibility: 'Open to builders, researchers, and students worldwide.',
  rules: 'Proposed: All code must be original or properly licensed open source.',
  rubric: [
    {
      id: 'impact',
      name: 'Urban Impact',
      description: 'Measurable sustainability and livability benefits.',
      weight: 40
    },
    {
      id: 'tech',
      name: 'Technical Execution',
      description: 'Reliability, architecture, and live prototype quality.',
      weight: 60
    }
  ],
  resultsPublished: false,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z'
};

function renderDetailPage(hackathonId = FUTURE_CITIES_HACKATHON.id) {
  return render(
    <MemoryRouter initialEntries={[`/app/hackathons/${hackathonId}`]}>
      <LanguageProvider>
        <Routes>
          <Route path="/app/hackathons/:hackathonId" element={<HackathonDetailPage />} />
        </Routes>
      </LanguageProvider>
    </MemoryRouter>
  );
}

describe('hackathonDisplay utilities', () => {
  it('parses multiple competition tracks and reconstructs comma-fragmented descriptions', () => {
    const parsed = parseCompetitionTracks([
      'Smart Mobility: Build AI routing',
      'traffic signal optimization',
      'and EV charging platforms.',
      'Urban Energy: Optimize microgrids, battery storage, and solar forecasting.'
    ]);

    expect(parsed).toHaveLength(2);
    expect(parsed[0].title).toBe('Smart Mobility');
    expect(parsed[0].description).toBe(
      'Build AI routing, traffic signal optimization, and EV charging platforms.'
    );
    expect(parsed[1].title).toBe('Urban Energy');
    expect(parsed[1].description).toBe(
      'Optimize microgrids, battery storage, and solar forecasting.'
    );
  });

  it('handles line breaks, punctuation, bullets, numbered lists, em-dashes, and colons in times/URLs', () => {
    const multiLine = parseCompetitionTracks([
      '1. Green Transit\nDesign multimodal commuter tools.\nInclude accessibility metrics.',
      '• Water Systems — Detect leaks before 18:00 using sensor streams.',
      '2) Open Data Portal: Publish feeds at https://citydata.example.org/api'
    ]);

    expect(multiLine).toHaveLength(3);
    expect(multiLine[0]).toMatchObject({
      title: 'Green Transit',
      description: 'Design multimodal commuter tools.\nInclude accessibility metrics.'
    });
    expect(multiLine[1]).toMatchObject({
      title: 'Water Systems',
      description: 'Detect leaks before 18:00 using sensor streams.'
    });
    expect(multiLine[2]).toMatchObject({
      title: 'Open Data Portal',
      description: 'Publish feeds at https://citydata.example.org/api'
    });

    const plainWithTimeAndUrl = parseCompetitionTracks([
      'Kickoff at 18:00',
      'https://futurecities.example.org'
    ]);
    expect(plainWithTimeAndUrl).toHaveLength(2);
    expect(plainWithTimeAndUrl[0].title).toBe('Kickoff at 18:00');
    expect(plainWithTimeAndUrl[0].description).toBe('');
    expect(plainWithTimeAndUrl[1].title).toBe('https://futurecities.example.org');
    expect(plainWithTimeAndUrl[1].description).toBe('');
  });

  it('splits concatenated known technology strings while keeping compound names intact and deduplicating', () => {
    const parsed = parseTechnologies([
      'Artificial IntelligenceMachine LearningIoTReactTypeScriptFirebase',
      'TypeScript',
      'JavaScript',
      'PostgreSQL',
      'TensorFlow',
      'firebase'
    ]);

    expect(parsed).toEqual([
      'Artificial Intelligence',
      'Machine Learning',
      'IoT',
      'React',
      'TypeScript',
      'Firebase',
      'JavaScript',
      'PostgreSQL',
      'TensorFlow'
    ]);
  });

  it('supports legacy comma-separated, Arabic comma, semicolon, pipe, and newline technology values', () => {
    const parsed = parseTechnologies(
      'React, TypeScript، Next.js; GraphQL | MongoDB\nDocker • FastAPI, react'
    );

    expect(parsed).toEqual([
      'React',
      'TypeScript',
      'Next.js',
      'GraphQL',
      'MongoDB',
      'Docker',
      'FastAPI'
    ]);
  });

  it('distinguishes Proposed and TBD metadata from confirmed values in English and Arabic', () => {
    expect(parseProposedText('Global Remote (Proposed)')).toEqual({
      text: 'Global Remote',
      isProposed: true,
      isTbd: false,
      raw: 'Global Remote (Proposed)'
    });
    expect(parseProposedText('Proposed: Smart Cities Track')).toEqual({
      text: 'Smart Cities Track',
      isProposed: true,
      isTbd: false,
      raw: 'Proposed: Smart Cities Track'
    });
    expect(parseProposedText('الرياض (مقترح)')).toEqual({
      text: 'الرياض',
      isProposed: true,
      isTbd: false,
      raw: 'الرياض (مقترح)'
    });
    expect(parseProposedText('مقترح: مسار المدن المستدامة')).toEqual({
      text: 'مسار المدن المستدامة',
      isProposed: true,
      isTbd: false,
      raw: 'مقترح: مسار المدن المستدامة'
    });
    expect(parseProposedText('Riyadh, Saudi Arabia')).toEqual({
      text: 'Riyadh, Saudi Arabia',
      isProposed: false,
      isTbd: false,
      raw: 'Riyadh, Saudi Arabia'
    });

    const desc = parseDescriptionContent(
      'Confirmed overview line.\n\n[Proposed Schedule & Guidelines — Review before publishing]\nCheck-in at 09:00.'
    );
    expect(desc.isProposed).toBe(true);
    expect(desc.mainText).toBe('Confirmed overview line.');
    expect(desc.proposedNotice).toEqual({
      heading: 'Proposed Schedule & Guidelines — Review before publishing',
      body: 'Check-in at 09:00.'
    });

    const items = parseMetadataList(['Grand Prize: $10,000', 'Mentor Credits (TBD)', 'grand prize: $10,000']);
    expect(items).toHaveLength(2);
    expect(items[0].isProposed).toBe(false);
    expect(items[1].isTbd).toBe(true);
  });
});

describe('HackathonDetailPage UI refinement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockFirestore.getHackathonById.mockResolvedValue(FUTURE_CITIES_HACKATHON);
    mockFirestore.listUserRegistrations.mockResolvedValue([]);
    mockFirestore.getHackathonResults.mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('renders published Future Cities Innovation Hackathon 2027 with separate track cards, tech badges, and Proposed indicators', async () => {
    const { container } = renderDetailPage();

    await waitFor(() => {
      expect(screen.getByText('Future Cities Innovation Hackathon 2027')).toBeTruthy();
    });

    // Root uses LTR in English mode
    expect(container.querySelector('[dir="ltr"]')).toBeTruthy();

    // Unconfirmed metadata notice appears on published page
    expect(
      screen.getByText(/Details marked "Proposed" are preliminary organizer suggestions/i)
    ).toBeTruthy();

    // Location displays clean label + Proposed badge without silently stripping status
    const locationMeta = screen.getByTestId('hackathon-location-meta');
    expect(within(locationMeta).getByText('Global Remote')).toBeTruthy();
    expect(within(locationMeta).getByText('Proposed')).toBeTruthy();

    // Proposed schedule block separated inside About card
    const proposedNotice = screen.getByTestId('description-proposed-notice');
    expect(
      within(proposedNotice).getByText('Proposed Schedule & Guidelines — Review before publishing')
    ).toBeTruthy();
    expect(
      within(proposedNotice).getByText(/https:\/\/futurecities\.example\.org\/demo/)
    ).toBeTruthy();

    // Competition Tracks rendered as separate cards with complete descriptions and line breaks
    const tracksSection = screen.getByTestId('competition-tracks-section');
    const trackCards = within(tracksSection).getAllByTestId('competition-track-card');
    expect(trackCards).toHaveLength(3);
    expect(within(trackCards[0]).getByText('Smart Mobility')).toBeTruthy();
    expect(
      within(trackCards[0]).getByText(
        'Build AI routing, traffic signal optimization, and EV charging platforms.'
      )
    ).toBeTruthy();
    expect(within(trackCards[1]).getByText('Urban Energy')).toBeTruthy();
    expect(within(trackCards[1]).getByText(/Include a live telemetry view\./)).toBeTruthy();
    expect(within(trackCards[2]).getByText('Civic Resilience')).toBeTruthy();
    expect(
      within(trackCards[2]).getByText(/Climate risk dashboards using satellite imagery/)
    ).toBeTruthy();

    // Technologies rendered as distinct, deduplicated badges
    const techSection = screen.getByTestId('technologies-section');
    const techTags = within(techSection)
      .getAllByTestId('technology-tag')
      .map((el) => el.textContent?.trim());
    expect(techTags).toEqual([
      'Artificial Intelligence',
      'Machine Learning',
      'IoT',
      'React',
      'TypeScript',
      'Firebase',
      'PostgreSQL',
      'TensorFlow',
      'Node.js',
      'Python'
    ]);

    // Registration modal dropdown uses clean track titles
    fireEvent.click(screen.getByRole('button', { name: 'Register for Hackathon' }));
    const select = await screen.findByRole('combobox');
    const optionLabels = within(select)
      .getAllByRole('option')
      .map((opt) => opt.textContent?.trim());
    expect(optionLabels).toEqual(['Smart Mobility', 'Urban Energy', 'Civic Resilience']);
  });

  it('does not show Proposed badges or warning banner when all hackathon metadata is confirmed', async () => {
    mockFirestore.getHackathonById.mockResolvedValue({
      ...FUTURE_CITIES_HACKATHON,
      tagline: 'Confirmed urban innovation summit for engineers',
      description: 'All schedule details and tracks are finalized by the organizing committee.',
      location: 'Riyadh, Saudi Arabia',
      tracks: ['Mobility: Build smart public transit solutions.'],
      technologies: ['React', 'TypeScript'],
      prizes: ['1st Place: $25,000 USD'],
      sponsors: ['UrbanTech Alliance'],
      rules: 'All submissions must be open source.'
    });

    renderDetailPage();

    await waitFor(() => {
      expect(screen.getByText('Future Cities Innovation Hackathon 2027')).toBeTruthy();
    });

    const locationMeta = screen.getByTestId('hackathon-location-meta');
    expect(within(locationMeta).getByText('Riyadh, Saudi Arabia')).toBeTruthy();
    expect(screen.queryByText('Proposed')).toBeNull();
    expect(
      screen.queryByText(/Details marked "Proposed" are preliminary organizer suggestions/i)
    ).toBeNull();
    expect(screen.queryByTestId('description-proposed-notice')).toBeNull();
  });

  it('renders Arabic RTL layout with translated headings and Proposed badges', async () => {
    localStorage.setItem('hackmind_locale', 'ar');
    mockFirestore.getHackathonById.mockResolvedValue({
      ...FUTURE_CITIES_HACKATHON,
      title: 'هاكاثون مدن المستقبل 2027',
      location: 'عن بُعد عالمياً (مقترح)',
      tagline: 'مقترح: تصميم أنظمة حضرية ذكية ومستدامة',
      tracks: [
        'التنقل الذكي: بناء حلول توجيه مروري بالذكاء الاصطناعي وتقليل الازدحام.'
      ],
      technologies: ['React، TypeScript، Firebase']
    });

    const { container } = renderDetailPage();

    await waitFor(() => {
      expect(screen.getByText('هاكاثون مدن المستقبل 2027')).toBeTruthy();
    });

    expect(container.querySelector('[dir="rtl"]')).toBeTruthy();
    expect(screen.getByText('مسارات المنافسة')).toBeTruthy();
    expect(screen.getByText('التقنيات المقترحة')).toBeTruthy();

    const locationMeta = screen.getByTestId('hackathon-location-meta');
    expect(within(locationMeta).getByText('عن بُعد عالمياً')).toBeTruthy();
    expect(within(locationMeta).getByText('مقترح')).toBeTruthy();

    const techTags = within(screen.getByTestId('technologies-section'))
      .getAllByTestId('technology-tag')
      .map((el) => el.textContent?.trim());
    expect(techTags).toEqual(['React', 'TypeScript', 'Firebase']);
  });
});
