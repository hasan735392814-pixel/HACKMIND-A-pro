import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Trophy } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  listPublishedHackathons,
  listPublishedResults,
  listSponsorRecords,
  saveSponsorRecord
} from '../services/firebase/firestoreService';
import type { Hackathon, HackathonResults, SponsorRecord } from '../types/domain';
import { isValidHttpUrl } from '../utils/validation';
import { formatActionableError } from '../utils/registrationResolution';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  EmptyStateCard,
  INPUT_CLS,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatSponsorStatus, formatSponsorTier } from '../i18n/statusLabels';

export function SponsorAnalyticsPage() {
  const { user, emailVerified } = useAuth();
  const { locale, t } = useLanguage();
  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [results, setResults] = useState<HackathonResults[]>([]);
  const [sponsors, setSponsors] = useState<SponsorRecord[]>([]);

  const [editingSponsorId, setEditingSponsorId] = useState<string | null>(null);
  const [hackathonId, setHackathonId] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const fetchAnalyticsData = useCallback(async () => {
    if (!user) return null;
    const [hacks, res, spns] = await Promise.all([
      listPublishedHackathons().catch(() => []),
      listPublishedResults().catch(() => []),
      listSponsorRecords(user.uid).catch(() => [])
    ]);
    return { hacks, res, spns };
  }, [user]);

  const applyAnalyticsData = useCallback(
    (data: NonNullable<Awaited<ReturnType<typeof fetchAnalyticsData>>>) => {
      setHackathons(data.hacks);
      setResults(data.res);
      setSponsors(data.spns);
      if (data.hacks.length > 0) {
        setHackathonId((prev) => prev || data.hacks[0].id);
      }
    },
    []
  );

  const loadAnalytics = useCallback(async () => {
    const data = await fetchAnalyticsData();
    if (data) applyAnalyticsData(data);
  }, [applyAnalyticsData, fetchAnalyticsData]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const data = await fetchAnalyticsData();
      if (!active || !data) return;
      applyAnalyticsData(data);
    })();
    return () => {
      active = false;
    };
  }, [applyAnalyticsData, fetchAnalyticsData]);

  const approvedPartnerships = sponsors.filter((sp) => sp.status === 'approved');
  const pendingOrRejectedRequests = sponsors.filter((sp) => sp.status !== 'approved');
  const hackathonTitleById = new Map(hackathons.map((h) => [h.id, h.title]));

  // Aggregate technology trends across published hackathons
  const techCounts = new Map<string, number>();
  const trackCounts = new Map<string, number>();
  for (const h of hackathons) {
    for (const tech of h.technologies || []) {
      techCounts.set(tech, (techCounts.get(tech) ?? 0) + 1);
    }
    for (const tr of h.tracks || []) {
      trackCounts.set(tr, (trackCounts.get(tr) ?? 0) + 1);
    }
  }
  const topTechnologies = Array.from(techCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const topTracks = Array.from(trackCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);

  const startEditPending = (sp: SponsorRecord) => {
    setEditingSponsorId(sp.id);
    setHackathonId(sp.hackathonId);
    setOrganizationName(sp.organizationName);
    setWebsiteUrl(sp.websiteUrl || '');
    setNotes(sp.notes || '');
    setErrorMsg('');
    setFeedback('');
  };

  const resetForm = () => {
    setEditingSponsorId(null);
    setOrganizationName('');
    setWebsiteUrl('');
    setNotes('');
  };

  const handleRequestSponsorship = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !emailVerified) {
      setErrorMsg(locale === 'ar' ? 'يلزم حساب موثق البريد الإلكتروني.' : 'Verified account required.');
      return;
    }
    const targetHack = hackathons.find((h) => h.id === hackathonId);
    if (!targetHack && !editingSponsorId) {
      setErrorMsg(locale === 'ar' ? 'اختر هاكاثوناً منشوراً.' : 'Select a published hackathon.');
      return;
    }
    if (websiteUrl.trim() && !isValidHttpUrl(websiteUrl)) {
      setErrorMsg(
        locale === 'ar'
          ? 'يجب أن يبدأ رابط الموقع بـ http:// أو https://'
          : 'Website URL must start with http:// or https://'
      );
      return;
    }

    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const existingPending = editingSponsorId
        ? sponsors.find((s) => s.id === editingSponsorId)
        : undefined;
      await saveSponsorRecord({
        id: editingSponsorId || undefined,
        hackathonId: existingPending?.hackathonId || targetHack!.id,
        organizerId: existingPending?.organizerId || targetHack!.organizerId,
        sponsorUserId: user.uid,
        organizationName,
        websiteUrl,
        notes
      });
      resetForm();
      await loadAnalytics();
      setFeedback(
        editingSponsorId
          ? locale === 'ar'
            ? 'تم تحديث طلب الرعاية المعلق.'
            : 'Pending sponsorship request updated.'
          : locale === 'ar'
            ? 'تم إرسال طلب الرعاية. سيقوم منظم الهاكاثون بمراجعته وتحديد الفئة الرسمية.'
            : 'Sponsorship request submitted. The hackathon organizer will review and assign your official tier.'
      );
    } catch (err) {
      setErrorMsg(
        formatActionableError(
          err,
          locale === 'ar'
            ? 'فشل إرسال طلب الرعاية.'
            : 'Failed to submit sponsorship request'
        )
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t.sidebar.sponsors}
        description={
          locale === 'ar'
            ? 'تحليلات مجمعة لاتجاهات التقنيات والمسارات ونتائج المنافسات المنشورة دون كشف أي بيانات خاصة بالمشاركين.'
            : 'Aggregate competition analytics from published hackathons and outcomes without exposing private participant PII.'
        }
        icon={<BarChart3 className="h-5 w-5" />}
      />

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      {/* Aggregate KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
          <div className="text-xs text-slate-500">
            {locale === 'ar' ? 'الهاكاثونات المنشورة' : 'Published Hackathons'}
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{hackathons.length}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
          <div className="text-xs text-slate-500">
            {locale === 'ar' ? 'تقارير النتائج المنشورة' : 'Published Outcome Reports'}
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{results.length}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
          <div className="text-xs text-slate-500">
            {locale === 'ar' ? 'الشراكات المعتمدة' : 'Approved Partnerships'}
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{approvedPartnerships.length}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 shadow-sm">
          <div className="text-xs text-slate-500">
            {locale === 'ar' ? 'وسوم المسارات المنشورة' : 'Published Track Tags'}
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{trackCounts.size}</div>
        </div>
      </div>

      {hackathons.length === 0 ? (
        <EmptyStateCard
          icon={<BarChart3 className="h-5 w-5" />}
          title={locale === 'ar' ? 'لا توجد هاكاثونات منشورة بعد' : 'No published hackathons yet'}
          description={
            locale === 'ar'
              ? 'ستظهر تحليلات التقنيات والمسارات وطلبات الرعاية بمجرد نشر الهاكاثونات.'
              : 'Technology trends, track analytics, and sponsorship opportunities will appear here once competitions are published.'
          }
          action={
            <Link to="/app/discover" className={BTN_PRIMARY_CLS}>
              {t.sidebar.discover}
            </Link>
          }
        />
      ) : (
        <>
          {/* Technology & Track Trends */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-6 space-y-4 shadow-sm">
              <h2 className="font-display text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
                <BarChart3 className="h-4 w-4 text-indigo-500" />
                <span>{locale === 'ar' ? 'اتجاهات التقنيات' : 'Technology Trends'}</span>
              </h2>
              {topTechnologies.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {locale === 'ar'
                    ? 'لا توجد تقنيات هاكاثون منشورة بعد.'
                    : 'No published hackathon technologies recorded yet.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {topTechnologies.map(([tech, count]) => (
                    <div key={tech} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{tech}</span>
                        <span className="font-mono tabular-nums text-slate-500">{count}</span>
                      </div>
                      <progress
                        value={Math.min(count, Math.max(1, hackathons.length))}
                        max={Math.max(1, hackathons.length)}
                        aria-label={tech}
                        className="block h-2 w-full appearance-none overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-slate-100 dark:[&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-indigo-600 [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-indigo-600"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-6 space-y-4 shadow-sm">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {locale === 'ar' ? 'توزيع مسارات المنافسة' : 'Competition Track Distribution'}
              </h2>
              {topTracks.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {locale === 'ar' ? 'لا توجد مسارات منشورة بعد.' : 'No competition tracks published yet.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {topTracks.map(([trackName, count]) => (
                    <div key={trackName} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{trackName}</span>
                        <span className="font-mono tabular-nums text-slate-500">{count}</span>
                      </div>
                      <progress
                        value={Math.min(count, Math.max(1, hackathons.length))}
                        max={Math.max(1, hackathons.length)}
                        aria-label={trackName}
                        className="block h-2 w-full appearance-none overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-slate-100 dark:[&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-indigo-500 [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-indigo-500"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Published Outcomes (PII-Free) */}
          {results.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-6 space-y-4 shadow-sm">
              <h2 className="font-display text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
                <Trophy className="h-4 w-4 text-amber-500" />
                <span>
                  {locale === 'ar' ? 'نتائج الفرق الفائزة المنشورة (دون بيانات شخصية)' : 'Published Competition Outcomes (PII-Free)'}
                </span>
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {results.map((res) => (
                  <div
                    key={res.hackathonId}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs"
                  >
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {hackathonTitleById.get(res.hackathonId) || res.hackathonId}
                    </div>
                    <div className="space-y-1">
                      {res.rankings.slice(0, 3).map((r) => (
                        <div key={r.submissionId} className="flex items-center justify-between gap-2">
                          <span className="text-slate-700 dark:text-slate-300">
                            <span className="font-mono font-bold text-amber-600 dark:text-amber-400">#{r.rank}</span>{' '}
                            {r.projectTitle} ({r.teamName})
                          </span>
                          <span className="font-mono tabular-nums text-slate-500">{r.averageScore.toFixed(1)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Sponsorship Request Form & Approved Partnerships */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={(e) => void handleRequestSponsorship(e)}
          className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 space-y-3 shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {editingSponsorId
                ? locale === 'ar'
                  ? 'تعديل طلب الرعاية المعلق'
                  : 'Edit Pending Sponsorship Request'
                : locale === 'ar'
                  ? 'طلب رعاية هاكاثون'
                  : 'Request Hackathon Sponsorship'}
            </h2>
            {editingSponsorId && (
              <button
                type="button"
                onClick={resetForm}
                className={BTN_SECONDARY_CLS}
              >
                {t.common.cancel}
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {locale === 'ar'
              ? 'تبدأ الطلبات بحالة المراجعة المعلقة. منظم الهاكاثون فقط يمكنه الموافقة وتحديد فئة الرعاية الرسمية.'
              : 'Requests start in pending review. Only the hackathon organizer can approve partnerships and assign the official tier.'}
          </p>
          <select
            value={hackathonId}
            disabled={Boolean(editingSponsorId) || hackathons.length === 0}
            onChange={(e) => setHackathonId(e.target.value)}
            className={`${SELECT_CLS} w-full`}
          >
            {hackathons.length === 0 && (
              <option value="">{locale === 'ar' ? 'لا توجد منافسات منشورة' : 'No published hackathons'}</option>
            )}
            {hackathons.map((h) => (
              <option key={h.id} value={h.id}>
                {h.title}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            value={organizationName}
            onChange={(e) => setOrganizationName(e.target.value)}
            placeholder={locale === 'ar' ? 'اسم الجهة الراعية' : 'Sponsor Organization Name'}
            className={INPUT_CLS}
          />
          <input
            type="url"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            placeholder="https://sponsor.example.com"
            className={INPUT_CLS}
          />
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={
              locale === 'ar'
                ? 'الجائزة المقترحة، الفئة المطلوبة، أو تفاصيل التحدي...'
                : 'Proposed prize, requested tier, or API challenge notes...'
            }
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B14] px-3 py-2.5 text-xs text-slate-900 dark:text-white focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || hackathons.length === 0}
            className={`${BTN_PRIMARY_CLS} w-full`}
          >
            {editingSponsorId
              ? locale === 'ar'
                ? 'حفظ تعديل الطلب'
                : 'Update Pending Request'
              : locale === 'ar'
                ? 'إرسال طلب الرعاية'
                : 'Submit Sponsorship Request'}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 space-y-3 shadow-sm">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {locale === 'ar'
                ? `شراكات الرعاية المعتمدة (${approvedPartnerships.length})`
                : `Approved Sponsorship Partnerships (${approvedPartnerships.length})`}
            </h2>
            {approvedPartnerships.length === 0 ? (
              <p className="text-xs text-slate-500">
                {locale === 'ar'
                  ? 'لا توجد شراكات رعاية معتمدة من المنظمين بعد.'
                  : 'No organizer-approved sponsorship partnerships yet.'}
              </p>
            ) : (
              <div className="space-y-2">
                {approvedPartnerships.map((sp) => (
                  <div
                    key={sp.id}
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">{sp.organizationName}</div>
                      <div className="text-slate-500">
                        {hackathonTitleById.get(sp.hackathonId) || sp.hackathonId}
                        {sp.notes ? ` · ${sp.notes}` : ''}
                      </div>
                    </div>
                    <StatusChip tone="success">
                      {formatSponsorTier(sp.tier, locale)}
                    </StatusChip>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 space-y-3 shadow-sm">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {locale === 'ar'
                ? `الطلبات المعلقة والمراجعة (${pendingOrRejectedRequests.length})`
                : `Pending & Reviewed Requests (${pendingOrRejectedRequests.length})`}
            </h2>
            {pendingOrRejectedRequests.length === 0 ? (
              <p className="text-xs text-slate-500">
                {locale === 'ar'
                  ? 'لا توجد طلبات رعاية معلقة أو مرفوضة.'
                  : 'No pending or declined sponsorship requests.'}
              </p>
            ) : (
              <div className="space-y-2">
                {pendingOrRejectedRequests.map((sp) => (
                  <div
                    key={sp.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">{sp.organizationName}</div>
                      <div className="text-slate-500">
                        {hackathonTitleById.get(sp.hackathonId) || sp.hackathonId}
                        {sp.notes ? ` · ${sp.notes}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5">
                      {sp.status === 'pending' && sp.sponsorUserId === user?.uid && (
                        <button
                          type="button"
                          onClick={() => startEditPending(sp)}
                          className={BTN_SECONDARY_CLS}
                        >
                          {t.common.edit}
                        </button>
                      )}
                      <StatusChip tone={sp.status === 'rejected' ? 'danger' : 'warning'}>
                        {formatSponsorStatus(sp.status, locale)}
                      </StatusChip>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
