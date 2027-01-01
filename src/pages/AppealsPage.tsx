import { useCallback, useEffect, useState } from 'react';
import { Scale } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  decideAppeal,
  listAppeals,
  listVisibleHackathons,
  submitAppeal
} from '../services/firebase/firestoreService';
import { formatAppealStatus } from '../i18n/statusLabels';
import type { Appeal, AppealCategory, AppealStatus, Hackathon } from '../types/domain';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  EmptyStateCard,
  INPUT_CLS,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';

export function AppealsPage() {
  const { user, profile, isAdmin } = useAuth();
  const { locale } = useLanguage();
  const isAr = locale === 'ar';
  const canReview = isAdmin || profile?.approvedRole === 'organizer';

  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [appeals, setAppeals] = useState<Appeal[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [hackathonId, setHackathonId] = useState('');
  const [category, setCategory] = useState<AppealCategory>('scoring');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');

  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [decisionStatus, setDecisionStatus] = useState<Record<string, AppealStatus>>({});

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const hacks = await listVisibleHackathons(user.uid, isAdmin);
      setHackathons(hacks);
      setHackathonId((prev) => prev || hacks[0]?.id || '');

      let list: Appeal[];
      if (isAdmin) {
        list = await listAppeals({});
      } else if (canReview) {
        const [forOrg, own] = await Promise.all([
          listAppeals({ organizerId: user.uid }),
          listAppeals({ appellantUid: user.uid })
        ]);
        const merged = new Map<string, Appeal>();
        [...forOrg, ...own].forEach((a) => merged.set(a.id, a));
        list = Array.from(merged.values());
      } else {
        list = await listAppeals({ appellantUid: user.uid });
      }
      setAppeals(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load appeals.');
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, canReview]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const hack = hackathons.find((h) => h.id === hackathonId);
    if (!hack || !title.trim() || !description.trim()) {
      setError(isAr ? 'يرجى إكمال الحقول المطلوبة.' : 'Please complete required appeal fields.');
      return;
    }
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await submitAppeal({
        hackathonId: hack.id,
        organizerId: hack.organizerId,
        category,
        title: title.trim(),
        description: description.trim(),
        evidenceUrls: evidenceUrl.trim() ? [evidenceUrl.trim()] : []
      });
      setTitle('');
      setDescription('');
      setEvidenceUrl('');
      setSuccess(isAr ? 'تم إرسال الاعتراض للمراجعة المستقلة.' : 'Appeal submitted for independent review.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit appeal.');
    } finally {
      setBusy(false);
    }
  };

  const handleDecide = async (appeal: Appeal) => {
    const nextStatus = decisionStatus[appeal.id] || 'under_review';
    const note = decisionNotes[appeal.id] || '';
    if (!note.trim()) {
      setError(isAr ? 'يرجى إدخال ملخص القرار.' : 'Please provide a decision summary.');
      return;
    }
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await decideAppeal({ appealId: appeal.id, status: nextStatus, decisionSummary: note.trim() });
      setSuccess(isAr ? 'تم تسجيل قرار الاعتراض.' : 'Appeal decision recorded.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update appeal.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAr ? 'الاعتراضات والنزاعات' : 'Appeals & Disputes'}
        description={
          isAr
            ? 'مسار مراجعة مستقل وموثّق مع منع تضارب المصالح وعدم تعديل النتائج مباشرة.'
            : 'Auditable, COI-guarded appeal workflow that never directly mutates published results.'
        }
      />

      {error && <StatusAlert tone="error">{error}</StatusAlert>}
      {success && <StatusAlert tone="success">{success}</StatusAlert>}

      <form onSubmit={(e) => void handleSubmit(e)} className={`${CARD_CLS} p-5 space-y-4`}>
        <h2 className="font-display text-sm font-semibold text-[#0F172A]">
          {isAr ? 'تقديم اعتراض جديد' : 'Submit New Appeal'}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <select value={hackathonId} onChange={(e) => setHackathonId(e.target.value)} className={SELECT_CLS}>
            {hackathons.map((h) => (
              <option key={h.id} value={h.id}>{h.title}</option>
            ))}
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value as AppealCategory)} className={SELECT_CLS}>
            <option value="scoring">{isAr ? 'درجات التحكيم' : 'Judging Score'}</option>
            <option value="eligibility">{isAr ? 'الأهلية' : 'Eligibility'}</option>
            <option value="coi">{isAr ? 'تضارب مصالح' : 'Conflict of Interest'}</option>
            <option value="technical">{isAr ? 'مشكلة تقنية' : 'Technical Issue'}</option>
            <option value="rules">{isAr ? 'القواعد' : 'Rules'}</option>
            <option value="other">{isAr ? 'أخرى' : 'Other'}</option>
          </select>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isAr ? 'عنوان الاعتراض' : 'Appeal title'} className={INPUT_CLS} />
          <input value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)} placeholder={isAr ? 'رابط الدليل (اختياري HTTPS)' : 'Evidence URL (optional HTTPS)'} className={INPUT_CLS} />
        </div>
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={isAr ? 'اشرح تفاصيل الاعتراض...' : 'Explain your appeal and supporting facts...'}
          className={INPUT_CLS}
        />
        <button type="submit" disabled={busy || hackathons.length === 0} className={BTN_PRIMARY_CLS}>
          {busy ? (isAr ? 'جارٍ الإرسال...' : 'Submitting...') : isAr ? 'إرسال الاعتراض' : 'Submit Appeal'}
        </button>
      </form>

      {loading ? (
        <div className={`${CARD_CLS} p-8 text-center text-sm text-[#64748B]`}>
          {isAr ? 'جارٍ تحميل الاعتراضات...' : 'Loading appeals...'}
        </div>
      ) : appeals.length === 0 ? (
        <EmptyStateCard
          icon={<Scale className="h-8 w-8 text-[#2563EB]" />}
          title={isAr ? 'لا توجد اعتراضات مسجلة' : 'No appeals on record'}
          description={isAr ? 'ستظهر جميع الاعتراضات وقراراتها الموثّقة هنا.' : 'Submitted appeals and independent review decisions appear here.'}
        />
      ) : (
        <div className="space-y-4">
          {appeals.map((appeal) => (
            <div key={appeal.id} className={`${CARD_CLS} p-5 space-y-3`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-display font-semibold text-[#0F172A]">{appeal.title}</h3>
                  <p className="text-xs text-[#64748B]">
                    {appeal.appellantName} · {appeal.category}
                  </p>
                </div>
                <StatusChip
                  tone={appeal.status === 'resolved_upheld' ? 'success' : appeal.status === 'resolved_dismissed' ? 'danger' : 'warning'}
                >
                  {formatAppealStatus(appeal.status, locale)}
                </StatusChip>
              </div>
              <p className="text-sm text-[#334155] whitespace-pre-wrap">{appeal.description}</p>
              {appeal.decisionSummary && (
                <div className="rounded-xl bg-[#F8FAFC] border border-[#DBEAFE] p-3 text-xs text-[#0F172A]">
                  <strong>{isAr ? 'ملخص القرار:' : 'Decision Summary:'}</strong> {appeal.decisionSummary}
                </div>
              )}

              {canReview && appeal.appellantUid !== user?.uid && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-3 border-t border-[#EFF6FF]">
                  <select
                    value={decisionStatus[appeal.id] || appeal.status}
                    onChange={(e) =>
                      setDecisionStatus((prev) => ({
                        ...prev,
                        [appeal.id]: e.target.value as AppealStatus
                      }))
                    }
                    className={SELECT_CLS}
                  >
                    <option value="assigned">{formatAppealStatus('assigned', locale)}</option>
                    <option value="under_review">{formatAppealStatus('under_review', locale)}</option>
                    <option value="resolved_upheld">{formatAppealStatus('resolved_upheld', locale)}</option>
                    <option value="resolved_dismissed">{formatAppealStatus('resolved_dismissed', locale)}</option>
                  </select>
                  <input
                    value={decisionNotes[appeal.id] || ''}
                    onChange={(e) => setDecisionNotes((prev) => ({ ...prev, [appeal.id]: e.target.value }))}
                    placeholder={isAr ? 'ملخص القرار المستقل...' : 'Independent review decision note...'}
                    className={INPUT_CLS}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecide(appeal)}
                    className={BTN_SECONDARY_CLS}
                  >
                    {isAr ? 'حفظ القرار' : 'Record Decision'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
