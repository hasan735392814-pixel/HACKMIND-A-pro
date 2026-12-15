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
  Sparkles,
  X,
  CheckCircle2
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { listPublishedHackathons } from '../services/firebase/firestoreService';
import type { Hackathon } from '../types/domain';
import { BrandLogo } from '../components/common/BrandLogo';
import { SafeImage } from '../components/common/SafeImage';
import { StatusChip } from '../components/common/SaaSUi';
import { formatHackathonMode, formatHackathonStatus } from '../i18n/statusLabels';
import { formatActionableError } from '../utils/registrationResolution';
import { formatTimestampDateTime } from '../utils/timestamps';
import heroWorkspaceImg from '../assets/images/hero_hackmind_workspace_1794769584396.jpg';
import edgeAiWorkstationImg from '../assets/images/hackathon_edge_ai_1794769584219.jpg';
import judgingReviewImg from '../assets/images/hackathon_judging_review_1794769585505.jpg';

const OFFICIAL_HERO_COVER_PNG = '/assets/branding/hackmind_official_cover.png';
const OFFICIAL_HERO_COVER_WEBP = '/assets/branding/hackmind_official_cover.webp';

export function LandingPage() {
  const { user } = useAuth();
  const { locale, dir, t, toggleLocale } = useLanguage();
  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [loadingHackathons, setLoadingHackathons] = useState(true);
  const [hackathonsLoadError, setHackathonsLoadError] = useState('');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [legalModal, setLegalModal] = useState<'docs' | 'privacy' | 'terms' | 'contact' | null>(null);
  const [previewArtworkModal, setPreviewArtworkModal] = useState(false);

  const ArrowIcon = dir === 'rtl' ? ArrowLeft : ArrowRight;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const list = await listPublishedHackathons();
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
  }, [locale]);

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
    <div className="min-h-screen bg-slate-50 text-slate-900 ml-theme-shell dark:bg-[#070B14] dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 ml-theme-shell dark:bg-[#070B14]/90 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <Link to="/" className="whitespace-nowrap shrink-0">
            <BrandLogo />
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#discover" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t.nav.discover}
            </a>
            <a href="#hybrid-ai" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t.nav.architecture}
            </a>
            <a href="#roles" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t.nav.roles}
            </a>
            <a href="#faq" className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t.nav.faq}
            </a>
            <button
              type="button"
              onClick={toggleLocale}
              className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              {locale === 'en' ? 'العربية' : 'English'}
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              to={user ? '/app' : '/auth'}
              className="inline-flex items-center gap-2 rounded-xl ml-theme-gradient bg-indigo-600 px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-white hover:bg-indigo-500 transition-colors whitespace-nowrap shrink-0"
            >
              <span>{user ? t.nav.workspace : t.nav.signIn}</span>
              <ArrowIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative mx-auto max-w-7xl px-4 sm:px-6 pt-10 pb-16 lg:pt-16 lg:pb-20">
        {/* Ambient Atmospheric Neon Glows (Dark Navy / Electric Blue / Purple) */}
        <div className="pointer-events-none absolute -top-16 inset-x-0 h-96 overflow-hidden -z-10">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[360px] bg-gradient-to-b from-blue-600/15 via-purple-600/10 to-transparent blur-3xl opacity-70 dark:opacity-90" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left Column: Value Proposition & CTAs */}
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <div className="inline-flex items-center gap-2 self-start rounded-md border border-indigo-500/20 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>
                {locale === 'ar'
                  ? 'منصة الهاكاثونات التجارية الرائدة · الإصدار الاحترافي'
                  : 'Next-Generation AI Hackathon Platform · Enterprise Edition'}
              </span>
            </div>

            <h1 className="font-display font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.12] text-[clamp(2.25rem,4.2vw,3.6rem)] text-balance">
              {t.landing.heroTitle}
            </h1>

            <p className="text-base sm:text-lg leading-relaxed text-slate-600 dark:text-slate-300 max-w-xl">
              {t.landing.heroSubtitle}
            </p>

            <div className="flex flex-wrap items-center gap-3 sm:gap-4 pt-1">
              <Link
                to={user ? '/app' : '/auth'}
                className="inline-flex items-center justify-center gap-2 rounded-xl ml-theme-gradient bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-3.5 min-h-[48px] text-sm font-semibold text-white shadow-lg shadow-blue-500/25 hover:from-blue-500 hover:to-indigo-500 transition-all whitespace-nowrap"
              >
                <span>{t.landing.heroPrimaryCta}</span>
                <ArrowIcon className="h-4 w-4" />
              </Link>
              <a
                href="#discover"
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white/50 dark:bg-slate-900/40 backdrop-blur px-6 py-3.5 min-h-[48px] text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors whitespace-nowrap"
              >
                {t.landing.heroSecondaryCta}
              </a>
              <button
                type="button"
                onClick={toggleLocale}
                className="md:hidden min-h-[44px] text-xs font-semibold text-indigo-600 dark:text-indigo-400 px-3 py-2"
              >
                {locale === 'en' ? 'التبديل إلى العربية' : 'Switch to English'}
              </button>
            </div>

            {/* Platform Powered-By Indicators */}
            <div className="pt-2 flex flex-wrap items-center gap-3 sm:gap-4 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <Cpu className="h-3.5 w-3.5 text-blue-500" />
                <span>Gemini Nano On-Device AI</span>
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <Cloud className="h-3.5 w-3.5 text-purple-500" />
                <span>Firebase AI Logic</span>
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{locale === 'ar' ? 'تحكيم بشري مستند إلى الأدلة' : 'Evidence-Based Human Judging'}</span>
              </span>
            </div>
          </div>

          {/* Right Column: Official HACKMIND AI PRO Branding Hero Visual */}
          <div className="lg:col-span-6 flex justify-center">
            <div className="relative w-full max-w-2xl rounded-2xl border border-blue-500/30 dark:border-blue-400/25 bg-[#060A14] p-1.5 shadow-[0_0_50px_-15px_rgba(59,130,246,0.35)] dark:shadow-[0_0_60px_-15px_rgba(139,92,246,0.25)] group transition-all duration-300">
              <div className="relative w-full overflow-hidden rounded-xl aspect-[3/2] bg-[#070B14]">
                <SafeImage
                  src={OFFICIAL_HERO_COVER_PNG}
                  webpSrc={OFFICIAL_HERO_COVER_WEBP}
                  alt={
                    locale === 'ar'
                      ? 'الغلاف الرسمي لمنصة HACKMIND AI PRO: منصة هاكاثونات ذكية مدعومة بالذكاء الاصطناعي مع تقنيات Gemini Nano وFirebase وشعار الدماغ والـ H وأدوات إدارة الهاكاثون والتعاون والتحكيم الذكي'
                      : 'Official HACKMIND AI PRO branding artwork: An Intelligent Hackathon Platform powered by Gemini Nano and Firebase, featuring the glowing brain emblem, hackathon management, team collaboration, and smart evaluation.'
                  }
                  fallbackTitle={locale === 'ar' ? 'الهوية البصرية الرسمية لمنصة HACKMIND AI PRO' : 'Official HACKMIND AI PRO Platform Visual'}
                  fallbackSubtitle="Gemini Nano On-Device AI · Firebase AI Logic · Evidence-Based Human Judging"
                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.01]"
                  loading="eager"
                />

                {/* Subtle Bottom Ambient Gradient Scrim */}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#060A14]/90 via-transparent to-transparent" />

                {/* Floating Caption & Fullscreen Trigger */}
                <div className="absolute bottom-3 inset-x-3 sm:bottom-4 sm:inset-x-4 flex items-center justify-between gap-2 rounded-xl bg-slate-950/80 backdrop-blur-md border border-white/10 px-3.5 py-2 text-xs text-slate-200">
                  <div className="flex items-center gap-2 truncate">
                    <Sparkles className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                    <span className="font-semibold text-white truncate">
                      {locale === 'ar' ? 'الهوية البصرية الرسمية · HACKMIND AI PRO' : 'Official Brand Visual · HACKMIND AI PRO'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewArtworkModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600/40 hover:bg-blue-600/70 border border-blue-400/30 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-white transition-colors shrink-0"
                    aria-label={locale === 'ar' ? 'تكبير الغلاف الرسمي' : 'View full-size cover artwork'}
                  >
                    <Maximize2 className="h-3 w-3" />
                    <span>{locale === 'ar' ? 'تكبير' : 'View'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 4 Core Pillars Strip */}
        <div className="mt-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/70 ml-theme-card ml-theme-card dark:bg-[#0B1120]/70 backdrop-blur p-4 transition-all hover:border-blue-500/40 dark:hover:border-blue-400/40 group">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 group-hover:scale-105 transition-transform">
                <Rocket className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {locale === 'ar' ? 'إدارة الهاكاثونات المتكاملة' : 'Competition Management'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {locale === 'ar' ? 'مسارات ذكية ومعايير وجداول مخصصة' : 'Tracks, timelines & weighted rubrics'}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/70 ml-theme-card ml-theme-card dark:bg-[#0B1120]/70 backdrop-blur p-4 transition-all hover:border-indigo-500/40 dark:hover:border-indigo-400/40 group">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 group-hover:scale-105 transition-transform">
                <Users className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {locale === 'ar' ? 'التعاون وتكوين الفرق' : 'Team Collaboration'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {locale === 'ar' ? 'مطابقة ذكية قائمة على المهارات والأدوار' : 'Skill matching & role complementarity'}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/70 ml-theme-card ml-theme-card dark:bg-[#0B1120]/70 backdrop-blur p-4 transition-all hover:border-purple-500/40 dark:hover:border-purple-400/40 group">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 group-hover:scale-105 transition-transform">
                <Code2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {locale === 'ar' ? 'التطوير بالذكاء الهجين' : 'Hybrid AI Development'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {locale === 'ar' ? 'مرشد هجين على الجهاز وعبر السحابة' : 'Local Gemini Nano & Cloud AI Mentor'}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/70 ml-theme-card ml-theme-card dark:bg-[#0B1120]/70 backdrop-blur p-4 transition-all hover:border-amber-500/40 dark:hover:border-amber-400/40 group">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 group-hover:scale-105 transition-transform">
                <Trophy className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {locale === 'ar' ? 'التحكيم المستند للأدلة' : 'Evidence-Based Judging'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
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
        className="border-y border-slate-200 dark:border-slate-800/80 bg-white ml-theme-card dark:bg-[#0B1120] py-16 lg:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-5">
              <div className="h-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 min-h-[260px]">
                <SafeImage
                  src={edgeAiWorkstationImg}
                  alt={locale === 'ar' ? 'محطة عمل الذكاء الاصطناعي الهجين' : 'Hybrid AI compute workstation'}
                  fallbackTitle={locale === 'ar' ? 'محطة عمل الذكاء الطرفي' : 'Edge AI Compute Workstation'}
                  fallbackSubtitle={locale === 'ar' ? 'استدلال محلي وسحابي هجين' : 'Hybrid On-Device & Cloud Compute'}
                  fallbackIcon={<Cpu className="h-5 w-5" />}
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {t.landing.hybridSectionTitle}
              </h2>
              <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                {t.landing.hybridSectionDesc}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 bg-slate-50 ml-theme-shell dark:bg-[#070B14]">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Cpu className="h-4 w-4 text-emerald-500" />
                    <span>{locale === 'ar' ? 'استدلال فوري على الجهاز' : 'On-Device Gemini Nano'}</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {locale === 'ar'
                      ? 'تشغيل المهام السريعة وصياغة الأفكار ومطابقة المهارات محلياً عبر Chrome Prompt API وGemini Nano دون نقل البيانات خارج جهاز المستخدم وبسرعة استجابة فائقة.'
                      : 'Instant, zero-latency inference for ideation, pitch drafts, and skill compatibility directly on compatible browsers with total data privacy and zero cloud transfer.'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 bg-slate-50 ml-theme-shell dark:bg-[#070B14]">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Cloud className="h-4 w-4 text-blue-500" />
                    <span>{locale === 'ar' ? 'الاستدلال السحابي المتعمق' : 'Cloud Firebase AI Logic'}</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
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

      {/* Roles & Workflow */}
      <section id="roles" className="mx-auto max-w-7xl px-4 sm:px-6 py-16 lg:py-24">
        <div className="max-w-2xl mb-10">
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t.landing.rolesTitle}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {rolesList.map((role) => (
            <div
              key={role.num}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-6"
            >
              <div className="font-mono text-xs text-blue-600 dark:text-blue-400 mb-2 tabular-nums">
                {role.num}
              </div>
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                {role.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {role.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Published Hackathons Preview (Real Firestore Only) */}
      <section
        id="discover"
        className="border-t border-slate-200 dark:border-slate-800/80 bg-white ml-theme-card dark:bg-[#0B1120] py-16 lg:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {t.landing.discoveryPreviewTitle}
              </h2>
            </div>
            <Link
              to="/app/discover"
              className="text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              {locale === 'ar' ? 'فتح الدليل الكامل' : 'Open full directory'}
            </Link>
          </div>

          {loadingHackathons ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-48 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/50 animate-pulse"
                />
              ))}
            </div>
          ) : hackathonsLoadError ? (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-red-700 dark:text-red-300">
                {locale === 'ar'
                  ? 'تعذر تحميل الهاكاثونات المنشورة من Firestore.'
                  : 'Unable to load published hackathons from Firestore.'}
              </p>
              <p className="text-xs font-mono break-all text-red-700/90 dark:text-red-300/90 max-w-2xl mx-auto">
                {hackathonsLoadError}
              </p>
            </div>
          ) : hackathons.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 ml-theme-shell dark:bg-[#070B14] p-8 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-xl mx-auto">
                {t.landing.discoveryPreviewEmpty}
              </p>
              <Link
                to={user ? '/app/organizer' : '/auth'}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                {locale === 'ar' ? 'إنشاء هاكاثون الآن' : 'Create a Hackathon'}
              </Link>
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
                    className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-slate-50 ml-theme-shell dark:bg-[#070B14] p-6 flex flex-col justify-between space-y-4 transition-all hover:border-indigo-500/40 dark:hover:border-indigo-400/30 hover:shadow-sm"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <StatusChip tone="accent">{formatHackathonMode(h.mode, locale)}</StatusChip>
                        <StatusChip tone="success">{formatHackathonStatus(h.status, locale)}</StatusChip>
                      </div>

                      {formattedDeadline && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            {locale === 'ar' ? 'الموعد النهائي للتسليم:' : 'Submission Deadline:'}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-indigo-600 dark:text-indigo-400 font-medium">
                            {formattedDeadline}
                          </span>
                        </div>
                      )}

                      <h3 className="mt-3 font-display text-lg font-semibold text-slate-900 dark:text-white">
                        {displayTitle}
                      </h3>
                      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 line-clamp-3">
                        {displayTagline}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
                      <span className="text-slate-500 dark:text-slate-400 truncate">
                        {locale === 'ar' ? `المنظّم: ${organizerDisplay}` : `Organizer: ${organizerDisplay}`}
                      </span>
                      <Link
                        to={user ? `/app/hackathons/${h.id}` : '/auth'}
                        className="inline-flex items-center min-h-[44px] px-3 py-1.5 rounded-lg font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors whitespace-nowrap"
                      >
                        {locale === 'ar' ? 'التفاصيل والتسجيل' : 'View & Register'}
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
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              {locale === 'ar'
                ? 'تحكيم قائم على الأدلة بسلطة بشرية حاسمة'
                : 'Evidence-Based Judging with Absolute Human Authority'}
            </h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-300">
              {locale === 'ar'
                ? 'يفحص مساعد التحكيم الذكي وصف المشاريع ومستودعات الأكواد ومخرجاتها ليفصل بوضوح بين الأدلة المتحققة والادعاءات غير الموثقة. ويتولى المحكمون المستقلون التقييم وفق معايير موزونة متعددة الأبعاد، مع كشف تباين التقديرات وتطبيق حوكمة صارمة لمنع أي تضارب في المصالح دون أي استبدال للرأي البشري.'
                : 'Our AI Judge Assistant audits project deliverables, code repositories, and architectural assets to systematically separate verified evidence from unverified claims. Experienced human judges independently score projects across multi-dimensional weighted rubrics, supported by spread detection and strict conflict-of-interest governance.'}
            </p>
          </div>
          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 h-full min-h-[240px]">
              <SafeImage
                src={judgingReviewImg}
                alt={locale === 'ar' ? 'لجنة التحكيم تفحص بنية المشروع' : 'Judging panel inspecting project architecture'}
                fallbackTitle={locale === 'ar' ? 'مراجعة لجنة التحكيم وفحص الأدلة' : 'Evidence-Based Judging Review'}
                fallbackSubtitle={locale === 'ar' ? 'تقييم مستقل ومعايير موزونة موثقة' : 'Independent Rubrics & Evidence Verification'}
                className="h-full w-full object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="border-t border-slate-200 dark:border-slate-800/80 py-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white mb-8">
            {t.landing.faqTitle}
          </h2>
          <div className="space-y-3">
            {faqs.map((item, i) => (
              <div
                key={item.q}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120]"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(openFaq === i ? null : i)}
                  className="w-full min-h-[52px] px-5 py-4 text-start flex items-center justify-between gap-4 text-sm font-semibold text-slate-900 dark:text-white"
                >
                  <span>{item.q}</span>
                  {openFaq === i ? (
                     <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                  )}
                </button>
                {openFaq === i && (
                  <div className="px-5 pb-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {item.a}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800/80 py-10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 flex flex-wrap items-center justify-between gap-6 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-4">
            <BrandLogo />
            <span>© {new Date().getFullYear()} HACKMIND AI PRO · MIT License</span>
          </div>
          <div className="flex flex-wrap items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => setLegalModal('docs')}
              className="min-h-[44px] px-3 py-2 rounded-lg hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/50 transition-colors"
            >
              {t.landing.footerDocs}
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('privacy')}
              className="min-h-[44px] px-3 py-2 rounded-lg hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/50 transition-colors"
            >
              {t.landing.footerPrivacy}
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('terms')}
              className="min-h-[44px] px-3 py-2 rounded-lg hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/50 transition-colors"
            >
              {t.landing.footerTerms}
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('contact')}
              className="min-h-[44px] px-3 py-2 rounded-lg hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/50 transition-colors"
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
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-6 space-y-4 shadow-2xl"
          >
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {modalTitle}
            </h3>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {legalModal === 'privacy' &&
                (locale === 'ar'
                  ? 'تفصل HACKMIND AI PRO البيانات الشخصية في المسار المحمي /users/{uid}/private/info، وتفرض التحقق من البريد الإلكتروني وتدعم App Check، وتشترط موافقة المستخدم الصريحة قبل إرسال بيانات المشروع إلى Gemini السحابي.'
                  : 'HACKMIND AI PRO separates PII in /users/{uid}/private/info, enforces verified Firebase Authentication and App Check support, and requires explicit user consent before routing project inputs to Cloud Gemini.')}
              {legalModal === 'docs' &&
                (locale === 'ar'
                  ? 'تتوفر ملفات التوثيق المعماري وإعداد Firebase والذكاء الهجين وقواعد الأمان والاختبارات في جذر المستودع (README.md, ARCHITECTURE.md, FIREBASE_SETUP.md, HYBRID_AI_SETUP.md, SECURITY.md, TESTING.md).'
                  : 'Architecture, Firebase setup, Hybrid AI verification, Security rules, and Testing documentation are included in the repository root (README.md, ARCHITECTURE.md, HYBRID_AI_SETUP.md, SECURITY.md, TESTING.md).')}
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
                className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-white hover:bg-indigo-500 transition-colors"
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
          aria-label={locale === 'ar' ? 'معاينة الغلاف الرسمي لمنصة HACKMIND AI PRO' : 'Official HACKMIND AI PRO Cover Artwork Preview'}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/85 backdrop-blur-sm sm:p-6"
          onClick={() => setPreviewArtworkModal(false)}
        >
          <div
            className="relative max-w-4xl w-full max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-indigo-500/30 bg-[#060A14] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 px-1 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <BrandLogo iconSize={24} />
                <span className="text-xs text-slate-400">
                  {locale === 'ar' ? 'الهوية البصرية الرسمية' : 'Official Visual Identity'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewArtworkModal(false)}
                className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                aria-label={t.common.close}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="relative mt-3 w-full aspect-[3/2] overflow-hidden rounded-xl bg-slate-950">
              <SafeImage
                src={OFFICIAL_HERO_COVER_PNG}
                webpSrc={OFFICIAL_HERO_COVER_WEBP}
                alt={
                  locale === 'ar'
                    ? 'الغلاف الرسمي لمنصة HACKMIND AI PRO: منصة هاكاثونات ذكية مدعومة بالذكاء الاصطناعي مع تقنيات Gemini Nano وFirebase وشعار الدماغ والـ H وأدوات إدارة الهاكاثون والتعاون والتحكيم الذكي'
                    : 'Official HACKMIND AI PRO branding artwork: An Intelligent Hackathon Platform powered by Gemini Nano and Firebase, featuring the glowing brain emblem, hackathon management, team collaboration, and smart evaluation.'
                }
                fallbackTitle={locale === 'ar' ? 'الهوية البصرية الرسمية لمنصة HACKMIND AI PRO' : 'Official HACKMIND AI PRO Platform Visual'}
                fallbackSubtitle="Gemini Nano On-Device AI · Firebase AI Logic · Evidence-Based Human Judging"
                className="h-full w-full object-contain"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-400">
              <span>HACKMIND AI PRO · Innovate · Collaborate · Build Smarter</span>
              <span className="font-mono text-[11px] text-slate-500">1536 × 1024 · WebP / PNG</span>
              <img src={heroWorkspaceImg} alt="" className="hidden" aria-hidden="true" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
