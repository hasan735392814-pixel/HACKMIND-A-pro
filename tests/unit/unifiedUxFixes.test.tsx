// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import type { AccountRole, AppNotification } from '../../src/types/domain';

const mockAuthState = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string; displayName: string },
  profile: null as null | { uid: string; displayName: string; approvedRole: AccountRole },
  isAdmin: false,
  emailVerified: true
}));

const mockFirestore = vi.hoisted(() => ({
  listPublishedHackathons: vi.fn(),
  listDerivedUserActivityDetailed: vi.fn(),
  listDerivedUserActivity: vi.fn(),
  subscribeUserNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
  deleteNotification: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

import { ThemeProvider, useTheme } from '../../src/contexts/ThemeContext';
import { THEME_STORAGE_KEY, readStoredTheme } from '../../src/utils/theme';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { LandingPage } from '../../src/pages/LandingPage';
import { NotificationsPage } from '../../src/pages/NotificationsPage';
import { resolveCreateHackathonTarget } from '../../src/utils/navigationAccess';
import {
  closeTopBackOverlay,
  registerBackOverlay,
  resetBackOverlayStackForTests,
  resolveBackAction,
  updateInAppHistoryStack,
  useBackOverlay
} from '../../src/services/navigation/backNavigation';
import { AppBackNavigationManager } from '../../src/components/navigation/AppBackNavigationManager';

function ThemeProbe() {
  const { theme, toggleTheme, setTheme } = useTheme();
  return (
    <div>
      <span data-testid="theme-value">{theme}</span>
      <button type="button" onClick={toggleTheme}>
        Toggle Theme Probe
      </button>
      <button type="button" onClick={() => setTheme('dark')}>
        Force Dark
      </button>
      <button type="button" onClick={() => setTheme('light')}>
        Force Light
      </button>
    </div>
  );
}

describe('D-1 — Real Light/Dark Theme Toggle & Persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.documentElement.removeAttribute('data-theme');
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', '#EFF6FF');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('defaults to light mode for new users even with no stored preference', () => {
    expect(readStoredTheme()).toBe('light');
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );
    expect(screen.getByTestId('theme-value').textContent).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('toggles between light and dark, updates DOM/meta theme-color, and persists across reload', () => {
    const { unmount } = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Toggle Theme Probe' }));
    expect(screen.getByTestId('theme-value').textContent).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#070D1F'
    );
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    // Simulate reload / reopening app
    unmount();
    document.documentElement.classList.remove('dark');

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );
    expect(screen.getByTestId('theme-value').textContent).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Switch back to light
    fireEvent.click(screen.getByRole('button', { name: 'Force Light' }));
    expect(screen.getByTestId('theme-value').textContent).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#EFF6FF'
    );
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('falls back safely to light mode when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage blocked');
    });
    expect(readStoredTheme()).toBe('light');
  });
});

