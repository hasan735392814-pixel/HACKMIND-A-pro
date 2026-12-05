import { useEffect, useState, type ReactNode } from 'react';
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

export function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, profile, isAdmin, emailVerified, resendVerification, reloadUserAndProfile, logout } = useAuth();
  const { locale, t, toggleLocale } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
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
  const effectiveRole = isAdmin ? 'admin' : approvedRole;

  // Role-filtered navigation to avoid overcrowded menus
  const navItems = [
    { to: '/app', label: t.sidebar.overview, icon: LayoutDashboard, end: true },
    { to: '/app/discover', label: t.sidebar.discover, icon: Compass },
    ...(isAdmin
      ? [
          { to: '/app/admin', label: t.sidebar.admin || 'Admin Console', icon: ShieldCheck },
          { to: '/app/organizer', label: t.sidebar.organizer, icon: FolderGit2 },
          { to: '/app/judging-v2', label: t.sidebar.judgingV2, icon: Award },
          { to: '/app/teams', label: t.sidebar.teams, icon: Users },
          { to: '/app/submissions', label: t.sidebar.submissions, icon: Send },
          { to: '/app/sponsors', label: t.sidebar.sponsors, icon: BarChart3 },
          { to: '/app/diagnostics', label: t.sidebar.diagnostics, icon: Activity }
        ]
      : approvedRole === 'organizer'
        ? [
            { to: '/app/organizer', label: t.sidebar.organizer, icon: FolderGit2 },
            { to: '/app/judging-v2', label: t.sidebar.judgingV2, icon: Award },
            { to: '/app/teams', label: t.sidebar.teams, icon: Users },
            { to: '/app/submissions', label: t.sidebar.submissions, icon: Send },
            { to: '/app/sponsors', label: t.sidebar.sponsors, icon: BarChart3 }
          ]
        : approvedRole === 'judge'
          ? [
              { to: '/app/judging-v2', label: t.sidebar.judgingV2, icon: Award }
            ]
          : approvedRole === 'sponsor'
            ? [
                { to: '/app/sponsors', label: t.sidebar.sponsors, icon: BarChart3 }
              ]
            : [
                { to: '/app/builder', label: t.sidebar.builder, icon: FolderGit2 },
                { to: '/app/teams', label: t.sidebar.teams, icon: Users },
                { to: '/app/submissions', label: t.sidebar.submissions, icon: Send },
                { to: '/app/mentor', label: t.sidebar.mentor, icon: Sparkles }
              ]),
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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070B14] dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-e border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B1120] z-20">
        <div className="flex h-16 items-center px-5 border-b border-slate-200 dark:border-slate-800/80">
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
                  `flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition-all ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-500/20'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                  }`
                }
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="font-mono text-[11px] font-bold tabular-nums rounded-md px-1.5 py-0.5 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 dark:border-slate-800/80 p-3 space-y-2">
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800/80 dark:bg-slate-900/60">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold truncate text-slate-900 dark:text-white">
                {profile?.displayName || user?.displayName || user?.email}
              </p>
              <span
                className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                  isAdmin
                    ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300'
                    : approvedRole === 'organizer'
                      ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                      : approvedRole === 'judge'
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        : approvedRole === 'sponsor'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                }`}
              >
                {formatAccountRole(effectiveRole, locale)}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
              {user?.email}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition"
          >
            <LogOut className="h-4 w-4 shrink-0 text-slate-400" />
            <span>{t.nav.signOut}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white dark:bg-[#0B1120] border-e border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="flex h-16 items-center justify-between px-4 border-b border-slate-200 dark:border-slate-800">
              <BrandLogo />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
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
                      `flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 min-h-[44px] text-sm font-semibold transition ${
                        isActive
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`
                    }
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="font-mono text-xs tabular-nums rounded-md px-1.5 py-0.5 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                        {item.badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </nav>
            <div className="border-t border-slate-200 dark:border-slate-800 p-3 space-y-2">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold truncate text-slate-900 dark:text-white">
                    {profile?.displayName || user?.displayName || user?.email}
                  </p>
                  <span className="inline-flex items-center rounded-md bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                    {formatAccountRole(effectiveRole, locale)}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                  {user?.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 min-h-[44px] text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span>{t.nav.signOut}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:ps-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-14 sm:h-16 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-[#070B14]/90 backdrop-blur px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
              {location.pathname.startsWith('/app/hackathons/')
                ? t.sidebar.discover
                : navItems.find((i) =>
                    i.end
                      ? location.pathname === i.to
                      : location.pathname === i.to || location.pathname.startsWith(`${i.to}/`)
                  )?.label || t.sidebar.overview}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Link
              to="/app/notifications"
              className="relative inline-flex h-11 min-w-[44px] sm:h-9 sm:min-w-[36px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={t.sidebar.notifications}
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="ms-1 font-mono text-xs font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                  {unreadCount}
                </span>
              )}
            </Link>

            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-11 sm:h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{locale === 'en' ? 'العربية' : 'English'}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {user && !emailVerified && (
          <div className="mx-3 sm:mx-6 mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-4">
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
