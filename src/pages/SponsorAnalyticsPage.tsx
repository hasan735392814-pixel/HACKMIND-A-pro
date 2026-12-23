import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Trophy } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  listOrganizerHackathons,
  listPublishedHackathons,
  listPublishedResults,
  listSponsorRecords,
  saveSponsorRecord
} from '../services/firebase/firestoreService';
import { resolveEffectiveRole } from '../services/auth/rbac';
import type { Hackathon, HackathonResults, SponsorRecord } from '../types/domain';
import { isValidHttpUrl } from '../utils/validation';
import { formatActionableError } from '../utils/registrationResolution';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  EmptyStateCard,
  HorizontalBarChart,
  INPUT_CLS,
  KpiStatCard,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatSponsorStatus, formatSponsorTier } from '../i18n/statusLabels';

export function SponsorAnalyticsPage() {
  const { user, profile, isAdmin, emailVerified } = useAuth();
  const { locale, t } = useLanguage();
  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });
  const isOrganizerScope = effectiveRole === 'organizer';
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
    const [hacksRes, resRes, spnsRes] = await Promise.allSettled([
      isOrganizerScope ? listOrganizerHackathons(user.uid) : listPublishedHackathons(),
      listPublishedResults(),
      listSponsorRecords(user.uid)
    ]);
    const loadErrors: string[] = [];
    const hacks =
      hacksRes.status === 'fulfilled'
        ? hacksRes.value
        : (loadErrors.push(formatActionableError(hacksRes.reason, 'Failed to load hackathons')), []);
    const ownedIds = new Set(hacks.map((h) => h.id));
    const rawRes =
      resRes.status === 'fulfilled'
        ? resRes.value
        : (loadErrors.push(formatActionableError(resRes.reason, 'Failed to load published results')),
          []);
    const res = isOrganizerScope
      ? rawRes.filter((r) => ownedIds.has(r.hackathonId))
      : rawRes;
    const spns =
      spnsRes.status === 'fulfilled'
        ? isOrganizerScope
          ? spnsRes.value.filter((sp) => sp.organizerId === user.uid || ownedIds.has(sp.hackathonId))
          : spnsRes.value
        : (loadErrors.push(formatActionableError(spnsRes.reason, 'Failed to load sponsor records')),
          []);
    return { hacks, res, spns, loadErrors };
  }, [isOrganizerScope, user]);

  const applyAnalyticsData = useCallback(
    (data: NonNullable<Awaited<ReturnType<typeof fetchAnalyticsData>>>) => {
      if (data.loadErrors.length > 0) {
        setErrorMsg(data.loadErrors.join(' · '));
      } else {
        setErrorMsg('');
      }
      setHackathons(data.hacks);
      setResults(data.res);
      setSponsors(data.spns);
      if (data.hacks.length > 0) {
        setHackathonId((prev) =>
          prev && data.hacks.some((h) => h.id === prev) ? prev : data.hacks[0].id
        );
      } else {
        setHackathonId('');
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
        title={
          isOrganizerScope
            ? locale === 'ar'
              ? 'تحليلات منافساتي والشراكات'
              : 'Competition Analytics'
            : t.sidebar.sponsors
        }
        description={
          isOrganizerScope
            ? locale === 'ar'
              ? 'تحليلات مجمعة خاصة بمنافساتك فقط: المسارات والتقنيات والنتائج المنشورة وطلبات الشراكة.'
              : 'Aggregate analytics strictly scoped to your owned competitions: tracks, technologies, published outcomes, and partnerships.'
            : locale === 'ar'
              ? 'تحليلات مجمعة لاتجاهات التقنيات والمسارات ونتائج المنافسات المنشورة دون كشف أي بيانات خاصة بالمشاركين.'
              : 'Aggregate competition analytics from published hackathons and outcomes without exposing private participant PII.'
        }
        icon={<BarChart3 className="h-5 w-5" />}
      />

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      {/* Aggregate KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiStatCard
          label={
            isOrganizerScope
              ? locale === 'ar'
                ? 'منافساتي'
                : 'My Competitions'
              : locale === 'ar'
                ? 'الهاكاثونات المنشورة'
                : 'Published Hackathons'
          }
          value={hackathons.length}
        />
        <KpiStatCard
          label={locale === 'ar' ? 'تقارير النتائج المنشورة' : 'Published Outcome Reports'}
          value={results.length}
        />
        <KpiStatCard
          label={locale === 'ar' ? 'الشراكات المعتمدة' : 'Approved Partnerships'}
          value={approvedPartnerships.length}
        />
        <KpiStatCard
          label={
            isOrganizerScope
              ? locale === 'ar'
                ? 'وسوم مسارات منافساتي'
                : 'My Competition Tracks'
              : locale === 'ar'
                ? 'وسوم المسارات المنشورة'
                : 'Published Track Tags'
          }
          value={trackCounts.size}
        />
      </div>

      {hackathons.length === 0 ? (
        <EmptyStateCard
          icon={<BarChart3 className="h-5 w-5" />}
          title={
            isOrganizerScope
              ? locale === 'ar'
                ? 'لا توجد منافسات بعد'
                : 'No competitions created yet'
              : locale === 'ar'
                ? 'لا توجد هاكاثونات منشورة بعد'
                : 'No published hackathons yet'
          }
          description={
            isOrganizerScope
              ? locale === 'ar'
                ? 'أنشئ هاكاثوناً في استوديو المنظمين لعرض تحليلاته ومؤشرات الشراكة هنا.'
                : 'Create a hackathon in Organizer Studio to view scoped analytics and partnership metrics here.'
              : locale === 'ar'
                ? 'ستظهر تحليلات التقنيات والمسارات وطلبات الرعاية بمجرد نشر الهاكاثونات.'
                : 'Technology trends, track analytics, and sponsorship opportunities will appear here once competitions are published.'
          }
          action={
            <Link
              to={isOrganizerScope ? '/app/organizer?tab=events' : '/app/discover'}
              className={BTN_PRIMARY_CLS}
            >
              {isOrganizerScope
                ? locale === 'ar'
                  ? 'إنشاء هاكاثون'
                  : 'Create Hackathon'
                : t.sidebar.discover}
            </Link>
          }
        />
      ) : (
        <>
          {/* Technology & Track Trends */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className={`${CARD_CLS} p-6 space-y-4`}>
              <h2 className="font-display text-base font-semibold flex items-center gap-2 text-[#0F172A]">
                <BarChart3 className="h-4 w-4 text-[#3B82F6]" />
                <span>{locale === 'ar' ? 'اتجاهات التقنيات' : 'Technology Trends'}</span>
              </h2>
              <HorizontalBarChart
                items={topTechnologies.map(([tech, count]) => ({
                  key: tech,
                  label: tech,
                  value: count,
                  max: Math.max(1, hackathons.length),
                  tone: 'indigo'
                }))}
                emptyLabel={
                  locale === 'ar'
                    ? 'لا توجد تقنيات هاكاثون منشورة بعد.'
                    : 'No published hackathon technologies recorded yet.'
                }
              />
            </div>

            <div className={`${CARD_CLS} p-6 space-y-4`}>
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                {locale === 'ar' ? 'توزيع مسارات المنافسة' : 'Competition Track Distribution'}
              </h2>
              <HorizontalBarChart
                items={topTracks.map(([trackName, count]) => ({
                  key: trackName,
                  label: trackName,
                  value: count,
                  max: Math.max(1, hackathons.length),
                  tone: 'emerald'
                }))}
                emptyLabel={
                  locale === 'ar' ? 'لا توجد مسارات منشورة بعد.' : 'No competition tracks published yet.'
                }
              />
            </div>
          </div>

          {/* Published Outcomes (PII-Free) */}
          {results.length > 0 && (
            <div className={`${CARD_CLS} p-6 space-y-4`}>
              <h2 className="font-display text-base font-semibold flex items-center gap-2 text-[#0F172A]">
                <Trophy className="h-4 w-4 text-[#7C3AED]" />
                <span>
                  {locale === 'ar' ? 'نتائج الفرق الفائزة المنشورة (دون بيانات شخصية)' : 'Published Competition Outcomes (PII-Free)'}
                </span>
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {results.map((res) => (
                  <div
                    key={res.hackathonId}
                    className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-4 space-y-2 text-xs"
                  >
                    <div className="font-semibold text-[#0F172A]">
                      {hackathonTitleById.get(res.hackathonId) || res.hackathonId}
                    </div>
                    <div className="space-y-1">
                      {((Array.isArray(res.rankings) && res.rankings.length > 0
                        ? res.rankings
                        : res.topRankings) || []
                      )
                        .slice(0, 3)
                        .map((r) => (
                          <div key={r.submissionId} className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B]">
                              <span className="font-mono font-bold text-[#7C3AED]">#{r.rank}</span>{' '}
                              {r.projectTitle} ({r.teamName})
                            </span>
                            <span className="font-mono tabular-nums text-[#2563EB]">{r.averageScore.toFixed(1)}</span>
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

      {/* Sponsorship Request Form (non-organizer) or Organizer Partnership Management Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {isOrganizerScope ? (
          <div className={`lg:col-span-5 ${CARD_CLS} p-5 space-y-3`}>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              {locale === 'ar' ? 'إدارة شراكات الرعاة' : 'Manage Sponsor Partnerships'}
            </h2>
            <p className="text-xs text-[#64748B] leading-relaxed">
              {locale === 'ar'
                ? 'بصفتك منظّماً، تتم مراجعة طلبات الرعاية والموافقة عليها وتحديد الفئة الرسمية من تبويب التسجيلات داخل استوديو المنظمين.'
                : 'As an organizer, review incoming sponsorship requests, assign official tiers, and approve or reject partnerships inside Organizer Studio.'}
            </p>
            <Link to="/app/organizer?tab=registrations" className={`${BTN_PRIMARY_CLS} w-full`}>
              {locale === 'ar' ? 'مراجعة الطلبات في الاستوديو' : 'Review Requests in Studio'}
            </Link>
          </div>
        ) : (
        <form
          onSubmit={(e) => void handleRequestSponsorship(e)}
          className={`lg:col-span-5 ${CARD_CLS} p-5 space-y-3`}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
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
          <p className="text-[11px] text-[#64748B]">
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
            className={`${INPUT_CLS} text-xs`}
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
        )}

        <div className="lg:col-span-7 space-y-4">
          <div className={`${CARD_CLS} p-5 space-y-3`}>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              {locale === 'ar'
                ? `شراكات الرعاية المعتمدة (${approvedPartnerships.length})`
                : `Approved Sponsorship Partnerships (${approvedPartnerships.length})`}
            </h2>
            {approvedPartnerships.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                {locale === 'ar'
                  ? 'لا توجد شراكات رعاية معتمدة من المنظمين بعد.'
                  : 'No organizer-approved sponsorship partnerships yet.'}
              </p>
            ) : (
              <div className="space-y-2">
                {approvedPartnerships.map((sp) => (
                  <div
                    key={sp.id}
                    className="rounded-2xl border border-[#38BDF8]/40 bg-[#EFF6FF] p-3.5 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-[#0F172A]">{sp.organizationName}</div>
                      <div className="text-[#64748B]">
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

          <div className={`${CARD_CLS} p-5 space-y-3`}>
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              {locale === 'ar'
                ? `الطلبات المعلقة والمراجعة (${pendingOrRejectedRequests.length})`
                : `Pending & Reviewed Requests (${pendingOrRejectedRequests.length})`}
            </h2>
            {pendingOrRejectedRequests.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                {locale === 'ar'
                  ? 'لا توجد طلبات رعاية معلقة أو مرفوضة.'
                  : 'No pending or declined sponsorship requests.'}
              </p>
            ) : (
              <div className="space-y-2">
                {pendingOrRejectedRequests.map((sp) => (
                  <div
                    key={sp.id}
                    className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3.5 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-[#0F172A]">{sp.organizationName}</div>
                      <div className="text-[#64748B]">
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
