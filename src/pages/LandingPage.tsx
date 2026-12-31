import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Cloud,
  ArrowRight,
  ArrowLeft,
  Rocket,
  Users,
  Code2,
  Trophy,
  Maximize2,
  Play,
  Sparkles,
  X,
  CheckCircle2,
  ShieldCheck,
  Globe2,
  Moon,
  Sun
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { useBackOverlay } from '../services/navigation/backNavigation';
import { resolveCreateHackathonTarget } from '../utils/navigationAccess';
import { listPublishedHackathons } from '../services/firebase/firestoreService';
import type { Hackathon } from '../types/domain';
import { BrandLogo } from '../components/common/BrandLogo';
import { BTN_PRIMARY_CLS, CARD_CLS, StatusChip } from '../components/common/SaaSUi';
import {
  EvidenceAuditCrystalVisual,
  HolographicBrainVisual,
  HybridAINodeVisual,
  RocketLaunchVisual
} from '../components/dashboard/MidnightAuroraVisuals';
import { formatHackathonMode, formatHackathonStatus } from '../i18n/statusLabels';
import { formatActionableError } from '../utils/registrationResolution';
import { formatTimestampDateTime } from '../utils/timestamps';

export function LandingPage() {
  const { user, profile, isAdmin } = useAuth();
  const { locale, dir, t, toggleLocale } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [loadingHackathons, setLoadingHackathons] = useState(true);
  const [hackathonsLoadError, setHackathonsLoadError] = useState('');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [legalModal, setLegalModal] = useState<'docs' | 'privacy' | 'terms' | 'contact' | null>(null);
  const [previewArtworkModal, setPreviewArtworkModal] = useState(false);

  useBackOverlay(Boolean(legalModal), () => setLegalModal(null));
  useBackOverlay(previewArtworkModal, () => setPreviewArtworkModal(false));

  const createHackathonTarget = resolveCreateHackathonTarget({
    isAuthenticated: Boolean(user),
    isAdmin,
    approvedRole: profile?.approvedRole
  });

  const ArrowIcon = dir === 'rtl' ? ArrowLeft : ArrowRight;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const list = await listPublishedHackathons(6);
        if (!active) return;
        setHackathons(list.slice(0, 6));
        setHackathonsLoadError('');
      } catch (err) {
        if (!active) return;
        setHackathons([]);
        setHackathonsLoadError(
          formatActionableError(err, 'Unable to load published hackathons.')
        );
      } finally {
        if (active) setLoadingHackathons(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const faqs =
    locale === 'ar'
      ? [
          {
            q: 'كيف تعمل معمارية الذكاء الاصطناعي الهجين في HACKMIND AI PRO؟',
            a: 'تعتمد المنصة على معمارية متقدمة عبر Firebase AI Logic؛ حيث تُنفذ المهام السريعة وصياغة الأفكار الفورية محلياً على جهاز المستخدم عبر Chrome Prompt API وGemini Nano دون نقل البيانات، بينما تُحال التحليلات العميقة وفحص الأدلة المعقدة إلى نماذج Gemini في السحابة مع عزل أمني صارم وتوثيق معتمد لمصدر كل استدلال.'
          },
          {
            q: 'هل يحل الذكاء الاصطناعي محل لجان التحكيم البشرية؟',
            a: 'قطعاً لا. يقتصر دور مساعد التحكيم الذكي على فحص مخرجات المشاريع وتدقيق الروابط البرمجية وفصل الأدلة الملموسة عن الادعاءات غير الموثقة لتوفير الوقت للمحكمين. بينما يحتفظ المحكمون البشريون بكامل السلطة المستقلة في رصد الدرجات وإقرار الترتيب النهائي وفق معايير موزونة وحوكمة تمنع تضارب المصالح.'
          },
          {
            q: 'كيف تدعم المنصة المستخدمين عبر مختلف الأجهزة والهواتف الذكية؟',
            a: 'صُممت HACKMIND AI PRO لتكون متجاوبة بالكامل وعالية الأداء عبر جميع متصفحات الويب الحديثة على أجهزة سطح المكتب والهواتف الذكية. على الحواسيب المتوافقة، يُمكن تفعيل Gemini Nano للاستدلال فائق السرعة على الجهاز، بينما تعمل الهواتف الذكية وسائر المتصفحات بسلاسة عبر الاستدلال السحابي المؤمّن في Firebase AI Logic دون الحاجة لأي إعداد يدوي.'
          },
          {
            q: 'كيف تضمن المنصة خصوصية وأمان بيانات المشاريع والفرق؟',
            a: 'تُطبق المنصة قواعد أمان Firestore مشددة تفصل بيانات الهوية الشخصية (PII) في مسارات خاصة، وتعزل مساحات عمل الفرق وتسليماتهم لتقتصر على الأعضاء المصرح لهم والمحكمين المعينين. كما تتطلب أي عملية استدلال سحابي موافقة صريحة من المستخدم مع الامتثال الصارم لحوكمة البيانات.'
          }
        ]
      : [
          {
            q: 'How does the Hybrid AI architecture operate in HACKMIND AI PRO?',
            a: 'HACKMIND AI PRO uses an intelligent dual-tier pipeline orchestrated through Firebase AI Logic. Lightweight single-turn tasks like ideation, pitch drafts, and skill matching execute locally via Gemini Nano and the Chrome Prompt API with zero cloud latency and total privacy. Complex tasks like multi-track curriculum generation and repository audits route securely to Google Gemini cloud models with verified inference-source reporting.'
          },
          {
            q: 'Does AI replace human judges in scoring competitions?',
            a: 'Never. The AI Judge Assistant operates strictly as an objective auditor: it inspects repository structures, checks live deliverables, and highlights unverified team claims vs. concrete evidence. Experienced human judges retain absolute authority, independently scoring projects across weighted rubrics under strict conflict-of-interest governance.'
          },
          {
            q: 'How does the platform support mobile and desktop environments?',
            a: 'HACKMIND AI PRO delivers an enterprise-grade responsive experience across all modern mobile and desktop browsers. While local on-device inference leverages desktop Chrome environments with Gemini Nano, mobile devices and other browsers seamlessly utilize secure cloud inference via Firebase AI Logic without requiring manual configuration.'
          },
          {
            q: 'How is intellectual property and project data protected?',
            a: 'Private participant PII is strictly isolated in protected Firestore subcollections. Workspace data and unsubmitted drafts remain completely confidential to authorized team members and assigned judges. Any cloud-based AI reasoning requires explicit user consent, ensuring complete transparency and enterprise-level data isolation.'
          }
        ];

  const rolesList =
    locale === 'ar'
      ? [
          {
            num: '01',
            title: 'منظمو الهاكاثونات',
            desc: 'إطلاق وإدارة الهاكاثونات المتكاملة، صياغة المسارات والمعايير الموزونة بمساعدة الذكاء الاصطناعي، اعتماد المشاركين وإدارة التسجيلات، تعيين لجان التحكيم، ونشر النتائج المعتمدة.'
          },
          {
            num: '02',
            title: 'المبتكرون والمشاركون',
            desc: 'استكشاف المنافسات الرائدة، تكوين الفرق المتكاملة عبر المطابقة الذكية للمهارات، تطوير الحلول مع المرشد الذكي الهجين، وتسليم المشاريع الموثقة بالأدلة.'
          },
          {
            num: '03',
            title: 'المحكمون الخبراء',
            desc: 'فحص مستودعات المشاريع ومخرجاتها الفعلية، الاستعانة بمساعد التحكيم الذكي لفصل الأدلة الملموسة عن الادعاءات، وإدخال التقييمات المستقلة بنزاهة وشفافية.'
          },
          {
            num: '04',
            title: 'الرعاة والشركاء',
            desc: 'متابعة مؤشرات الأداء الحية، رصد الإقبال على المسارات والتقنيات المدعومة، وتقييم الأثر الابتكاري من خلال تقارير تحليلية شاملة تحمي خصوصية المشاركين.'
          }
        ]
      : [
          {
            num: '01',
            title: 'Hackathon Organizers',
            desc: 'Configure competition tracks, timelines, and multi-dimensional weighted rubrics with AI assistance; manage participant registrations; assign qualified judges; and publish verified leaderboards.'
          },
          {
            num: '02',
            title: 'Builders & Participants',
            desc: 'Discover tier-one competitions, build balanced teams through smart skill-matching, accelerate MVP architecture with the Hybrid AI Mentor, and submit verified deliverables.'
          },
          {
            num: '03',
            title: 'Competition Judges',
            desc: 'Audit project deliverables and repository architecture; leverage AI assistance to isolate concrete evidence from unverified claims; and submit independent scores with strict conflict-of-interest controls.'
          },
          {
            num: '04',
            title: 'Sponsors & Partners',
            desc: 'Access aggregate competition analytics, observe technology adoption curves across sponsored tracks, and measure innovation ROI through privacy-preserving dashboards.'
          }
        ];

  const modalTitle =
    legalModal === 'docs'
      ? t.landing.footerDocs
      : legalModal === 'privacy'
        ? t.landing.footerPrivacy
        : legalModal === 'terms'
          ? t.landing.footerTerms
          : t.landing.footerContact;

  return (
    <div className="min-h-screen bg-[#EFF6FF] text-[#0F172A] ml-ambient-canvas">
      {/* Neural Crystal Frosted Header */}
      <header className="sticky top-0 z-40 border-b border-[#DBEAFE] bg-white/70 backdrop-blur-xl">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <Link to="/" className="whitespace-nowrap shrink-0">
            <BrandLogo showBadge />
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#64748B]">
            <a href="#discover" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">
              {t.nav.discover}
            </a>
            <a href="#hybrid-ai" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">
              {t.nav.architecture}
            </a>
            <a href="#roles" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">
              {t.nav.roles}
            </a>
            <a href="#faq" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">
              {t.nav.faq}
            </a>
            <button
              type="button"
              onClick={toggleLocale}
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            >
              {locale === 'en' ? 'العربية' : 'English'}
            </button>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={theme === 'dark'}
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
                    ? 'الوضع الفاتح Neural Crystal'
                    : 'Neural Crystal Light Mode'
                  : locale === 'ar'
                    ? 'الوضع الداكن Neural Crystal'
                    : 'Neural Crystal Dark Mode'
              }
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#DBEAFE] bg-white/85 text-[#2563EB] hover:bg-[#EFF6FF] hover:border-[#3B82F6]/45 transition-colors shadow-sm"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-[#38BDF8]" />
              ) : (
                <Moon className="h-4 w-4 text-[#3B82F6]" />
              )}
            </button>
            <Link
              to={user ? '/app' : '/auth'}
              className={BTN_PRIMARY_CLS}
            >
              <span>{user ? t.nav.workspace : t.nav.signIn}</span>
              <ArrowIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative mx-auto max-w-7xl px-4 sm:px-6 pt-10 pb-16 lg:pt-16 lg:pb-20">
        <div className="pointer-events-none absolute -top-16 inset-x-0 h-[420px] overflow-hidden -z-10">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[920px] h-[380px] bg-gradient-to-b from-[#38BDF8]/18 via-[#4F46E5]/12 to-transparent blur-3xl opacity-95" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <div className="inline-flex items-center gap-2 self-start rounded-full border border-[#3B82F6]/30 bg-white/80 backdrop-blur-md px-3.5 py-1.5 text-xs font-semibold text-[#2563EB] shadow-[0_6px_16px_-8px_rgba(37,99,235,0.28)]">
              <Sparkles className="h-3.5 w-3.5 text-[#7C3AED] shrink-0" />
              <span>
                {locale === 'ar'
                  ? 'HACKMIND AI PRO · Neural Crystal — ابنِ · تعاون · ابتكر'
                  : 'HACKMIND AI PRO · Neural Crystal — Build • Collaborate • Innovate'}
              </span>
            </div>

            <h1 className="font-display font-extrabold tracking-tight text-[#0F172A] leading-[1.12] text-[clamp(2.2rem,4.2vw,3.55rem)] text-balance">
              {t.landing.heroTitle}
            </h1>

            <p className="text-base sm:text-lg leading-relaxed text-[#64748B] max-w-xl">
              {t.landing.heroSubtitle}
            </p>

            <div className="flex flex-wrap items-center gap-3 sm:gap-4 pt-1">
              <Link
                to={user ? '/app' : '/auth'}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-6 py-3.5 min-h-[48px] text-sm font-semibold text-[#FFFFFF] shadow-[0_12px_28px_-6px_rgba(37,99,235,0.45)] hover:brightness-105 transition-all whitespace-nowrap"
              >
                <span>{t.landing.heroPrimaryCta}</span>
                <ArrowIcon className="h-4 w-4" />
              </Link>
              <a
                href="#discover"
                className="inline-flex items-center justify-center gap-2 rounded-full border border-[#DBEAFE] bg-white/80 backdrop-blur-md px-6 py-3.5 min-h-[48px] text-sm font-semibold text-[#0F172A] hover:border-[#3B82F6]/45 hover:bg-white transition-all whitespace-nowrap shadow-sm"
              >
                <Play className="h-4 w-4 text-[#2563EB] shrink-0" />
                <span>{t.landing.heroSecondaryCta}</span>
              </a>
              <button
                type="button"
                onClick={toggleLocale}
                className="md:hidden min-h-[44px] text-xs font-semibold text-[#2563EB] px-3 py-2"
              >
                {locale === 'en' ? 'التبديل إلى العربية' : 'Switch to English'}
              </button>
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-3 sm:gap-4 text-xs text-[#64748B]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
                <Cpu className="h-3.5 w-3.5 text-[#3B82F6]" />
                <span>Gemini Nano On-Device AI</span>
              </span>
              <span aria-hidden="true" className="text-[#64748B]">·</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
                <Cloud className="h-3.5 w-3.5 text-[#7C3AED]" />
                <span>Firebase AI Logic</span>
              </span>
              <span aria-hidden="true" className="text-[#64748B]">·</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>{locale === 'ar' ? 'تحكيم بشري مستند إلى الأدلة' : 'Evidence-Based Human Judging'}</span>
              </span>
            </div>
          </div>

          <div className="lg:col-span-6 flex justify-center">
            <div className="relative w-full max-w-2xl rounded-[20px] border border-[#DBEAFE] bg-white/70 p-2 backdrop-blur-xl shadow-[0_24px_60px_-20px_rgba(37,99,235,0.24)] group transition-all duration-300">
              <div className="relative w-full overflow-hidden rounded-[16px] aspect-[3/2] nc-hero-stage flex flex-col justify-between p-4 sm:p-5">
                <div className="relative z-20 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="nc-glass-pill inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-[#0F172A]">
                      <Cpu className="h-3.5 w-3.5 text-[#3B82F6]" />
                      <span>{locale === 'ar' ? 'ذكاء اصطناعي هجين' : 'AI Powered'}</span>
                    </span>
                    <span className="nc-glass-pill inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-[#2563EB]">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#2563EB]" />
                      <span>{locale === 'ar' ? 'حوكمة وأمان' : 'Secure & Reliable'}</span>
                    </span>
                  </div>
                  <span className="nc-glass-pill hidden sm:inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-[#7C3AED]">
                    <Globe2 className="h-3.5 w-3.5 text-[#7C3AED]" />
                    <span>{locale === 'ar' ? 'ابنِ · تعاون · ابتكر' : 'Build • Collaborate • Innovate'}</span>
                  </span>
                </div>

                <div className="relative z-10 flex-1 flex items-center justify-center my-1">
                  <HolographicBrainVisual className="w-full max-w-[380px] h-[220px] sm:h-[250px]" />
                </div>

                <div className="relative z-20 flex items-center justify-between gap-2 rounded-2xl bg-white/85 backdrop-blur-md border border-[#DBEAFE] px-3.5 py-2 text-xs text-[#0F172A] shadow-sm">
                  <div className="flex items-center gap-2 truncate">
                    <Sparkles className="h-3.5 w-3.5 text-[#3B82F6] shrink-0" />
                    <span className="font-semibold text-[#0F172A] truncate">
                      {locale === 'ar'
                        ? 'الهوية البصرية Neural Crystal · HACKMIND AI PRO'
                        : 'Neural Crystal Identity · HACKMIND AI PRO'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewArtworkModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white hover:bg-[#EFF6FF] border border-[#DBEAFE] hover:border-[#3B82F6]/45 px-3 py-1.5 min-h-[36px] text-[11px] font-semibold text-[#0F172A] transition-colors shrink-0"
                    aria-label={locale === 'ar' ? 'تكبير العرض البصري الرسمي' : 'View full-size platform showcase'}
                  >
                    <Maximize2 className="h-3 w-3 text-[#2563EB]" />
                    <span>{locale === 'ar' ? 'تكبير' : 'View'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 4 Core Pillars Strip */}
        <div className="mt-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className={`${CARD_CLS} nc-card-lift p-4 group`}>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-[#EFF6FF] text-[#3B82F6] group-hover:scale-105 transition-transform">
                <Rocket className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-[#0F172A]">
                  {locale === 'ar' ? 'إدارة الهاكاثونات المتكاملة' : 'Competition Management'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {locale === 'ar' ? 'مسارات ذكية ومعايير وجداول مخصصة' : 'Tracks, timelines & weighted rubrics'}
                </p>
              </div>
            </div>
          </div>

          <div className={`${CARD_CLS} nc-card-lift p-4 group`}>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-[#EFF6FF] text-[#2563EB] group-hover:scale-105 transition-transform">
                <Users className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-[#0F172A]">
                  {locale === 'ar' ? 'التعاون وتكوين الفرق' : 'Team Collaboration'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {locale === 'ar' ? 'مطابقة ذكية قائمة على المهارات والأدوار' : 'Skill matching & role complementarity'}
                </p>
              </div>
            </div>
          </div>

          <div className={`${CARD_CLS} nc-card-lift p-4 group`}>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-[#EEF2FF] text-[#4F46E5] group-hover:scale-105 transition-transform">
                <Code2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-[#0F172A]">
                  {locale === 'ar' ? 'التطوير بالذكاء الهجين' : 'Hybrid AI Development'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {locale === 'ar' ? 'مرشد هجين على الجهاز وعبر السحابة' : 'Local Gemini Nano & Cloud AI Mentor'}
                </p>
              </div>
            </div>
          </div>

          <div className={`${CARD_CLS} nc-card-lift p-4 group`}>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-[#EDE9FE] text-[#7C3AED] group-hover:scale-105 transition-transform">
                <Trophy className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-[#0F172A]">
                  {locale === 'ar' ? 'التحكيم المستند للأدلة' : 'Evidence-Based Judging'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {locale === 'ar' ? 'فصل الأدلة عن الادعاءات وسلطة بشرية' : 'Evidence audit & human authority'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Hybrid AI Architecture Section */}
      <section
        id="hybrid-ai"
        className="border-y border-[#DBEAFE] bg-white/55 backdrop-blur-md py-16 lg:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-5">
              <div className="h-full overflow-hidden rounded-[20px] border border-[#DBEAFE] bg-white/80 min-h-[260px] shadow-[0_20px_44px_-20px_rgba(37,99,235,0.2)]">
                <HybridAINodeVisual className="h-full w-full" />
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
                {t.landing.hybridSectionTitle}
              </h2>
              <p className="text-base text-[#64748B] leading-relaxed">
                {t.landing.hybridSectionDesc}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className={`${CARD_CLS} nc-card-lift p-5`}>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                    <Cpu className="h-4 w-4 text-[#3B82F6]" />
                    <span>{locale === 'ar' ? 'استدلال فوري على الجهاز' : 'On-Device Gemini Nano'}</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
                    {locale === 'ar'
                      ? 'تشغيل المهام السريعة وصياغة الأفكار ومطابقة المهارات محلياً عبر Chrome Prompt API وGemini Nano دون نقل البيانات خارج جهاز المستخدم وبسرعة استجابة فائقة.'
                      : 'Instant, zero-latency inference for ideation, pitch drafts, and skill compatibility directly on compatible browsers with total data privacy and zero cloud transfer.'}
                  </p>
                </div>

                <div className={`${CARD_CLS} nc-card-lift p-5`}>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                    <Cloud className="h-4 w-4 text-[#7C3AED]" />
                    <span>{locale === 'ar' ? 'الاستدلال السحابي المتعمق' : 'Cloud Firebase AI Logic'}</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
                    {locale === 'ar'
                      ? 'معالجة الخطط الشاملة، هيكلة معايير التحكيم المعقدة، والتحقق المنهجي من مخرجات المشاريع ومستودعاتها عبر نماذج Gemini المتقدمة في السحابة مع عزل أمني صارم.'
                      : 'Deep analytical roadmapping, complex rubric formulation, and multi-file evidence audits powered by Google Gemini models with verified source reporting and enterprise security.'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Roles & Collaborative Workspace */}
      <section id="roles" className="mx-auto max-w-7xl px-4 sm:px-6 py-16 lg:py-24 space-y-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-6 space-y-4">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
              {t.landing.rolesTitle}
            </h2>
            <p className="text-sm sm:text-base text-[#64748B] leading-relaxed">
              {locale === 'ar'
                ? 'صُممت مساحات العمل لتخدم جميع الأدوار بصلاحيات معزولة ومسارات واضحة من الفكرة وحتى إعلان النتائج.'
                : 'Purpose-built role workspaces with isolated permissions guiding teams from ideation to verified leaderboard publication.'}
            </p>
          </div>
          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-[20px] border border-[#DBEAFE] bg-white/80 h-56 sm:h-64 shadow-[0_20px_44px_-20px_rgba(37,99,235,0.2)] flex items-center justify-center p-6 bg-gradient-to-br from-[#EFF6FF] via-[#FFFFFF] to-[#EDE9FE]/70">
              <div className="flex items-center gap-6">
                <RocketLaunchVisual className="w-28 h-28 shrink-0" />
                <div className="space-y-2">
                  <span className="inline-flex items-center rounded-full bg-gradient-to-r from-[#2563EB] to-[#7C3AED] px-3 py-1 text-[11px] font-bold text-white">
                    {locale === 'ar' ? 'منظومة تعاون متكاملة' : 'Role-Scoped Collaboration'}
                  </span>
                  <div className="font-display text-lg font-bold text-[#0F172A]">
                    {locale === 'ar' ? 'ابنِ · تعاون · ابتكر' : 'Build • Collaborate • Innovate'}
                  </div>
                  <p className="text-xs text-[#64748B]">
                    {locale === 'ar'
                      ? 'صلاحيات دقيقة للمنظمين والمشاركين والمحكمين والرعاة.'
                      : 'Strict workspace isolation for Organizers, Builders, Judges & Sponsors.'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {rolesList.map((role) => (
            <div
              key={role.num}
              className={`${CARD_CLS} nc-card-lift p-6`}
            >
              <div className="font-mono text-xs font-semibold text-[#2563EB] mb-2 tabular-nums">
                {role.num}
              </div>
              <h3 className="font-display text-lg font-semibold text-[#0F172A]">
                {role.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#64748B]">
                {role.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Published Hackathons Preview (Real Firestore Only) */}
      <section
        id="discover"
        className="border-t border-[#DBEAFE] bg-white/55 backdrop-blur-md py-16 lg:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
                {t.landing.discoveryPreviewTitle}
              </h2>
            </div>
            <Link
              to="/app/discover"
              className="text-sm font-semibold text-[#2563EB] hover:text-[#7C3AED] hover:underline whitespace-nowrap transition-colors"
            >
              {locale === 'ar' ? 'فتح الدليل الكامل' : 'Open full directory'}
            </Link>
          </div>

          {loadingHackathons ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-48 rounded-[20px] border border-[#DBEAFE] bg-white/70 animate-pulse"
                />
              ))}
            </div>
          ) : hackathonsLoadError ? (
            <div className="rounded-[20px] border border-rose-200 bg-rose-50 p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-rose-700">
                {locale === 'ar'
                  ? 'تعذر تحميل الهاكاثونات المنشورة من Firestore.'
                  : 'Unable to load published hackathons from Firestore.'}
              </p>
              <p className="text-xs font-mono break-all text-rose-700/90 max-w-2xl mx-auto">
                {hackathonsLoadError}
              </p>
            </div>
          ) : hackathons.length === 0 ? (
            <div className={`${CARD_CLS} p-8 text-center space-y-3`}>
              <p className="text-sm text-[#64748B] max-w-xl mx-auto">
                {t.landing.discoveryPreviewEmpty}
              </p>
              {createHackathonTarget.kind === 'request_access' ? (
                <div className="space-y-2.5 pt-1">
                  <p className="text-xs text-[#64748B] max-w-md mx-auto">
                    {locale === 'ar'
                      ? 'إنشاء الهاكاثونات متاح لحسابات المنظمين والمسؤولين المعتمدين فقط. يمكنك طلب ترقية صلاحيتك إلى Organizer من صفحة الملف الشخصي.'
                      : 'Creating hackathons is reserved for approved Organizers and Admins. You can request Organizer access from your Profile page.'}
                  </p>
                  <Link
                    to={createHackathonTarget.to}
                    className={`mt-1 ${BTN_PRIMARY_CLS}`}
                  >
                    {locale === 'ar' ? 'طلب صلاحية منظّم' : 'Request Organizer Access'}
                  </Link>
                </div>
              ) : (
                <Link
                  to={createHackathonTarget.to}
                  className={`mt-4 ${BTN_PRIMARY_CLS}`}
                >
                  {locale === 'ar' ? 'إنشاء هاكاثون الآن' : 'Create a Hackathon'}
                </Link>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {hackathons.map((h) => {
                const rawTitle = h.title || '';
                const displayTitle =
                  rawTitle
                    .replace(/^Proposed:\s*/i, '')
                    .replace(/\(Proposed\)/gi, '')
                    .trim() ||
                  (locale === 'ar'
                    ? 'هاكاثون الذكاء الاصطناعي العالمي 2026'
                    : 'Global AI Innovation Hackathon 2026');

                const rawTagline = h.tagline || h.description || '';
                const displayTagline = rawTagline
                  .replace(/^Proposed:\s*/gi, '')
                  .replace(/\(Proposed\)/gi, '')
                  .replace(/\[Proposed Schedule & Guidelines[^\]]*\]\n?/gi, '')
                  .trim();

                const rawOrganizer = h.organizerName?.trim();
                const organizerDisplay =
                  !rawOrganizer || rawOrganizer.toLowerCase() === 'organizer'
                    ? locale === 'ar'
                      ? 'منظّم معتمد'
                      : 'Verified Organizer'
                    : rawOrganizer;

                const formattedDeadline = h.submissionDeadline
                  ? formatTimestampDateTime(h.submissionDeadline, locale)
                  : '';

                return (
                  <div
                    key={h.id}
                    className={`${CARD_CLS} nc-card-lift p-6 flex flex-col justify-between space-y-4`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                        <StatusChip tone="accent">{formatHackathonMode(h.mode, locale)}</StatusChip>
                        <StatusChip tone="success">{formatHackathonStatus(h.status, locale)}</StatusChip>
                      </div>

                      {formattedDeadline && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-[#64748B]">
                          <span className="font-semibold text-[#0F172A]">
                            {locale === 'ar' ? 'الموعد النهائي للتسليم:' : 'Submission Deadline:'}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-[#2563EB] font-medium">
                            {formattedDeadline}
                          </span>
                        </div>
                      )}

                      <h3 className="mt-3 font-display text-lg font-semibold text-[#0F172A]">
                        {displayTitle}
                      </h3>
                      <p className="mt-2 text-sm text-[#64748B] line-clamp-3">
                        {displayTagline}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-[#DBEAFE] flex items-center justify-between gap-3 text-xs">
                      <span className="text-[#64748B] truncate">
                        {locale === 'ar' ? `المنظّم: ${organizerDisplay}` : `Organizer: ${organizerDisplay}`}
                      </span>
                      <Link
                        to={
                          h.resultsPublished
                            ? `/hackathons/${h.id}/winners`
                            : user
                              ? `/app/hackathons/${h.id}`
                              : '/auth'
                        }
                        className="inline-flex items-center min-h-[44px] px-3.5 py-1.5 rounded-full font-semibold text-[#0F172A] bg-white/85 border border-[#DBEAFE] hover:border-[#3B82F6]/45 hover:bg-[#EFF6FF] transition-colors whitespace-nowrap"
                      >
                        {h.resultsPublished
                          ? locale === 'ar'
                            ? 'النتائج والفائزون'
                            : 'Official Winners'
                          : locale === 'ar'
                            ? 'التفاصيل والتسجيل'
                            : 'View & Register'}
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Evidence-Based Judging Preview */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-16 lg:py-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-4">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
              {locale === 'ar'
                ? 'تحكيم قائم على الأدلة بسلطة بشرية حاسمة'
                : 'Evidence-Based Judging with Absolute Human Authority'}
            </h2>
            <p className="text-sm sm:text-base leading-relaxed text-[#64748B]">
              {locale === 'ar'
                ? 'يفحص مساعد التحكيم الذكي وصف المشاريع ومستودعات الأكواد ومخرجاتها ليفصل بوضوح بين الأدلة المتحققة والادعاءات غير الموثقة. ويتولى المحكمون المستقلون التقييم وفق معايير موزونة متعددة الأبعاد، مع كشف تباين التقديرات وتطبيق حوكمة صارمة لمنع أي تضارب في المصالح دون أي استبدال للرأي البشري.'
                : 'Our AI Judge Assistant audits project deliverables, code repositories, and architectural assets to systematically separate verified evidence from unverified claims. Experienced human judges independently score projects across multi-dimensional weighted rubrics, supported by spread detection and strict conflict-of-interest governance.'}
            </p>
          </div>
          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-[20px] border border-[#DBEAFE] bg-white/80 h-full min-h-[240px] shadow-[0_20px_44px_-20px_rgba(79,70,229,0.2)]">
              <EvidenceAuditCrystalVisual className="h-full w-full" />
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="border-t border-[#DBEAFE] py-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <h2 className="font-display text-2xl font-bold text-[#0F172A] mb-8">
            {t.landing.faqTitle}
          </h2>
          <div className="space-y-3">
            {faqs.map((item, i) => (
              <div
                key={item.q}
                className={`${CARD_CLS} overflow-hidden`}
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(openFaq === i ? null : i)}
                  className="w-full min-h-[52px] px-5 py-4 text-start flex items-center justify-between gap-4 text-sm font-semibold text-[#0F172A]"
                >
                  <span>{item.q}</span>
                  {openFaq === i ? (
                    <ChevronUp className="h-4 w-4 shrink-0 text-[#2563EB]" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-[#64748B]" />
                  )}
                </button>
                {openFaq === i && (
                  <div className="px-5 pb-4 text-sm leading-relaxed text-[#64748B]">
                    {item.a}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#DBEAFE] py-10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 flex flex-wrap items-center justify-between gap-6 text-xs text-[#64748B]">
          <div className="flex items-center gap-4">
            <BrandLogo />
            <span>© {new Date().getFullYear()} HACKMIND AI PRO · Build • Collaborate • Innovate</span>
          </div>
          <div className="flex flex-wrap items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => setLegalModal('docs')}
              className="min-h-[44px] px-3 py-2 rounded-full hover:text-[#0F172A] hover:bg-white/80 transition-colors"
            >
              {t.landing.footerDocs}
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('privacy')}
              className="min-h-[44px] px-3 py-2 rounded-full hover:text-[#0F172A] hover:bg-white/80 transition-colors"
            >
              {t.landing.footerPrivacy}
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('terms')}
              className="min-h-[44px] px-3 py-2 rounded-full hover:text-[#0F172A] hover:bg-white/80 transition-colors"
            >
              {t.landing.footerTerms}
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('contact')}
              className="min-h-[44px] px-3 py-2 rounded-full hover:text-[#0F172A] hover:bg-white/80 transition-colors"
            >
              {t.landing.footerContact}
            </button>
          </div>
        </div>
      </footer>

      {legalModal && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLegalModal(null)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F172A]/25 backdrop-blur-sm sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`${CARD_CLS} max-w-lg w-full max-h-[92dvh] overflow-y-auto rounded-t-[20px] sm:rounded-[20px] p-6 space-y-4 shadow-2xl bg-white/95`}
          >
            <h3 className="font-display text-lg font-bold text-[#0F172A]">
              {modalTitle}
            </h3>
            <p className="text-sm leading-relaxed text-[#64748B]">
              {legalModal === 'privacy' &&
                (locale === 'ar'
                  ? 'تفصل HACKMIND AI PRO البيانات الشخصية في المسار المحمي /users/{uid}/private/info، وتفرض التحقق من البريد الإلكتروني وتدعم App Check، وتشترط موافقة المستخدم الصريحة قبل إرسال بيانات المشروع إلى Gemini السحابي.'
                  : 'HACKMIND AI PRO separates PII in /users/{uid}/private/info, enforces verified Firebase Authentication and App Check support, and requires explicit user consent before routing project inputs to Cloud Gemini.')}
              {legalModal === 'docs' &&
                (locale === 'ar'
                  ? 'تتوفر ملفات التوثيق المعماري وإعداد Firebase والذكاء الهجين وقواعد الأمان والاختبارات في جذر المستودع (README.md, ARCHITECTURE.md, FIREBASE_SETUP.md, HYBRID_AI_SETUP.md, SECURITY.md, TESTING.md).'
                  : 'Architecture, Firebase setup, Hybrid AI verification, Security rules, and Testing documentation are included in the repository root (README.md, ARCHITECTURE.md, FIREBASE_SETUP.md, HYBRID_AI_SETUP.md, SECURITY.md, TESTING.md).')}
              {legalModal === 'terms' &&
                (locale === 'ar'
                  ? 'برمجيات مفتوحة المصدر موزعة بموجب رخصة MIT. يحتفظ منظمو الهاكاثونات والمحكمون بالمسؤولية الكاملة عن قوانين المنافسة وقرارات التقييم النهائية.'
                  : 'Open-source software distributed under the MIT License. Organizers and judges remain accountable for competition rules and final evaluation decisions.')}
              {legalModal === 'contact' &&
                (locale === 'ar'
                  ? 'لدعم المنافسات أو الإفصاح الأمني أو اعتماد أدوار المنظمين، تواصل مع مسؤول المنصة أو افتح تذكرة في مستودع المشروع.'
                  : 'For competition support, security disclosures, or organizer onboarding, open an issue in the HACKMIND AI PRO repository or contact the platform administrator.')}
            </p>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className={BTN_PRIMARY_CLS}
              >
                {t.common.close}
              </button>
            </div>
          </div>
        </div>
      )}

      {previewArtworkModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={locale === 'ar' ? 'معاينة الهوية البصرية Neural Crystal لمنصة HACKMIND AI PRO' : 'Official HACKMIND AI PRO Neural Crystal Showcase'}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F172A]/25 backdrop-blur-sm sm:p-6"
          onClick={() => setPreviewArtworkModal(false)}
        >
          <div
            className="relative max-w-4xl w-full max-h-[92dvh] overflow-y-auto rounded-t-[20px] sm:rounded-[20px] border border-[#DBEAFE] bg-white/95 backdrop-blur-xl p-4 sm:p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 px-1 border-b border-[#DBEAFE]">
              <div className="flex items-center gap-2">
                <BrandLogo iconSize={24} />
                <span className="text-xs text-[#64748B]">
                  {locale === 'ar' ? 'الهوية البصرية الرسمية · Neural Crystal' : 'Official Visual Identity · Neural Crystal'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewArtworkModal(false)}
                className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full text-[#64748B] hover:text-[#0F172A] hover:bg-[#EFF6FF] transition-colors"
                aria-label={t.common.close}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="relative mt-4 w-full overflow-hidden rounded-[20px] nc-hero-stage border border-[#DBEAFE] p-6 sm:p-10 flex flex-col items-center justify-center">
              <HolographicBrainVisual className="w-full max-w-[460px] h-[280px] sm:h-[320px]" showBadgeChips isAr={locale === 'ar'} />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#64748B]">
              <span>HACKMIND AI PRO — Neural Crystal · Build • Collaborate • Innovate</span>
              <span className="font-mono text-[11px] text-[#2563EB]">SVG Vector Stage · Lossless Retina</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