describe('D-2 — Role-Safe Create Hackathon Routing (All 5 Roles + Guest)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockFirestore.listPublishedHackathons.mockResolvedValue([]);
    mockAuthState.user = null;
    mockAuthState.profile = null;
    mockAuthState.isAdmin = false;
    mockAuthState.emailVerified = true;
  });

  afterEach(() => {
    cleanup();
  });

  it('resolves exact targets across unauthenticated, admin, organizer, participant, judge, and sponsor', () => {
    expect(
      resolveCreateHackathonTarget({ isAuthenticated: false })
    ).toMatchObject({ kind: 'auth', to: '/auth', allowed: false });

    expect(
      resolveCreateHackathonTarget({
        isAuthenticated: true,
        isAdmin: true,
        approvedRole: 'participant'
      })
    ).toMatchObject({ kind: 'studio', to: '/app/organizer', allowed: true, effectiveRole: 'admin' });

    expect(
      resolveCreateHackathonTarget({
        isAuthenticated: true,
        isAdmin: false,
        approvedRole: 'organizer'
      })
    ).toMatchObject({ kind: 'studio', to: '/app/organizer', allowed: true, effectiveRole: 'organizer' });

    for (const role of ['participant', 'judge', 'sponsor'] as AccountRole[]) {
      expect(
        resolveCreateHackathonTarget({
          isAuthenticated: true,
          isAdmin: false,
          approvedRole: role
        })
      ).toMatchObject({
        kind: 'request_access',
        to: '/app/profile',
        allowed: false,
        effectiveRole: role
      });
    }
  });

  it('renders Request Organizer Access -> /app/profile for participant, judge, and sponsor on LandingPage empty state', async () => {
    for (const role of ['participant', 'judge', 'sponsor'] as AccountRole[]) {
      mockAuthState.user = { uid: `u-${role}`, email: `${role}@test.com`, displayName: role };
      mockAuthState.profile = { uid: `u-${role}`, displayName: role, approvedRole: role };
      mockAuthState.isAdmin = false;

      const { unmount } = render(
        <MemoryRouter>
          <ThemeProvider>
            <LanguageProvider>
              <LandingPage />
            </LanguageProvider>
          </ThemeProvider>
        </MemoryRouter>
      );

      await waitFor(() => {
        const link = screen.getByRole('link', { name: /Request Organizer Access/i });
        expect(link.getAttribute('href')).toBe('/app/profile');
      });
      expect(screen.queryByRole('link', { name: /Create a Hackathon/i })).toBeNull();
      unmount();
    }
  });

  it('renders Create a Hackathon -> /app/organizer for organizer and admin on LandingPage empty state', async () => {
    for (const cfg of [
      { isAdmin: false, role: 'organizer' as AccountRole },
      { isAdmin: true, role: 'participant' as AccountRole }
    ]) {
      mockAuthState.user = { uid: 'u-auth', email: 'auth@test.com', displayName: 'Auth User' };
      mockAuthState.profile = { uid: 'u-auth', displayName: 'Auth User', approvedRole: cfg.role };
      mockAuthState.isAdmin = cfg.isAdmin;

      const { unmount } = render(
        <MemoryRouter>
          <ThemeProvider>
            <LanguageProvider>
              <LandingPage />
            </LanguageProvider>
          </ThemeProvider>
        </MemoryRouter>
      );

      await waitFor(() => {
        const link = screen.getByRole('link', { name: /Create a Hackathon/i });
        expect(link.getAttribute('href')).toBe('/app/organizer');
      });
      unmount();
    }
  });
});

