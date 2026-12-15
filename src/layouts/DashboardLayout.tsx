import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Award,
  BarChart3,
  Bell,
  Compass,
  FolderGit2,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCircle,
  Users,
  X
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { listDerivedUserActivity, subscribeUserNotifications } from '../services/firebase/firestoreService';
import type { AppNotification } from '../types/domain';
import { BrandLogo } from '../components/common/BrandLogo';
import { formatAccountRole } from '../i18n/statusLabels';
import { getWorkspaceNavCapabilities } from '../services/auth/rbac';

export function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, profile, isAdmin, emailVerified, resendVerification, reloadUserAndProfile, logout } = useAuth();
  const { locale, t, toggleLocale } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const [unreadState, setUnreadState] = useState<{ uid: string; count: number }>({
    uid: '',
    count: 0
  });
  const [verifyMsg, setVerifyMsg] = useState('');

  useEffect(() => {
    if (!user) {
      return;
    }
    let active = true;
    let selfUnread = 0;
    let derivedPending = 0;
    const syncTotal = () => {
      if (active) {
        setUnreadState({ uid: user.uid, count: selfUnread + derivedPending });
      }
    };

    void listDerivedUserActivity(user.uid)
      .then((items) => {
        derivedPending = items.filter((i) => i.actionRequired).length;
        syncTotal();
      })
      .catch(() => {});

    const unsub = subscribeUserNotifications(user.uid, (items: AppNotification[]) => {
      selfUnread = items.filter((n) => !n.read).length;
      syncTotal();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [user]);

  const unreadCount = user && unreadState.uid === user.uid ? unreadState.count : 0;

  const approvedRole = profile?.approvedRole || 'participant';
  const navCaps = getWorkspaceNavCapabilities({
    isAdmin,
    approvedRole: profile?.approvedRole
  });
  const effectiveRole = navCaps.effectiveRole;

  const navItems = [
    { to: '/app', label: t.sidebar.overview, icon: LayoutDashboard, end: true },
    { to: '/app/discover', label: t.sidebar.discover, icon: Compass },
    ...(navCaps.showAdminConsole
      ? [{ to: '/app/admin', label: t.sidebar.admin || 'Admin Console', icon: ShieldCheck }]
      : []),
    ...(navCaps.showOrganizerStudio
      ? [{ to: '/app/organizer', label: t.sidebar.organizer, icon: FolderGit2 }]
      : []),
    ...(navCaps.showJudgingWorkspace
      ? [{ to: '/app/judging-v2', label: t.sidebar.judgingV2, icon: Award }]
      : []),
    ...(navCaps.showBuilderWorkspace
      ? [{ to: '/app/builder', label: t.sidebar.builder, icon: FolderGit2 }]
      : []),
    ...(navCaps.showTeams ? [{ to: '/app/teams', label: t.sidebar.teams, icon: Users }] : []),
    ...(navCaps.showSubmissions
      ? [{ to: '/app/submissions', label: t.sidebar.submissions, icon: Send }]
      : []),
    ...(navCaps.showAIMentor ? [{ to: '/app/mentor', label: t.sidebar.mentor, icon: Sparkles }] : []),
    ...(navCaps.showSponsors ? [{ to: '/app/sponsors', label: t.sidebar.sponsors, icon: BarChart3 }] : []),
    ...(navCaps.showDiagnostics
      ? [{ to: '/app/diagnostics', label: t.sidebar.diagnostics, icon: Activity }]
      : []),
    { to: '/app/notifications', label: t.sidebar.notifications, icon: Bell, badge: unreadCount },
    { to: '/app/profile', label: t.sidebar.profile, icon: UserCircle }
  ];

  const handleResend = async () => {
    try {
      await resendVerification();
      setVerifyMsg(
        locale === 'ar'
          ? 'تم إرسال رسالة التحقق إلى بريدك الإلكتروني.'
          : 'Verification email sent. Check your inbox.'
      );
    } catch (err) {
      setVerifyMsg(err instanceof Error ? err.message : 'Failed to send email');
    }
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/');
  };

  const handleQuickSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = quickSearch.trim();
    if (!q) {
      navigate('/app/discover');
      return;
    }
    navigate(`/app/discover?q=${encodeURIComponent(q)}`);
  };

  const displayName = profile?.displayName || user?.displayName || user?.email || 'User';
  const avatarInitials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'HM';

  const roleBadgeClass = isAdmin
    ? 'bg-[#8B5CF6]/20 text-violet-700 dark:text-[#C4B5FD] border border-[#8B5CF6]/35'
    : approvedRole === 'organizer'
      ? 'bg-[#6366F1]/20 text-indigo-700 dark:text-indigo-300 border border-[#6366F1]/35'
      : approvedRole === 'judge'
        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35'
        : approvedRole === 'sponsor'
          ? 'bg-[#06B6DA]/15 text-cyan-800 dark:text-[#67E8F9] border border-[#06B6DA]/35'
          : 'bg-[#3B82F6]/15 text-blue-800 dark:text-blue-300 border border-[#3B82F6]/35';

  const renderSidebarProfileFooter = (mobile = false) => (
    <div className="border-t border-slate-200 dark:border-[#3B82F6]/20 p-3 space-y-2">
      <Link
        to="/app/profile"
        onClick={mobile ? () => setMobileOpen(false) : undefined}
        className="flex items-center gap-3 rounded-xl border border-slate-200/80 dark:border-[#3B82F6]/20 bg-slate-50/80 dark:bg-[#0B1427] p-2.5 transition-colors hover:border-[#8B5CF6]/50"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#8B5CF6] via-[#6366F1] to-[#06B6DA] text-xs font-bold text-[#F8FAFC] shadow-[0_4px_12px_-2px_rgba(99,102,241,0.5)]">
          {avatarInitials}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <p className="text-xs font-bold truncate text-slate-900 dark:text-[#F8FAFC]">
              {displayName}
            </p>
            <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${roleBadgeClass}`}>
              {formatAccountRole(effectiveRole, locale)}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-[#94A3B8] font-mono truncate">
            {user?.email}
          </p>
        </div>
      </Link>
      <button
        type="button"
        onClick={() => void handleSignOut()}
        className={`flex w-full items-center gap-2 rounded-xl px-3 ${
          mobile ? 'py-2.5 min-h-[44px] text-sm' : 'py-2 text-xs'
        } font-semibold text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#13203B] hover:text-slate-900 dark:hover:text-[#F8FAFC] transition`}
      >
        <LogOut className="h-4 w-4 shrink-0 text-slate-400 dark:text-[#94A3B8]" />
        <span>{t.nav.signOut}</span>
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 dark:bg-[#081020] dark:text-[#F8FAFC] dark:ml-ambient-canvas flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-e border-slate-200 dark:border-[#3B82F6]/20 bg-white dark:bg-[#091224]/95 backdrop-blur-xl z-20">
        <div className="flex h-16 items-center px-5 border-b border-slate-200 dark:border-[#3B82F6]/20">
          <Link to="/" className="focus:outline-none">
            <BrandLogo />
          </Link>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
                    isActive
                      ? 'bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#3B82F6] text-[#F8FAFC] shadow-[0_8px_22px_-6px_rgba(139,92,246,0.55)]'
                      : 'text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#111D38] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                  }`
                }
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="font-mono text-[11px] font-bold tabular-nums rounded-md px-1.5 py-0.5 bg-[#06B6DA]/20 text-cyan-800 dark:text-[#67E8F9]">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {renderSidebarProfileFooter(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#081020]/75 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white dark:bg-[#091224] border-e border-slate-200 dark:border-[#3B82F6]/25 shadow-2xl">
            <div className="flex h-16 items-center justify-between px-4 border-b border-slate-200 dark:border-[#3B82F6]/20">
              <BrandLogo />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 dark:text-[#94A3B8] hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-[#13203B] dark:hover:text-[#F8FAFC]"
                aria-label={t.common.close}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 min-h-[44px] text-sm font-semibold transition-all ${
                        isActive
                          ? 'bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#3B82F6] text-[#F8FAFC] shadow-[0_8px_20px_-6px_rgba(139,92,246,0.5)]'
                          : 'text-slate-700 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#111D38] dark:hover:text-[#F8FAFC]'
                      }`
                    }
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="font-mono text-xs tabular-nums rounded-md px-1.5 py-0.5 bg-[#06B6DA]/20 text-cyan-800 dark:text-[#67E8F9]">
                        {item.badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </nav>
            {renderSidebarProfileFooter(true)}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:ps-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-14 sm:h-16 border-b border-slate-200 dark:border-[#3B82F6]/20 bg-white/90 dark:bg-[#081020]/85 backdrop-blur-xl px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-[#3B82F6]/25 text-slate-600 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-[#13203B] shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>

            <span className="text-sm font-bold text-slate-800 dark:text-[#F8FAFC] truncate">
              {location.pathname.startsWith('/app/hackathons/')
                ? t.sidebar.discover
                : navItems.find((i) =>
                    i.end
                      ? location.pathname === i.to
                      : location.pathname === i.to || location.pathname.startsWith(`${i.to}/`)
                  )?.label || t.sidebar.overview}
            </span>

            <form
              onSubmit={handleQuickSearch}
              className="hidden md:flex items-center relative max-w-xs w-full ms-4"
            >
              <Search className="pointer-events-none absolute start-3 h-3.5 w-3.5 text-slate-400 dark:text-[#94A3B8]" />
              <input
                type="search"
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                placeholder={locale === 'ar' ? 'ابحث في الهاكاثونات...' : 'Search competitions...'}
                aria-label={locale === 'ar' ? 'ابحث في الهاكاثونات' : 'Search competitions'}
                className="w-full rounded-xl border border-slate-200 dark:border-[#3B82F6]/25 bg-slate-50 dark:bg-[#0D1629] ps-9 pe-3 py-1.5 text-xs text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/70 focus:border-[#3B82F6] focus:outline-none"
              />
            </form>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Link
              to="/app/notifications"
              className="relative inline-flex h-11 min-w-[44px] sm:h-9 sm:min-w-[36px] items-center justify-center rounded-xl border border-slate-200 dark:border-[#3B82F6]/25 bg-white dark:bg-[#0D1629] px-2.5 text-slate-600 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:border-[#8B5CF6]/50"
              aria-label={t.sidebar.notifications}
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="ms-1 font-mono text-[11px] font-bold tabular-nums rounded-full bg-rose-500/15 px-1.5 py-0.5 text-rose-600 dark:text-rose-300">
                  {unreadCount}
                </span>
              )}
            </Link>

            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-11 sm:h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-[#3B82F6]/25 bg-white dark:bg-[#0D1629] px-3 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:border-[#8B5CF6]/50 whitespace-nowrap"
            >
              <Globe className="h-3.5 w-3.5 text-[#3B82F6] dark:text-[#06B6DA]" />
              <span>{locale === 'en' ? 'العربية' : 'English'}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl border border-slate-200 dark:border-[#3B82F6]/25 bg-white dark:bg-[#0D1629] text-slate-600 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:border-[#8B5CF6]/50"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {user && !emailVerified && (
          <div className="mx-3 sm:mx-6 mt-4 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
                <Award className="h-4 w-4 shrink-0" />
                <span>{t.auth.verifyBannerTitle}</span>
              </div>
              <p className="text-xs text-amber-800 dark:text-amber-300">{t.auth.verifyBannerDesc}</p>
              {verifyMsg && <p className="text-xs font-medium text-amber-900 dark:text-amber-100">{verifyMsg}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleResend()}
                className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-amber-600/40 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-500/20"
              >
                {t.auth.resendVerification}
              </button>
              <button
                type="button"
                onClick={() => void reloadUserAndProfile()}
                className="min-h-[44px] sm:min-h-[36px] rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
              >
                {t.auth.refreshVerification}
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-3.5 sm:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
