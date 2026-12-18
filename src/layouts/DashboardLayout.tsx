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
      .catch((err) => {
        derivedPending = 0;
        syncTotal();
        if (import.meta.env.DEV) {
          console.warn('[DashboardLayout] Failed to load derived activity badge:', err);
        }
      });

    const unsub = subscribeUserNotifications(
      user.uid,
      (items: AppNotification[]) => {
        selfUnread = items.filter((n) => !n.read).length;
        syncTotal();
      },
      (err) => {
        if (import.meta.env.DEV) {
          console.warn('[DashboardLayout] Notifications stream warning:', err);
        }
      }
    );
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
    ? 'bg-[#E0F2FE] text-[#0284C7] border border-[#0EA5E9]/30'
    : approvedRole === 'organizer'
      ? 'bg-[#E0F2FE] text-[#0284C7] border border-[#6366F1]/30'
      : approvedRole === 'judge'
        ? 'bg-amber-50 text-amber-700 border border-amber-200'
        : approvedRole === 'sponsor'
          ? 'bg-[#E0F2FE] text-[#0284C7] border border-[#0EA5E9]/30'
          : 'bg-[#E0F2FE] text-[#0284C7] border border-[#0EA5E9]/30';

  const renderSidebarProfileFooter = (mobile = false) => (
    <div className="border-t border-[#E2E8F0] p-3 space-y-2">
      <Link
        to="/app/profile"
        onClick={mobile ? () => setMobileOpen(false) : undefined}
        className="flex items-center gap-3 rounded-[18px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 transition-colors hover:border-[#0EA5E9]/60 shadow-sm"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#0EA5E9] to-[#6366F1] text-xs font-bold text-[#FFFFFF] shadow-sm">
          {avatarInitials}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <p className="text-xs font-bold truncate text-[#0F172A]">
              {displayName}
            </p>
            <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${roleBadgeClass}`}>
              {formatAccountRole(effectiveRole, locale)}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#64748B] font-mono truncate">
            {user?.email}
          </p>
        </div>
      </Link>
      <button
        type="button"
        onClick={() => void handleSignOut()}
        className={`flex w-full items-center gap-2 rounded-xl px-3 ${
          mobile ? 'py-2.5 min-h-[44px] text-sm' : 'py-2 text-xs'
        } font-semibold text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A] transition`}
      >
        <LogOut className="h-4 w-4 shrink-0 text-[#64748B]" />
        <span>{t.nav.signOut}</span>
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] ml-ambient-canvas flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-e border-[#E2E8F0] bg-[#FFFFFF] z-20 shadow-[2px_0_24px_-12px_rgba(15,23,42,0.08)]">
        <div className="flex h-16 items-center px-5 border-b border-[#E2E8F0]">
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
                  `group flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
                    isActive
                      ? 'bg-gradient-to-r from-[#0EA5E9] to-[#6366F1] text-[#FFFFFF] shadow-[0_8px_20px_-6px_rgba(14,165,233,0.45)]'
                      : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive
                            ? 'text-[#FFFFFF]'
                            : 'text-[#0EA5E9] group-hover:text-[#6366F1]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="font-mono text-[11px] font-bold tabular-nums rounded-full px-2 py-0.5 bg-[#EF4444] text-[#FFFFFF]">
                        {item.badge}
                      </span>
                    )}
                  </>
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
            className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-[#FFFFFF] border-e border-[#E2E8F0] shadow-2xl">
            <div className="flex h-16 items-center justify-between px-4 border-b border-[#E2E8F0]">
              <BrandLogo />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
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
                      `group flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 min-h-[44px] text-sm font-semibold transition-all ${
                        isActive
                          ? 'bg-gradient-to-r from-[#0EA5E9] to-[#6366F1] text-[#FFFFFF] shadow-[0_8px_20px_-6px_rgba(14,165,233,0.45)]'
                          : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              isActive
                                ? 'text-[#FFFFFF]'
                                : 'text-[#0EA5E9] group-hover:text-[#6366F1]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {typeof item.badge === 'number' && item.badge > 0 && (
                          <span className="font-mono text-xs tabular-nums rounded-full px-2 py-0.5 bg-[#EF4444] text-[#FFFFFF]">
                            {item.badge}
                          </span>
                        )}
                      </>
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
        <header className="sticky top-0 z-30 h-14 sm:h-16 border-b border-[#E2E8F0] bg-[#FFFFFF]/90 backdrop-blur-xl px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B] hover:border-[#0EA5E9]/60 hover:bg-[#F8FAFC] shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5 text-[#64748B]" />
            </button>

            <span className="text-sm font-bold text-[#0F172A] truncate">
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
              <Search className="pointer-events-none absolute start-3 h-3.5 w-3.5 text-[#64748B]" />
              <input
                type="search"
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                placeholder={locale === 'ar' ? 'ابحث في الهاكاثونات...' : 'Search competitions...'}
                aria-label={locale === 'ar' ? 'ابحث في الهاكاثونات' : 'Search competitions'}
                className="w-full rounded-full border border-[#E2E8F0] bg-[#F8FAFC] ps-9 pe-3.5 py-1.5 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#0EA5E9] focus:bg-[#FFFFFF] focus:outline-none"
              />
            </form>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Link
              to="/app/notifications"
              className="relative inline-flex h-11 min-w-[44px] sm:h-9 sm:min-w-[36px] items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 text-[#64748B] hover:bg-[#F8FAFC] hover:border-[#0EA5E9]/50 transition-colors"
              aria-label={t.sidebar.notifications}
            >
              <Bell className="h-4 w-4 text-[#64748B]" />
              {unreadCount > 0 && (
                <span className="ms-1 font-mono text-[11px] font-bold tabular-nums rounded-full bg-[#EF4444] px-1.5 py-0.5 text-[#FFFFFF]">
                  {unreadCount}
                </span>
              )}
            </Link>

            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-11 sm:h-9 items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] hover:border-[#0EA5E9]/50 whitespace-nowrap transition-colors"
            >
              <Globe className="h-3.5 w-3.5 text-[#64748B]" />
              <span>{locale === 'en' ? 'العربية' : 'English'}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B] hover:bg-[#F8FAFC] hover:border-[#0EA5E9]/50 transition-colors"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-[#64748B]" />
              ) : (
                <Moon className="h-4 w-4 text-[#64748B]" />
              )}
            </button>
          </div>
        </header>

        {user && !emailVerified && (
          <div className="mx-3 sm:mx-6 mt-4 rounded-[18px] border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <Award className="h-4 w-4 shrink-0 text-amber-600" />
                <span>{t.auth.verifyBannerTitle}</span>
              </div>
              <p className="text-xs text-[#64748B]">{t.auth.verifyBannerDesc}</p>
              {verifyMsg && <p className="text-xs font-medium text-[#0284C7]">{verifyMsg}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleResend()}
                className="min-h-[44px] sm:min-h-[36px] rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                {t.auth.resendVerification}
              </button>
              <button
                type="button"
                onClick={() => void reloadUserAndProfile()}
                className="min-h-[44px] sm:min-h-[36px] rounded-full bg-gradient-to-r from-[#0EA5E9] to-[#6366F1] px-4 py-1.5 text-xs font-semibold text-[#FFFFFF] hover:brightness-105 shadow-sm"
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
