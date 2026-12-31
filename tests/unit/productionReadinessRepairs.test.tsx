// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InferenceMode } from 'firebase/ai';
import { useState } from 'react';
import { LanguageProvider, useLanguage } from '../../src/contexts/LanguageContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import type { Project, UserProfile } from '../../src/types/domain';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'participant_1',
    displayName: 'Participant Tester',
    email: 'participant@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'participant_1',
    displayName: 'Participant Tester',
    approvedRole: 'participant' as const
  } as UserProfile,
  privateInfo: { aiCloudConsent: true },
  isAdmin: false,
  emailVerified: true,
  updateCloudConsent: vi.fn()
}));

const mockFirestore = vi.hoisted(() => ({
  listPublishedHackathons: vi.fn(),
  listUserProjects: vi.fn(),
  saveProject: vi.fn()
}));

const mockInference = vi.hoisted(() => ({
  executeHybridInference: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

vi.mock('../../src/services/hybridAI/inferenceManager', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/hybridAI/inferenceManager')>(
    '../../src/services/hybridAI/inferenceManager'
  );
  return {
    ...actual,
    executeHybridInference: mockInference.executeHybridInference
  };
});

import { ErrorBoundary } from '../../src/components/common/ErrorBoundary';
import { InferenceModeSelector } from '../../src/components/common/InferenceModeSelector';
import { LandingPage } from '../../src/pages/LandingPage';
import { AIMentorPage } from '../../src/pages/AIMentorPage';

const sampleProject: Project = {
  id: 'proj_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  teamId: 'team_1',
  ownerId: 'participant_1',
  memberIds: ['participant_1'],
  title: 'Solar Grid App',
  problemStatement: '',
  proposedSolution: '',
  targetUsers: '',
  technologies: ['Vite'],
  roadmap: [],
  tasks: [],
  notes: '',
  aiMentorApprovedSummary: '',
  status: 'building'
};

function LocaleToggleButton() {
  const { locale, toggleLocale } = useLanguage();
  return (
    <button type="button" data-testid="toggle-locale" onClick={toggleLocale}>
      {locale}
    </button>
  );
}

describe('Production Readiness Repairs — UI & Race Conditions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    document.documentElement.lang = 'en';
    document.documentElement.dir = 'ltr';
    mockFirestore.listPublishedHackathons.mockResolvedValue([]);
    mockFirestore.listUserProjects.mockResolvedValue([sampleProject]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('LandingPage caps listPublishedHackathons to 6 per status and does not re-fetch on locale toggle', async () => {
    render(
      <MemoryRouter>
        <ThemeProvider>
          <LanguageProvider>
            <LocaleToggleButton />
            <LandingPage />
          </LanguageProvider>
        </ThemeProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockFirestore.listPublishedHackathons).toHaveBeenCalledTimes(1);
    });
    expect(mockFirestore.listPublishedHackathons).toHaveBeenCalledWith(6);

    fireEvent.click(screen.getByTestId('toggle-locale'));
    await waitFor(() => {
      expect(screen.getByTestId('toggle-locale').textContent).toBe('ar');
    });

    expect(mockFirestore.listPublishedHackathons).toHaveBeenCalledTimes(1);
  });

  it('InferenceModeSelector guards against double-clicks, shows inline error on consent failure, and clears error on consent grant', async () => {
    let rejectConsent!: (reason?: unknown) => void;
    const onGrantConsent = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectConsent = reject;
        })
    );

    function Harness() {
      const [consent, setConsent] = useState(false);
      return (
        <LanguageProvider>
          <button type="button" onClick={() => setConsent(true)}>
            Simulate Consent Granted
          </button>
          <InferenceModeSelector
            mode={InferenceMode.PREFER_IN_CLOUD}
            onChange={() => {}}
            cloudConsent={consent}
            onGrantConsent={onGrantConsent}
          />
        </LanguageProvider>
      );
    }

    render(<Harness />);

    const grantBtn = screen.getByRole('button', {
      name: /Allow Cloud AI Processing/i
    }) as HTMLButtonElement;
    fireEvent.click(grantBtn);
    expect(grantBtn.disabled).toBe(true);
    expect(onGrantConsent).toHaveBeenCalledTimes(1);

    fireEvent.click(grantBtn);
    expect(onGrantConsent).toHaveBeenCalledTimes(1);

    rejectConsent(new Error('Please verify your email address before updating Cloud AI consent.'));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Please verify your email address before updating Cloud AI consent.'
      );
    });
    expect(grantBtn.disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Simulate Consent Granted' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('AIMentorPage keeps explicit standalone selection when project list resolves later and disables Retry while busy', async () => {
    let resolveProjects!: (projects: Project[]) => void;
    mockFirestore.listUserProjects.mockReturnValueOnce(
      new Promise<Project[]>((resolve) => {
        resolveProjects = resolve;
      })
    );

    let resolveRetry!: (value: unknown) => void;
    mockInference.executeHybridInference
      .mockResolvedValueOnce({
        ok: false,
        errorCode: 'CLOUD_UNAVAILABLE',
        errorMessage: 'Temporary timeout',
        statusIndicator: 'FAILED',
        requestedMode: InferenceMode.PREFER_ON_DEVICE,
        executedAt: '2026-12-31T12:00:00Z',
        durationMs: 50,
        fallbackOccurred: false
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRetry = resolve;
          })
      );

    render(
      <MemoryRouter>
        <LanguageProvider>
          <AIMentorPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    const projectSelect = screen.getByRole('combobox') as HTMLSelectElement;
    // Explicitly choose standalone draft before async listUserProjects resolves
    fireEvent.change(projectSelect, { target: { value: '' } });

    resolveProjects([sampleProject]);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Solar Grid App/ })).toBeTruthy();
    });
    expect(projectSelect.value).toBe('');

    // Trigger failed inference then verify Retry button disables while busy
    const promptBox = screen.getByRole('textbox');
    fireEvent.change(promptBox, { target: { value: 'Build a solar monitoring copilot.' } });
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));

    const retryBtn = (await screen.findByRole('button', { name: /Retry/i })) as HTMLButtonElement;
    fireEvent.click(retryBtn);
    expect(retryBtn.disabled).toBe(true);

    resolveRetry({
      ok: false,
      errorCode: 'CLOUD_UNAVAILABLE',
      errorMessage: 'Still unavailable',
      statusIndicator: 'FAILED',
      requestedMode: InferenceMode.PREFER_ON_DEVICE,
      executedAt: '2026-12-31T12:01:00Z',
      durationMs: 50,
      fallbackOccurred: false
    });
    await waitFor(() => {
      expect(retryBtn.disabled).toBe(false);
    });
  });

  it('ErrorBoundary catches render failures, renders Neural Crystal fallback UI, and recovers on retry', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldThrow = true;

    function FlakyChild() {
      if (shouldThrow) {
        throw new Error('Boom render crash');
      }
      return <div>Recovered workspace view</div>;
    }

    render(
      <ErrorBoundary>
        <FlakyChild />
      </ErrorBoundary>
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(/Something went wrong while displaying this page/i)).toBeTruthy();
    expect(screen.getByText('Boom render crash')).toBeTruthy();

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: /Try Again/i }));
    expect(screen.getByText('Recovered workspace view')).toBeTruthy();
  });

  it('ErrorBoundary renders Arabic chunk-update recovery message when document lang is ar', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    document.documentElement.lang = 'ar';
    document.documentElement.dir = 'rtl';

    function ChunkErrorChild(): never {
      throw new Error('Failed to fetch dynamically imported module: /assets/page-abc.js');
    }

    render(
      <ErrorBoundary>
        <ChunkErrorChild />
      </ErrorBoundary>
    );

    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('dir')).toBe('rtl');
    expect(screen.getByText('يتوفر تحديث جديد للتطبيق')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة تحميل الصفحة' })).toBeTruthy();
  });
});
