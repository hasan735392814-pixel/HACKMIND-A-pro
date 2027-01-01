import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Award,
  BarChart3,
  Bell,
  ChevronDown,
  Compass,
  FileSpreadsheet,
  FolderGit2,
  Gift,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Scale,
  Search,
  Send,
  Settings,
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
import { useBackOverlay } from '../services/navigation/backNavigation';
import { listDerivedUserActivity, subscribeUserNotifications } from '../services/firebase/firestoreService';
import type { AppNotification } from '../types/domain';
import { BrandLogo } from '../components/common/BrandLogo';
import { RocketLaunchVisual } from '../components/dashboard/MidnightAuroraVisuals';
import { formatAccountRole } from '../i18n/statusLabels';
import { getWorkspaceNavCapabilities } from '../services/auth/rbac';

export function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, profile, isAdmin, emailVerified, signingOut, resendVerification, reloadUserAndProfile, logout } = useAuth();
  const { locale, t, toggleLocale } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const avatarMenuRef = useRef<HTMLDivElement>(null);
  const signingOutRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  useBackOverlay(mobileOpen, () => setMobileOpen(false));
  useBackOverlay(avatarMenuOpen, () => setAvatarMenuOpen(false));
  const [quickSearch, setQuickSearch] = useState('');
  const [unreadState, setUnreadState] = useState<{ uid: string; count: number }>({
    uid: '',
    count: 0
  });
  const [verifyMsg, setVerifyMsg] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setAvatarMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!avatarMenuOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (avatarMenuRef.current && !avatarMenuRef.current.contains(e.target as Node)) {
        setAvatarMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [avatarMenuOpen]);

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
    { to: '/app/certificates', label: locale === 'ar' ? 'الشهادات' : 'Certificates', icon: Award },
    { to: '/app/prizes', label: locale === 'ar' ? 'الجوائز' : 'Prizes', icon: Gift },
    { to: '/app/appeals', label: locale === 'ar' ? 'الاعتراضات' : 'Appeals', icon: Scale },
    ...(isAdmin || approvedRole === 'organizer'
      ? [{ to: '/app/reports', label: locale === 'ar' ? 'التقارير' : 'Reports', icon: FileSpreadsheet }]
      : []),
    ...(navCaps.showDiagnostics
      ? [{ to: '/app/diagnostics', label: t.sidebar.diagnostics, icon: Activity }]
      : []),
    { to: '/app/notifications', label: t.sidebar.notifications, icon: Bell, badge: unreadCount },
    { to: '/app/profile', label: t.sidebar.profile, icon: Settings }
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
    if (signingOutRef.current || signingOut) return;
    signingOutRef.current = true;
    setAvatarMenuOpen(false);
    try {
      await logout();
      // Only navigate home if ProtectedRoute has not already unmounted this layout to redirect to /auth.
      if (isMountedRef.current) {
        navigate('/');
      }
    } finally {
      signingOutRef.current = false;
    }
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
  const avatarInitials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'HM';

  const roleBadgeClass = isAdmin
    ? 'bg-[#EFF6FF] text-[#2563EB] border border-[#3B82F6]/30'
    : approvedRole === 'organizer'
      ? 'bg-[#EEF2FF] text-[#4F46E5] border border-[#4F46E5]/30'
      : approvedRole === 'judge'
        ? 'bg-[#EDE9FE] text-[#7C3AED] border border-[#7C3AED]/30'
        : approvedRole === 'sponsor'
          ? 'bg-[#EFF6FF] text-[#3B82F6] border border-[#38BDF8]/40'
          : 'bg-[#EFF6FF] text-[#2563EB] border border-[#DBEAFE]';

  // Role-safe primary action in top navbar
  const navbarAction =
    effectiveRole === 'admin'
      ? {
          to: '/app/admin',
          label: locale === 'ar' ? 'لوحة الإدارة' : 'Admin Console',
          Icon: ShieldCheck
        }
      : effectiveRole === 'organizer'
        ? {
            to: '/app/organizer',
            label: locale === 'ar' ? 'استوديو المنظمين' : 'Organizer Studio',
            Icon: FolderGit2
          }
        : effectiveRole === 'judge'
          ? {
              to: '/app/judging-v2',
              label: locale === 'ar' ? 'قائمة التحكيم' : 'Judging Queue',
              Icon: Award
            }
          : effectiveRole === 'sponsor'
            ? {
                to: '/app/sponsors',
                label: locale === 'ar' ? 'التحليلات' : 'Analytics',
                Icon: BarChart3
              }
            : {
                to: '/app/submissions',
                label: locale === 'ar' ? 'تسليم جديد' : 'New Submission',
                Icon: Plus
              };

  const NavbarActionIcon = navbarAction.Icon;

  const renderSidebarLaunchCard = (mobile = false) => {
    const isAdminRole = effectiveRole === 'admin';
    const isOrganizerRole = effectiveRole === 'organizer';
    const isJudgeRole = effectiveRole === 'judge';

    const cardTitle = isAdminRole
      ? locale === 'ar'
        ? 'مركز القيادة والرقابة'
        : 'Platform Governance Center'
      : isOrganizerRole
        ? locale === 'ar'
          ? 'مقصورة إدارة المنافسات'
          : 'Organizer Operations Hub'
        : isJudgeRole
          ? locale === 'ar'
            ? 'مركز التقييم المستقل'
            : 'Independent Evaluation Center'
          : locale === 'ar'
            ? 'ابتكر بذكاء وأسرع'
            : 'Build Smarter, Achieve More';

    const cardDesc = isAdminRole
      ? locale === 'ar'
        ? 'أدِر صلاحيات الأدوار والفعاليات وصحة النظام وسجلات التدقيق.'
        : 'Govern user roles, platform competitions, runtime health, and audit trails.'
      : isOrganizerRole
        ? locale === 'ar'
          ? 'أدِر الفعاليات، التسجيلات، توزيع المحكمين، ونشر النتائج الرسمية.'
          : 'Manage hackathons, registrations, judge panels, and official rankings.'
        : isJudgeRole
          ? locale === 'ar'
            ? 'راجع المشاريع المسندة وقدّم تقييمات عادلة وموثقة بالأدلة.'
            : 'Review assigned submissions and deliver fair, evidence-based evaluations.'
          : locale === 'ar'
            ? 'انضم للهاكاثون القادم وحوّل أفكارك إلى واقع.'
            : 'Join the next hackathon and turn your ideas into reality.';

    const cardHref = isAdminRole
      ? '/app/admin'
      : isOrganizerRole
        ? '/app/organizer'
        : '/app/discover';

    const cardCtaLabel = isAdminRole
      ? locale === 'ar'
        ? 'فتح لوحة الإدارة'
        : 'Open Admin Console'
      : isOrganizerRole
        ? locale === 'ar'
          ? 'استوديو المنظمين'
          : 'Organizer Studio'
        : locale === 'ar'
          ? 'استكشاف الفعاليات'
          : 'Explore Events';

    return (
      <div className="mx-3 mb-3 rounded-[20px] border border-[#DBEAFE] bg-gradient-to-br from-[#FFFFFF] via-[#EFF6FF] to-[#EDE9FE]/80 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_14px_30px_-14px_rgba(37,99,235,0.20)]">
        <div className="flex items-center gap-2.5">
          <RocketLaunchVisual className="h-14 w-14 shrink-0" />
          <div className="min-w-0">
            <div className="font-display text-xs font-extrabold text-[#0F172A] leading-snug">
              {cardTitle}
            </div>
            <p className="mt-0.5 text-[11px] text-[#64748B] leading-snug">
              {cardDesc}
            </p>
          </div>
        </div>
        <Link
          to={cardHref}
          onClick={mobile ? () => setMobileOpen(false) : undefined}
          className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-3 py-2 text-[11px] font-semibold text-white shadow-[0_8px_20px_-6px_rgba(37,99,235,0.45)] hover:brightness-105 transition-all"
        >
          <span>{cardCtaLabel}</span>
          <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
        </Link>
      </div>
    );
  };

  const renderSidebarProfileFooter = (mobile = false) => (
    <div className="border-t border-[#DBEAFE] p-3 space-y-2 bg-white/55">
      <Link
        to="/app/profile"
        onClick={mobile ? () => setMobileOpen(false) : undefined}
        className="flex items-center gap-3 rounded-2xl border border-[#DBEAFE] bg-white/80 backdrop-blur-md p-2.5 transition-all hover:border-[#3B82F6]/45 shadow-sm"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#38BDF8] via-[#2563EB] to-[#7C3AED] text-xs font-bold text-[#FFFFFF] shadow-sm">
          {avatarInitials}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <p className="text-xs font-bold truncate text-[#0F172A]">
              {displayName}
            </p>
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${roleBadgeClass}`}>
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
        disabled={Boolean(signingOut)}
        onClick={() => void handleSignOut()}
        className={`flex w-full items-center gap-2 rounded-2xl px-3 ${
          mobile ? 'py-2.5 min-h-[44px] text-sm' : 'py-2 text-xs'
        } font-semibold text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A] disabled:opacity-50 transition`}
      >
        <LogOut className="h-4 w-4 shrink-0 text-[#64748B]" />
        <span>{t.nav.signOut}</span>
      </button>
    </div>
  );

  const currentPageLabel = location.pathname.startsWith('/app/hackathons/')
    ? t.sidebar.discover
    : navItems.find((i) =>
        i.end
          ? location.pathname === i.to
          : location.pathname === i.to || location.pathname.startsWith(`${i.to}/`)
      )?.label || t.sidebar.overview;

  return (
    <div className="min-h-screen bg-[#EFF6FF] text-[#0F172A] ml-ambient-canvas flex">
      {/* Desktop Light Glass Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-e border-[#DBEAFE] bg-white/70 backdrop-blur-xl z-20 shadow-[4px_0_32px_-16px_rgba(37,99,235,0.16)]">
        <div className="flex h-16 items-center px-5 border-b border-[#DBEAFE]">
          <Link to="/" className="focus:outline-none">
            <BrandLogo showBadge />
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
                  `group flex items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
                    isActive
                      ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-[#FFFFFF] shadow-[0_12px_24px_-6px_rgba(37,99,235,0.45)]'
                      : 'text-[#64748B] hover:bg-white/85 hover:text-[#0F172A]'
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
                            : 'text-[#3B82F6] group-hover:text-[#7C3AED]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="font-mono text-[11px] font-bold tabular-nums rounded-full px-2 py-0.5 bg-gradient-to-r from-[#7C3AED] to-[#9333EA] text-[#FFFFFF] shadow-sm">
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {renderSidebarLaunchCard(false)}
        {renderSidebarProfileFooter(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/25 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white/92 backdrop-blur-xl border-e border-[#DBEAFE] shadow-2xl">
            <div className="flex h-16 items-center justify-between px-4 border-b border-[#DBEAFE]">
              <BrandLogo showBadge />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-2xl text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A]"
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
                      `group flex items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 min-h-[44px] text-sm font-semibold transition-all ${
                        isActive
                          ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-[#FFFFFF] shadow-[0_12px_24px_-6px_rgba(37,99,235,0.45)]'
                          : 'text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A]'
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
                                : 'text-[#3B82F6] group-hover:text-[#7C3AED]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {typeof item.badge === 'number' && item.badge > 0 && (
                          <span className="font-mono text-xs tabular-nums rounded-full px-2 py-0.5 bg-gradient-to-r from-[#7C3AED] to-[#9333EA] text-[#FFFFFF]">
                            {item.badge}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </nav>
            {renderSidebarLaunchCard(true)}
            {renderSidebarProfileFooter(true)}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:ps-64 flex flex-col min-w-0">
        {/* Neural Crystal Top Navbar */}
        <header className="sticky top-0 z-30 h-16 border-b border-[#DBEAFE] bg-white/70 backdrop-blur-xl px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 shadow-[0_4px_24px_-12px_rgba(37,99,235,0.12)]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#DBEAFE] bg-white/85 text-[#64748B] hover:border-[#3B82F6]/45 hover:bg-[#EFF6FF] shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5 text-[#0F172A]" />
            </button>

            {/* Mobile context title */}
            <span className="md:hidden text-sm font-bold text-[#0F172A] truncate">
              {currentPageLabel}
            </span>

            {/* Pill Search */}
            <form
              onSubmit={handleQuickSearch}
              className="hidden md:flex items-center relative max-w-md w-full"
            >
              <Search className="pointer-events-none absolute start-3.5 h-4 w-4 text-[#3B82F6]" />
              <input
                ref={searchInputRef}
                type="search"
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                placeholder={
                  locale === 'ar'
                    ? 'ابحث في الهاكاثونات، الفرق، الأفكار...'
                    : 'Search hackathons, teams, ideas...'
                }
                aria-label={
                  locale === 'ar'
                    ? 'ابحث في الهاكاثونات والفرق والأفكار'
                    : 'Search hackathons, teams, ideas'
                }
                className="w-full rounded-full border border-[#DBEAFE] bg-white/80 backdrop-blur-md ps-10 pe-14 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:bg-[#FFFFFF] focus:ring-2 focus:ring-[#3B82F6]/20 focus:outline-none shadow-sm transition-all"
              />
              <kbd className="pointer-events-none absolute end-3 hidden sm:inline-flex items-center rounded-full border border-[#DBEAFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#64748B]">
                ⌘K
              </kbd>
            </form>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Bell with badge */}
            <Link
              to="/app/notifications"
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#DBEAFE] bg-white/85 text-[#0F172A] hover:bg-[#EFF6FF] hover:border-[#3B82F6]/45 transition-colors shadow-sm"
              aria-label={t.sidebar.notifications}
            >
              <Bell className="h-4 w-4 text-[#2563EB]" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center font-mono text-[10px] font-bold tabular-nums rounded-full bg-gradient-to-r from-[#7C3AED] to-[#9333EA] text-[#FFFFFF] shadow-sm">
                  {unreadCount}
                </span>
              )}
            </Link>

            {/* Primary Gradient Action Button */}
            <button
              type="button"
              onClick={() => navigate(navbarAction.to)}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-4 py-2 text-xs font-semibold text-white shadow-[0_10px_24px_-6px_rgba(37,99,235,0.45)] hover:brightness-105 whitespace-nowrap shrink-0 transition-all"
            >
              <NavbarActionIcon className="h-3.5 w-3.5 shrink-0" />
              <span>{navbarAction.label}</span>
            </button>

            {/* Bilingual Toggle */}
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#DBEAFE] bg-white/85 px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#EFF6FF] hover:border-[#3B82F6]/45 whitespace-nowrap transition-colors shadow-sm"
            >
              <Globe className="h-3.5 w-3.5 text-[#3B82F6]" />
              <span>{locale === 'en' ? 'العربية' : 'English'}</span>
            </button>

            {/* Avatar Dropdown */}
            <div ref={avatarMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setAvatarMenuOpen((prev) => !prev)}
                aria-expanded={avatarMenuOpen}
                aria-haspopup="menu"
                className="inline-flex h-10 items-center gap-2 rounded-full border border-[#DBEAFE] bg-white/85 ps-1.5 pe-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#EFF6FF] hover:border-[#3B82F6]/45 transition-colors shadow-sm"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#38BDF8] via-[#2563EB] to-[#7C3AED] text-[11px] font-bold text-white">
                  {avatarInitials}
                </span>
                <span className="hidden xl:inline max-w-[120px] truncate">{displayName}</span>
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              </button>

              {avatarMenuOpen && (
                <div
                  role="menu"
                  className="absolute end-0 mt-2 w-60 rounded-[20px] border border-[#DBEAFE] bg-white/95 backdrop-blur-xl p-2 shadow-[0_20px_48px_-16px_rgba(37,99,235,0.28)] z-50 space-y-1"
                >
                  <div className="px-3 py-2 border-b border-[#DBEAFE]">
                    <div className="text-xs font-bold text-[#0F172A] truncate">{displayName}</div>
                    <div className="text-[11px] text-[#64748B] truncate font-mono">{user?.email}</div>
                    <span className={`mt-1.5 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${roleBadgeClass}`}>
                      {formatAccountRole(effectiveRole, locale)}
                    </span>
                  </div>
                  <Link
                    to="/app/profile"
                    role="menuitem"
                    onClick={() => setAvatarMenuOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#EFF6FF] hover:text-[#2563EB] transition-colors"
                  >
                    <UserCircle className="h-4 w-4 text-[#3B82F6]" />
                    <span>{t.sidebar.profile}</span>
                  </Link>
                  <Link
                    to="/app/notifications"
                    role="menuitem"
                    onClick={() => setAvatarMenuOpen(false)}
                    className="flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#EFF6FF] hover:text-[#2563EB] transition-colors"
                  >
                    <span className="flex items-center gap-2">
                      <Bell className="h-4 w-4 text-[#4F46E5]" />
                      <span>{t.sidebar.notifications}</span>
                    </span>
                    {unreadCount > 0 && (
                      <span className="rounded-full bg-[#EDE9FE] px-2 py-0.5 font-mono text-[10px] font-bold text-[#7C3AED]">
                        {unreadCount}
                      </span>
                    )}
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={Boolean(signingOut)}
                    onClick={() => void handleSignOut()}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50 transition-colors"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>{t.nav.signOut}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Neural Crystal Light / Dark Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={theme === 'dark'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#DBEAFE] bg-white/85 text-[#2563EB] hover:bg-[#EFF6FF] hover:border-[#3B82F6]/45 transition-colors shadow-sm"
              aria-label={
                theme === 'dark'
                  ? locale === 'ar'
                    ? 'Toggle theme — التبديل إلى الوضع الفاتح'
                    : 'Toggle theme — Switch to Light Mode'
                  : locale === 'ar'
                    ? 'Toggle theme — التبديل إلى الوضع الداكن'
                    : 'Toggle theme — Switch to Dark Mode'
              }
              title={
                theme === 'dark'
                  ? locale === 'ar'
                    ? 'التبديل إلى الوضع الفاتح (Neural Crystal)'
                    : 'Switch to Neural Crystal Light Mode'
                  : locale === 'ar'
                    ? 'التبديل إلى الوضع الداكن (Neural Crystal)'
                    : 'Switch to Neural Crystal Dark Mode'
              }
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-[#38BDF8]" />
              ) : (
                <Moon className="h-4 w-4 text-[#3B82F6]" />
              )}
            </button>
          </div>
        </header>

        {user && !emailVerified && (
          <div className="mx-3 sm:mx-6 mt-4 rounded-[20px] border border-[#7C3AED]/30 bg-[#EDE9FE]/70 backdrop-blur-md p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <Award className="h-4 w-4 shrink-0 text-[#7C3AED]" />
                <span>{t.auth.verifyBannerTitle}</span>
              </div>
              <p className="text-xs text-[#64748B]">{t.auth.verifyBannerDesc}</p>
              {verifyMsg && <p className="text-xs font-medium text-[#2563EB]">{verifyMsg}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleResend()}
                className="min-h-[44px] sm:min-h-[36px] rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#EFF6FF]"
              >
                {t.auth.resendVerification}
              </button>
              <button
                type="button"
                onClick={() => void reloadUserAndProfile()}
                className="min-h-[44px] sm:min-h-[36px] rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-4 py-1.5 text-xs font-semibold text-[#FFFFFF] hover:brightness-105 shadow-sm"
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