describe('D-3 — NotificationsPage Mark All as Read & User Isolation', () => {
  const sampleNotifs = (userId: string): AppNotification[] => [
    {
      id: 'n1',
      userId,
      type: 'registration',
      title: 'First Unread',
      message: 'Body 1',
      read: false,
      link: '/app',
      createdAt: { seconds: 200 }
    },
    {
      id: 'n2',
      userId,
      type: 'registration',
      title: 'Already Read',
      message: 'Body 2',
      read: true,
      link: '/app',
      createdAt: { seconds: 150 }
    },
    {
      id: 'n3',
      userId: 'other-user-999',
      type: 'registration',
      title: 'Other User Alert',
      message: 'Should never be touched',
      read: false,
      link: '/app',
      createdAt: { seconds: 100 }
    }
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockAuthState.user = { uid: 'user-1', email: 'user1@test.com', displayName: 'User One' };
    mockAuthState.profile = { uid: 'user-1', displayName: 'User One', approvedRole: 'participant' };
    mockAuthState.isAdmin = false;
    mockAuthState.emailVerified = true;
    mockFirestore.listDerivedUserActivityDetailed.mockResolvedValue({ items: [], warnings: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it('counts only current user unread notifications, calls markAllNotificationsRead(user.uid), and prevents duplicate clicks', async () => {
    mockFirestore.subscribeUserNotifications.mockImplementation((_uid, cb) => {
      cb(sampleNotifs('user-1'));
      return () => {};
    });

    let resolveBatch!: (val: { updatedCount: number; skippedCount: number }) => void;
    mockFirestore.markAllNotificationsRead.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBatch = resolve;
        })
    );

    render(
      <MemoryRouter>
        <LanguageProvider>
          <NotificationsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    const markAllBtn = await screen.findByRole('button', { name: /Mark all as read \(1\)/i });
    fireEvent.click(markAllBtn);
    // Double-click while in flight must not trigger duplicate calls
    fireEvent.click(markAllBtn);

    expect(mockFirestore.markAllNotificationsRead).toHaveBeenCalledTimes(1);
    expect(mockFirestore.markAllNotificationsRead).toHaveBeenCalledWith('user-1');

    resolveBatch({ updatedCount: 1, skippedCount: 2 });

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Marked 1 notification as read.');
    });

    // Once marked read, button becomes disabled because current user has 0 unread items
    const disabledBtn = screen.getByRole('button', { name: /Mark all as read/i });
    expect((disabledBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it('disables Mark all as read when all notifications are already read', async () => {
    mockFirestore.subscribeUserNotifications.mockImplementation((_uid, cb) => {
      cb([
        {
          id: 'n-read',
          userId: 'user-1',
          type: 'registration',
          title: 'Read item',
          message: 'Done',
          read: true,
          link: '/app',
          createdAt: { seconds: 100 }
        }
      ]);
      return () => {};
    });

    render(
      <MemoryRouter>
        <LanguageProvider>
          <NotificationsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    const btn = await screen.findByRole('button', { name: /Mark all as read/i });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(btn);
    expect(mockFirestore.markAllNotificationsRead).not.toHaveBeenCalled();
  });

  it('blocks unverified email accounts from calling markAllNotificationsRead and displays an error', async () => {
    mockAuthState.emailVerified = false;
    mockFirestore.subscribeUserNotifications.mockImplementation((_uid, cb) => {
      cb(sampleNotifs('user-1'));
      return () => {};
    });

    render(
      <MemoryRouter>
        <LanguageProvider>
          <NotificationsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    const btn = await screen.findByRole('button', { name: /Mark all as read \(1\)/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('verify your email address');
    });
    expect(mockFirestore.markAllNotificationsRead).not.toHaveBeenCalled();
  });

  it('surfaces Firestore errors when markAllNotificationsRead fails', async () => {
    mockFirestore.subscribeUserNotifications.mockImplementation((_uid, cb) => {
      cb(sampleNotifs('user-1'));
      return () => {};
    });
    mockFirestore.markAllNotificationsRead.mockRejectedValue(
      new Error('Missing or insufficient permissions.')
    );

    render(
      <MemoryRouter>
        <LanguageProvider>
          <NotificationsPage />
        </LanguageProvider>
      </MemoryRouter>
    );

    const btn = await screen.findByRole('button', { name: /Mark all as read \(1\)/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Missing or insufficient permissions.'
      );
    });
  });
});

describe('Android Back Navigation — History Stack, Overlays, Direct Entry & Loops', () => {
  beforeEach(() => {
    resetBackOverlayStackForTests();
    mockAuthState.user = { uid: 'u-1', email: 'u1@test.com', displayName: 'User' };
    mockAuthState.profile = { uid: 'u-1', displayName: 'User', approvedRole: 'participant' };
    mockAuthState.isAdmin = false;
  });

  afterEach(() => {
    cleanup();
    resetBackOverlayStackForTests();
  });

  it('handles scenarios 1-6 deterministically via pure history/back resolver', () => {
    // 1. Dashboard -> Discover -> Back => Dashboard
    let stack = updateInAppHistoryStack({ stack: [], nextRoute: '/app', action: 'PUSH' });
    stack = updateInAppHistoryStack({ stack, nextRoute: '/app/discover', action: 'PUSH' });
    expect(
      resolveBackAction({
        currentRoute: '/app/discover',
        historyStack: stack,
        isAuthenticated: true,
        hasOpenOverlay: false
      })
    ).toEqual({ kind: 'navigate_previous', targetRoute: '/app' });

    // 2. Discover -> Hackathon Detail -> Back => Discover
    stack = updateInAppHistoryStack({ stack, nextRoute: '/app/hackathons/h1', action: 'PUSH' });
    expect(
      resolveBackAction({
        currentRoute: '/app/hackathons/h1',
        historyStack: stack,
        isAuthenticated: true,
        hasOpenOverlay: false
      })
    ).toEqual({ kind: 'navigate_previous', targetRoute: '/app/discover' });

    // 3. Builder -> AI Mentor -> Back => Builder
    stack = updateInAppHistoryStack({ stack: ['/app/builder'], nextRoute: '/app/mentor', action: 'PUSH' });
    expect(
      resolveBackAction({
        currentRoute: '/app/mentor',
        historyStack: stack,
        isAuthenticated: true,
        hasOpenOverlay: false
      })
    ).toEqual({ kind: 'navigate_previous', targetRoute: '/app/builder' });

    // 4. Open modal/overlay -> closes overlay first before navigating
    expect(
      resolveBackAction({
        currentRoute: '/app/mentor',
        historyStack: stack,
        isAuthenticated: true,
        hasOpenOverlay: true
      })
    ).toEqual({ kind: 'close_overlay' });

    // 5. Direct entry on sub-route with no prior history -> navigates Home (/app or /)
    expect(
      resolveBackAction({
        currentRoute: '/app/mentor',
        historyStack: ['/app/mentor'],
        isAuthenticated: true,
        hasOpenOverlay: false
      })
    ).toEqual({ kind: 'navigate_home', targetRoute: '/app' });

    expect(
      resolveBackAction({
        currentRoute: '/auth',
        historyStack: ['/auth'],
        isAuthenticated: false,
        hasOpenOverlay: false
      })
    ).toEqual({ kind: 'navigate_home', targetRoute: '/' });

    // 6. Repeated pushes of same route never create duplicate loops; root allows normal exit
    const deduped = updateInAppHistoryStack({
      stack: ['/app', '/app/discover'],
      nextRoute: '/app/discover',
      action: 'PUSH'
    });
    expect(deduped).toEqual(['/app', '/app/discover']);

    expect(
      resolveBackAction({
        currentRoute: '/app',
        historyStack: ['/app'],
        isAuthenticated: true,
        hasOpenOverlay: false
      })
    ).toEqual({ kind: 'allow_exit' });

    expect(
      resolveBackAction({
        currentRoute: '/',
        historyStack: ['/'],
        isAuthenticated: false,
        hasOpenOverlay: false
      })
    ).toEqual({ kind: 'allow_exit' });
  });

  it('closes stacked overlays in strict LIFO order before routing', () => {
    const order: string[] = [];
    registerBackOverlay('drawer', () => order.push('drawer'), false);
    registerBackOverlay('modal', () => order.push('modal'), false);

    expect(closeTopBackOverlay()).toBe(true);
    expect(order).toEqual(['modal']);
    expect(closeTopBackOverlay()).toBe(true);
    expect(order).toEqual(['modal', 'drawer']);
    expect(closeTopBackOverlay()).toBe(false);
  });

  it('integrates AppBackNavigationManager with React Router, overlays, and Android back events', () => {
    function Harness() {
      const location = useLocation();
      const navigate = useNavigate();
      const [modalOpen, setModalOpen] = useState(false);
      useBackOverlay(modalOpen, () => setModalOpen(false));

      return (
        <div>
          <span data-testid="route">{location.pathname}</span>
          <span data-testid="modal-state">{modalOpen ? 'open' : 'closed'}</span>
          <button type="button" onClick={() => navigate('/app/discover')}>
            Go Discover
          </button>
          <button type="button" onClick={() => navigate('/app/mentor')}>
            Go Mentor
          </button>
          <button type="button" onClick={() => setModalOpen(true)}>
            Open Modal
          </button>
        </div>
      );
    }

    render(
      <MemoryRouter initialEntries={['/app']}>
        <AppBackNavigationManager />
        <Routes>
          <Route path="*" element={<Harness />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Go Discover' }));
    expect(screen.getByTestId('route').textContent).toBe('/app/discover');

    fireEvent.click(screen.getByRole('button', { name: 'Go Mentor' }));
    expect(screen.getByTestId('route').textContent).toBe('/app/mentor');

    fireEvent.click(screen.getByRole('button', { name: 'Open Modal' }));
    expect(screen.getByTestId('modal-state').textContent).toBe('open');

    // First Android back closes modal only
    fireEvent(document, new Event('hackmind:android-back', { cancelable: true }));
    expect(screen.getByTestId('modal-state').textContent).toBe('closed');
    expect(screen.getByTestId('route').textContent).toBe('/app/mentor');

    // Second back returns to Discover
    fireEvent(document, new Event('backbutton', { cancelable: true }));
    expect(screen.getByTestId('route').textContent).toBe('/app/discover');

    // Third back returns to Dashboard
    fireEvent(document, new Event('backbutton', { cancelable: true }));
    expect(screen.getByTestId('route').textContent).toBe('/app');
  });

  it('redirects direct sub-route entry to /app on Android back instead of exiting', () => {
    function RouteProbe() {
      const location = useLocation();
      return <span data-testid="route">{location.pathname}</span>;
    }

    render(
      <MemoryRouter initialEntries={['/app/mentor']}>
        <AppBackNavigationManager />
        <Routes>
          <Route path="*" element={<RouteProbe />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByTestId('route').textContent).toBe('/app/mentor');
    fireEvent(document, new Event('backbutton', { cancelable: true }));
    expect(screen.getByTestId('route').textContent).toBe('/app');
  });
});
