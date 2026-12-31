import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Check,
  Printer,
  Search,
  Share2,
  ShieldCheck,
  Trophy
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { getHackathonById, getHackathonResults } from '../services/firebase/firestoreService';
import type { Hackathon, HackathonResults, RankedSubmissionResult } from '../types/domain';
import { parseMetadataList } from '../utils/hackathonDisplay';
import { formatTimestampDateTime } from '../utils/timestamps';
import { formatActionableError } from '../utils/registrationResolution';
import { BrandLogo } from '../components/common/BrandLogo';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  EmptyStateCard,
  INPUT_CLS,
  SELECT_CLS,
  StatusChip
} from '../components/common/SaaSUi';

export function PublicWinnersPage() {
  const { hackathonId } = useParams<{ hackathonId: string }>();
  const { user } = useAuth();
  const { locale, dir, toggleLocale } = useLanguage();
  const isRtl = locale === 'ar';
  const BackArrow = dir === 'rtl' ? ArrowRight : ArrowLeft;

  const [hackathon, setHackathon] = useState<Hackathon | null>(null);
  const [results, setResults] = useState<HackathonResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedTrack, setSelectedTrack] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const fetchWinnersData = useCallback(async () => {
    if (!hackathonId) {
      return {
        hackathon: null as Hackathon | null,
        results: null as HackathonResults | null,
        errorMsg: ''
      };
    }

    try {
      const h = await getHackathonById(hackathonId);
      if (!h) {
        return { hackathon: null, results: null, errorMsg: '' };
      }

      // Strictly refuse to fetch or display unpublished/draft results on the public winners page.
      if (!h.resultsPublished) {
        return { hackathon: h, results: null, errorMsg: '' };
      }

      const res = await getHackathonResults(h.id);
      if (!res || res.published !== true) {
        return { hackathon: h, results: null, errorMsg: '' };
      }
      return { hackathon: h, results: res, errorMsg: '' };
    } catch (err) {
      return {
        hackathon: null,
        results: null,
        errorMsg: formatActionableError(
          err,
          isRtl
            ? 'تعذر تحميل النتائج الرسمية لهذا الهاكاثون.'
            : 'Unable to load official results for this hackathon.'
        )
      };
    }
  }, [hackathonId, isRtl]);

  const loadWinners = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    const data = await fetchWinnersData();
    setHackathon(data.hackathon);
    setResults(data.results);
    setErrorMsg(data.errorMsg);
    setLoading(false);
  }, [fetchWinnersData]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const data = await fetchWinnersData();
      if (!active) return;
      setHackathon(data.hackathon);
      setResults(data.results);
      setErrorMsg(data.errorMsg);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [fetchWinnersData]);

  const allRankings = useMemo<RankedSubmissionResult[]>(() => {
    if (!hackathon?.resultsPublished || !results?.published) return [];
    const raw =
      Array.isArray(results.rankings) && results.rankings.length > 0
        ? results.rankings
        : results.topRankings || [];
    return [...raw].sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (b.normalizedScore !== a.normalizedScore) return b.normalizedScore - a.normalizedScore;
      return a.submissionId.localeCompare(b.submissionId);
    });
  }, [hackathon?.resultsPublished, results]);

  const tracks = useMemo(() => {
    const set = new Set<string>();
    for (const entry of allRankings) {
      if (entry.track?.trim()) {
        set.add(entry.track.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allRankings]);

  const filteredRankings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRankings.filter((entry) => {
      if (selectedTrack !== 'all' && (entry.track || '').trim() !== selectedTrack) {
        return false;
      }
      if (!q) return true;
      return (
        entry.projectTitle.toLowerCase().includes(q) ||
        entry.teamName.toLowerCase().includes(q) ||
        (entry.track || '').toLowerCase().includes(q)
      );
    });
  }, [allRankings, searchQuery, selectedTrack]);

  const podiumEntries = useMemo(() => {
    return filteredRankings.slice(0, 3);
  }, [filteredRankings]);

  const parsedPrizes = useMemo(() => parseMetadataList(hackathon?.prizes), [hackathon?.prizes]);
  const publishedAtLabel = results?.publishedAt
    ? formatTimestampDateTime(results.publishedAt, locale, '')
    : '';

  const handleCopyShareLink = async () => {
    try {
      if (typeof window !== 'undefined' && navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(window.location.href);
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2500);
      }
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const handlePrintSummary = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <div dir={dir} className="min-h-screen bg-[#EFF6FF] ml-ambient-canvas text-[#0F172A]">
      {/* Top public bar (hidden when printing) */}
      <header className="print:hidden sticky top-0 z-30 border-b border-[#DBEAFE] bg-white/80 backdrop-blur-xl">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link to="/" className="shrink-0">
              <BrandLogo />
            </Link>
            <Link
              to={user && hackathonId ? `/app/hackathons/${hackathonId}` : '/'}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] hover:underline"
            >
              <BackArrow className="h-3.5 w-3.5" />
              <span>
                {user
                  ? isRtl
                    ? 'العودة لتفاصيل الهاكاثون'
                    : 'Back to Hackathon Details'
                  : isRtl
                    ? 'الصفحة الرئيسية'
                    : 'Home'}
              </span>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLocale}
              className="rounded-full border border-[#DBEAFE] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#EFF6FF] transition"
            >
              {isRtl ? 'EN' : 'العربية'}
            </button>
            {allRankings.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopyShareLink()}
                  className={BTN_SECONDARY_CLS}
                >
                  {copiedLink ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Share2 className="h-3.5 w-3.5 text-[#2563EB]" />
                  )}
                  <span>
                    {copiedLink
                      ? isRtl
                        ? 'تم النسخ'
                        : 'Link Copied'
                      : isRtl
                        ? 'مشاركة'
                        : 'Share'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintSummary}
                  className={BTN_PRIMARY_CLS}
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{isRtl ? 'طباعة الملخص' : 'Print Summary'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-10 space-y-6">
        {loading ? (
          <div className={`${CARD_CLS} p-8 text-center text-sm text-[#64748B]`}>
            {isRtl ? 'جارٍ تحميل النتائج الرسمية...' : 'Loading official results...'}
          </div>
        ) : errorMsg ? (
          <EmptyStateCard
            icon={<ShieldCheck className="h-5 w-5" />}
            title={isRtl ? 'تعذر عرض صفحة الفائزين' : 'Unable to Display Winners Page'}
            description={errorMsg}
            action={
              <button type="button" onClick={() => void loadWinners()} className={BTN_PRIMARY_CLS}>
                {isRtl ? 'إعادة المحاولة' : 'Retry'}
              </button>
            }
          />
        ) : !hackathon ? (
          <EmptyStateCard
            icon={<Trophy className="h-5 w-5" />}
            title={isRtl ? 'الهاكاثون غير متاح للعرض العام' : 'Hackathon Not Publicly Available'}
            description={
              isRtl
                ? 'قد يكون الرابط غير صحيح أو أن الفعالية لا تزال مسودة خاصة بالمنظمين.'
                : 'The link may be invalid or this competition is still a private draft.'
            }
            action={
              <Link to="/" className={BTN_PRIMARY_CLS}>
                {isRtl ? 'العودة للرئيسية' : 'Return Home'}
              </Link>
            }
          />
        ) : !hackathon.resultsPublished || !results || results.published !== true ? (
          <EmptyStateCard
            icon={<ShieldCheck className="h-5 w-5" />}
            title={
              isRtl
                ? 'لم تُنشر النتائج الرسمية بعد'
                : 'Official Results Have Not Been Published Yet'
            }
            description={
              isRtl
                ? `تظل التقييمات الأولية للهاكاثون "${hackathon.title}" خاصة حتى يتم اعتمادها ونشرها رسمياً من المنظّم.`
                : `Preliminary judging records for "${hackathon.title}" remain private until approved and published officially by the organizer.`
            }
            action={
              <Link to={user ? `/app/hackathons/${hackathon.id}` : '/'} className={BTN_SECONDARY_CLS}>
                {isRtl ? 'العودة للفعالية' : 'Back to Event'}
              </Link>
            }
          />
        ) : (
          <>
            {/* Official Hero Banner */}
            <section className={`${CARD_CLS} p-6 sm:p-8 space-y-5`}>
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip tone="success">
                  <ShieldCheck className="h-3.5 w-3.5 inline me-1" />
                  {isRtl ? 'نتائج رسمية معتمدة ومنشورة' : 'Official Published Results'}
                </StatusChip>
                <StatusChip tone="accent">
                  {hackathon.status === 'completed'
                    ? isRtl
                      ? 'أرشيف مكتمل'
                      : 'Completed Archive'
                    : isRtl
                      ? 'نتائج معلنة'
                      : 'Results Published'}
                </StatusChip>
                {publishedAtLabel && (
                  <span className="text-xs text-[#64748B] font-mono">
                    {isRtl ? `تاريخ النشر: ${publishedAtLabel}` : `Published: ${publishedAtLabel}`}
                  </span>
                )}
              </div>

              <div className="space-y-2">
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
                  {hackathon.title}
                </h1>
                <p className="text-sm text-[#475569]">
                  {isRtl
                    ? `تنظيم: ${hackathon.organizerName} · ${hackathon.startDate || '—'} → ${hackathon.endDate || '—'}`
                    : `Organized by ${hackathon.organizerName} · ${hackathon.startDate || '—'} → ${hackathon.endDate || '—'}`}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-[#DBEAFE]">
                <div className="rounded-2xl border border-[#DBEAFE] bg-[#F8FAFC] p-3.5">
                  <div className="text-[11px] font-medium text-[#64748B]">
                    {isRtl ? 'المشاريع المصنفة' : 'Ranked Projects'}
                  </div>
                  <div className="mt-1 font-display text-xl font-bold text-[#0F172A] tabular-nums">
                    {allRankings.length}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#DBEAFE] bg-[#F8FAFC] p-3.5">
                  <div className="text-[11px] font-medium text-[#64748B]">
                    {isRtl ? 'المسارات المشمولة' : 'Tracks Represented'}
                  </div>
                  <div className="mt-1 font-display text-xl font-bold text-[#0F172A] tabular-nums">
                    {Math.max(1, tracks.length)}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#DBEAFE] bg-[#F8FAFC] p-3.5">
                  <div className="text-[11px] font-medium text-[#64748B]">
                    {isRtl ? 'بصمة النزاهة (SHA-256)' : 'Integrity Hash (SHA-256)'}
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-[#2563EB] break-all">
                    {results.integrityHash
                      ? `${results.integrityHash.slice(0, 20)}…`
                      : isRtl
                        ? 'مُوثّق عبر الخادم'
                        : 'Server-Verified'}
                  </div>
                </div>
              </div>
            </section>

            {/* Filter Controls */}
            {allRankings.length > 0 && (
              <section className={`print:hidden ${CARD_CLS} p-4 flex flex-col sm:flex-row gap-3`}>
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#3B82F6]" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isRtl
                        ? 'ابحث باسم المشروع أو الفريق أو المسار...'
                        : 'Search by project, team, or track...'
                    }
                    className={`${INPUT_CLS} w-full ps-9`}
                  />
                </div>
                {tracks.length > 1 && (
                  <select
                    aria-label={isRtl ? 'تصفية حسب المسار' : 'Filter by track'}
                    value={selectedTrack}
                    onChange={(e) => setSelectedTrack(e.target.value)}
                    className={`${SELECT_CLS} sm:w-64`}
                  >
                    <option value="all">{isRtl ? 'كل المسارات (الترتيب العام)' : 'All Tracks (Overall)'}</option>
                    {tracks.map((tr) => (
                      <option key={tr} value={tr}>
                        {tr}
                      </option>
                    ))}
                  </select>
                )}
              </section>
            )}

            {/* Podium Showcase */}
            {podiumEntries.length > 0 && (
              <section aria-label={isRtl ? 'منصة التتويج' : 'Winner Podium'} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {podiumEntries.map((entry, idx) => {
                  const displayPosition = selectedTrack === 'all' ? entry.rank : idx + 1;
                  const medalClasses =
                    idx === 0
                      ? 'border-amber-300 bg-gradient-to-br from-amber-50 via-white to-[#EFF6FF]'
                      : idx === 1
                        ? 'border-slate-300 bg-gradient-to-br from-slate-50 via-white to-[#EFF6FF]'
                        : 'border-orange-200 bg-gradient-to-br from-orange-50/70 via-white to-[#EFF6FF]';
                  const associatedPrize =
                    selectedTrack === 'all' && parsedPrizes[idx] ? parsedPrizes[idx] : null;
                  return (
                    <article
                      key={entry.submissionId}
                      className={`rounded-[20px] border ${medalClasses} p-5 shadow-[0_12px_30px_-18px_rgba(37,99,235,0.22)] space-y-3`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 border border-[#DBEAFE] px-3 py-1 font-mono text-xs font-bold text-[#2563EB]">
                          <Trophy className="h-3.5 w-3.5 text-[#4F46E5]" />
                          <span>
                            {selectedTrack === 'all'
                              ? `#${displayPosition}`
                              : isRtl
                                ? `المركز #${displayPosition} بالمسار`
                                : `Track #${displayPosition}`}
                          </span>
                        </span>
                        <span className="font-mono text-sm font-bold text-[#0F172A] tabular-nums">
                          {entry.normalizedScore.toFixed(2)}
                        </span>
                      </div>

                      <div>
                        <h2 className="font-display text-lg font-bold text-[#0F172A] break-words">
                          {entry.projectTitle}
                        </h2>
                        <p className="text-xs font-medium text-[#475569] mt-0.5">
                          {entry.teamName} · {entry.track || (isRtl ? 'عام' : 'General')}
                        </p>
                      </div>

                      <div className="pt-2 border-t border-[#DBEAFE]/80 text-[11px] text-[#64748B] flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {isRtl
                            ? `متوسط الدرجات: ${entry.averageScore.toFixed(2)}`
                            : `Raw Avg: ${entry.averageScore.toFixed(2)}`}
                        </span>
                        <span>
                          {isRtl ? `${entry.judgeCount} محكم` : `${entry.judgeCount} judge(s)`}
                        </span>
                      </div>

                      {associatedPrize && (
                        <div className="rounded-xl border border-[#DBEAFE] bg-white/80 px-3 py-2 text-[11px] text-[#334155] flex items-start gap-1.5">
                          <Award className="h-3.5 w-3.5 text-[#4F46E5] shrink-0 mt-0.5" />
                          <span>{associatedPrize.text}</span>
                        </div>
                      )}
                    </article>
                  );
                })}
              </section>
            )}

            {/* Complete Official Leaderboard Table */}
            <section className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    {selectedTrack === 'all'
                      ? isRtl
                        ? 'الترتيب الرسمي الكامل'
                        : 'Complete Official Rankings'
                      : isRtl
                        ? `ترتيب مسار: ${selectedTrack}`
                        : `Track Rankings: ${selectedTrack}`}
                  </h2>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {isRtl
                      ? 'تم الاحتساب عبر الخادم الموثوق باستخدام التطبيع المعياري للتحكيم وكسر التعادل الحتمي.'
                      : 'Computed server-side using normalized fair judging and deterministic tie-breaking.'}
                  </p>
                </div>
                <span className="font-mono text-xs text-[#64748B] tabular-nums">
                  {filteredRankings.length} / {allRankings.length}
                </span>
              </div>

              {filteredRankings.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#64748B]">
                  {isRtl ? 'لا توجد مشاريع مطابقة لخيارات التصفية.' : 'No ranked submissions match your filters.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#DBEAFE] text-[#64748B]">
                        <th className="py-2.5 text-start w-20">
                          {selectedTrack === 'all'
                            ? isRtl
                              ? 'الترتيب'
                              : 'Rank'
                            : isRtl
                              ? 'بالمسار / عام'
                              : 'Track / All'}
                        </th>
                        <th className="py-2.5 text-start">{isRtl ? 'المشروع' : 'Project'}</th>
                        <th className="py-2.5 text-start hidden sm:table-cell">
                          {isRtl ? 'الفريق' : 'Team'}
                        </th>
                        <th className="py-2.5 text-start hidden md:table-cell">
                          {isRtl ? 'المسار' : 'Track'}
                        </th>
                        <th className="py-2.5 text-end">{isRtl ? 'المعيارية' : 'Normalized'}</th>
                        <th className="py-2.5 text-end hidden sm:table-cell">
                          {isRtl ? 'المتوسط' : 'Raw Avg'}
                        </th>
                        <th className="py-2.5 text-end hidden md:table-cell">
                          {isRtl ? 'المحكمون' : 'Judges'}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRankings.map((entry, idx) => (
                        <tr
                          key={entry.submissionId}
                          className="border-b border-[#DBEAFE] last:border-b-0"
                        >
                          <td className="py-3 font-mono font-bold text-[#2563EB] tabular-nums">
                            {selectedTrack === 'all' ? `#${entry.rank}` : `#${idx + 1} / #${entry.rank}`}
                          </td>
                          <td className="py-3">
                            <div className="font-semibold text-[#0F172A]">{entry.projectTitle}</div>
                            <div className="text-[11px] text-[#64748B] sm:hidden">
                              {entry.teamName} · {entry.track || (isRtl ? 'عام' : 'General')}
                            </div>
                          </td>
                          <td className="py-3 hidden sm:table-cell text-[#475569]">{entry.teamName}</td>
                          <td className="py-3 hidden md:table-cell text-[#475569]">
                            {entry.track || (isRtl ? 'عام' : 'General')}
                          </td>
                          <td className="py-3 text-end font-mono font-bold text-[#2563EB] tabular-nums">
                            {entry.normalizedScore.toFixed(2)}
                          </td>
                          <td className="py-3 text-end hidden sm:table-cell font-mono text-[#475569] tabular-nums">
                            {entry.averageScore.toFixed(2)}
                          </td>
                          <td className="py-3 text-end hidden md:table-cell font-mono text-[#64748B] tabular-nums">
                            {entry.judgeCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Prizes & Audit Metadata */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {parsedPrizes.length > 0 && (
                <div className={`${CARD_CLS} p-5 sm:p-6 space-y-3`}>
                  <h3 className="font-display text-sm font-bold text-[#0F172A] flex items-center gap-2">
                    <Award className="h-4 w-4 text-[#4F46E5]" />
                    <span>{isRtl ? 'الجوائز والتكريم المعلنة' : 'Announced Prizes & Awards'}</span>
                  </h3>
                  <ul className="space-y-2 text-xs text-[#334155]">
                    {parsedPrizes.map((p, idx) => (
                      <li
                        key={`${p.text}-${idx}`}
                        className="rounded-xl border border-[#DBEAFE] bg-[#F8FAFC] px-3.5 py-2.5 flex items-start gap-2"
                      >
                        <Trophy className="h-3.5 w-3.5 text-[#4F46E5] shrink-0 mt-0.5" />
                        <span>{p.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className={`${CARD_CLS} p-5 sm:p-6 space-y-3`}>
                <h3 className="font-display text-sm font-bold text-[#0F172A] flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#2563EB]" />
                  <span>{isRtl ? 'بيانات التحقق والنزاهة' : 'Verification & Integrity Record'}</span>
                </h3>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#64748B]">{isRtl ? 'طريقة الاحتساب' : 'Computation Method'}</dt>
                    <dd className="font-mono text-[#0F172A] text-end">
                      {results.computationMethod || 'fair_judging_v2_z_panel'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#64748B]">{isRtl ? 'نسخة المعايير' : 'Rubric Version'}</dt>
                    <dd className="font-mono text-[#0F172A] tabular-nums">
                      v{results.rubricVersion ?? hackathon.rubricVersion ?? 1}
                    </dd>
                  </div>
                  {results.integrityHash && (
                    <div className="pt-2 border-t border-[#DBEAFE]">
                      <dt className="text-[#64748B] mb-1">
                        {isRtl ? 'بصمة SHA-256 الكاملة' : 'Full SHA-256 Integrity Hash'}
                      </dt>
                      <dd className="font-mono text-[11px] break-all rounded-xl bg-[#F8FAFC] border border-[#DBEAFE] p-2.5 text-[#1E3A8A]">
                        {results.integrityHash}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
