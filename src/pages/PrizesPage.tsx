import { useCallback, useEffect, useState } from 'react';
import { Gift, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  createPrizeAward,
  deletePrize,
  listPrizeAwards,
  listPrizesByHackathon,
  listVisibleHackathons,
  savePrize,
  updatePrizeAwardFulfillment
} from '../services/firebase/firestoreService';
import { formatPrizeFulfillmentStatus } from '../i18n/statusLabels';
import type { Hackathon, Prize, PrizeAward, PrizeFulfillmentStatus, PrizeType } from '../types/domain';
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

export function PrizesPage() {
  const { user, profile, isAdmin } = useAuth();
  const { locale } = useLanguage();
  const isAr = locale === 'ar';
  const canManage = isAdmin || profile?.approvedRole === 'organizer';
  const isSponsor = profile?.approvedRole === 'sponsor';

  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [awards, setAwards] = useState<PrizeAward[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [hackathonId, setHackathonId] = useState('');
  const [title, setTitle] = useState('');
  const [valueDisplay, setValueDisplay] = useState('');
  const [rankTarget, setRankTarget] = useState('1');
  const [prizeType, setPrizeType] = useState<PrizeType>('cash');

  const [awardPrizeId, setAwardPrizeId] = useState('');
  const [recipientLeadUid, setRecipientLeadUid] = useState('');
  const [recipientLeadName, setRecipientLeadName] = useState('');

  const [statusUpdates, setStatusUpdates] = useState<Record<string, PrizeFulfillmentStatus>>({});
  const [noteUpdates, setNoteUpdates] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const hacks = await listVisibleHackathons(user.uid, isAdmin);
      setHackathons(hacks);
      setHackathonId((prev) => prev || hacks[0]?.id || '');

      const prizeList = await listPrizesByHackathon();
      setPrizes(prizeList);
      setAwardPrizeId((prev) => prev || prizeList[0]?.id || '');

      const awardList = await listPrizeAwards(
        isAdmin
          ? {}
          : isSponsor
            ? { sponsorUserId: user.uid }
            : canManage
              ? { organizerId: user.uid }
              : { recipientLeadUid: user.uid }
      );
      setAwards(awardList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load prizes.');
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, isSponsor, canManage]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const handleSavePrize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hackathonId || !title.trim() || !valueDisplay.trim() || !user) return;
    const hack = hackathons.find((h) => h.id === hackathonId);
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await savePrize({
        hackathonId,
        organizerId: hack?.organizerId || user.uid,
        title: title.trim(),
        description: '',
        type: prizeType,
        valueDisplay: valueDisplay.trim(),
        rankTarget: Math.max(1, Number(rankTarget) || 1),
        quantity: 1
      });
      setTitle('');
      setValueDisplay('');
      setSuccess(isAr ? 'تمت إضافة الجائزة.' : 'Prize created successfully.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create prize.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignAward = async (e: React.FormEvent) => {
    e.preventDefault();
    const prize = prizes.find((p) => p.id === awardPrizeId);
    if (!prize || !recipientLeadUid.trim() || !recipientLeadName.trim()) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await createPrizeAward({
        prizeId: prize.id,
        prizeTitle: prize.title,
        hackathonId: prize.hackathonId,
        organizerId: prize.organizerId,
        submissionId: '',
        teamId: '',
        teamName: '',
        recipientLeadUid: recipientLeadUid.trim(),
        recipientLeadName: recipientLeadName.trim(),
        rank: prize.rankTarget,
        notes: ''
      });
      setRecipientLeadUid('');
      setRecipientLeadName('');
      setSuccess(isAr ? 'تم تعيين الفائز للجائزة.' : 'Winner assigned to prize.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign winner.');
    } finally {
      setBusy(false);
    }
  };

  const handleFulfillmentUpdate = async (award: PrizeAward) => {
    const nextStatus = statusUpdates[award.id] || award.status;
    const note = noteUpdates[award.id] || '';
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await updatePrizeAwardFulfillment({ awardId: award.id, status: nextStatus, note });
      setSuccess(isAr ? 'تم تحديث حالة تسليم الجائزة.' : 'Prize fulfillment status updated.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update fulfillment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAr ? 'إدارة الجوائز والتسليم' : 'Prizes & Fulfillment'}
        description={
          isAr
            ? 'إعداد جوائز الهاكاثون، تعيين الفائزين، ومتابعة حالة التسليم مع سجل تدقيق كامل.'
            : 'Configure hackathon prizes, assign winners, and track fulfillment with an auditable status history.'
        }
      />

      {error && <StatusAlert tone="error">{error}</StatusAlert>}
      {success && <StatusAlert tone="success">{success}</StatusAlert>}

      {canManage && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <form onSubmit={(e) => void handleSavePrize(e)} className={`${CARD_CLS} p-5 space-y-3`}>
            <h2 className="font-display text-sm font-semibold text-[#0F172A] flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#2563EB]" />
              {isAr ? 'إضافة جائزة جديدة' : 'Create Prize'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select value={hackathonId} onChange={(e) => setHackathonId(e.target.value)} className={SELECT_CLS}>
                {hackathons.map((h) => (
                  <option key={h.id} value={h.id}>{h.title}</option>
                ))}
              </select>
              <select value={prizeType} onChange={(e) => setPrizeType(e.target.value as PrizeType)} className={SELECT_CLS}>
                <option value="cash">{isAr ? 'نقدية' : 'Cash'}</option>
                <option value="non_cash">{isAr ? 'عينية' : 'Non-Cash'}</option>
                <option value="credits">{isAr ? 'أرصدة سحابية' : 'Credits'}</option>
                <option value="mentorship">{isAr ? 'إرشاد' : 'Mentorship'}</option>
              </select>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isAr ? 'عنوان الجائزة' : 'Prize title'} className={INPUT_CLS} />
              <input value={valueDisplay} onChange={(e) => setValueDisplay(e.target.value)} placeholder={isAr ? 'القيمة (مثال: $5,000)' : 'Value (e.g. $5,000)'} className={INPUT_CLS} />
              <input type="number" min={1} value={rankTarget} onChange={(e) => setRankTarget(e.target.value)} placeholder={isAr ? 'المرتبة' : 'Target rank'} className={INPUT_CLS} />
              <button type="submit" disabled={busy} className={BTN_PRIMARY_CLS}>
                {isAr ? 'حفظ الجائزة' : 'Save Prize'}
              </button>
            </div>
          </form>

          <form onSubmit={(e) => void handleAssignAward(e)} className={`${CARD_CLS} p-5 space-y-3`}>
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              {isAr ? 'تعيين فائز لجائزة' : 'Assign Winner'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select value={awardPrizeId} onChange={(e) => setAwardPrizeId(e.target.value)} className={SELECT_CLS}>
                {prizes.map((p) => (
                  <option key={p.id} value={p.id}>{p.title} ({p.valueDisplay})</option>
                ))}
              </select>
              <input value={recipientLeadUid} onChange={(e) => setRecipientLeadUid(e.target.value)} placeholder="Winner UID" className={INPUT_CLS} />
              <input value={recipientLeadName} onChange={(e) => setRecipientLeadName(e.target.value)} placeholder={isAr ? 'اسم الفائز' : 'Winner name'} className={INPUT_CLS} />
              <button type="submit" disabled={busy || prizes.length === 0} className={BTN_PRIMARY_CLS}>
                {isAr ? 'تعيين الفائز' : 'Assign Award'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className={`${CARD_CLS} p-5 space-y-4`}>
        <h2 className="font-display text-base font-semibold text-[#0F172A]">
          {isAr ? 'الجوائز المتاحة' : 'Configured Prizes'}
        </h2>
        {loading ? (
          <p className="text-sm text-[#64748B]">{isAr ? 'جارٍ التحميل...' : 'Loading...'}</p>
        ) : prizes.length === 0 ? (
          <EmptyStateCard
            icon={<Gift className="h-8 w-8 text-[#2563EB]" />}
            title={isAr ? 'لا توجد جوائز مسجلة' : 'No prizes configured yet'}
            description={isAr ? 'ستظهر الجوائز هنا بمجرد إضافتها من قبل المنظّم.' : 'Prizes will appear here once added by the organizer.'}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {prizes.map((p) => (
              <div key={p.id} className="rounded-2xl border border-[#DBEAFE] bg-white/80 p-4 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-[#7C3AED]">
                    {p.rankTarget ? `#${p.rankTarget}` : 'Award'}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => void deletePrize(p.id).then(loadData)}
                      className="text-red-500 hover:text-red-700"
                      aria-label="Delete prize"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <h3 className="font-display font-semibold text-[#0F172A]">{p.title}</h3>
                <p className="text-sm font-bold text-[#2563EB]">{p.valueDisplay}</p>
                <p className="text-[11px] uppercase text-[#64748B]">{p.type.replace('_', ' ')}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={`${CARD_CLS} p-5 space-y-4`}>
        <h2 className="font-display text-base font-semibold text-[#0F172A]">
          {isAr ? 'متابعة تسليم الجوائز' : 'Award Fulfillment Tracking'}
        </h2>
        {awards.length === 0 ? (
          <p className="text-sm text-[#64748B]">{isAr ? 'لا توجد جوائز معيّنة بعد.' : 'No prize awards assigned yet.'}</p>
        ) : (
          <div className="space-y-3">
            {awards.map((award) => (
              <div key={award.id} className="rounded-2xl border border-[#DBEAFE] bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-[#0F172A]">
                      {award.prizeTitle} — {award.recipientLeadName}
                    </h3>
                    {award.notes && <p className="text-xs text-[#64748B]">{award.notes}</p>}
                  </div>
                  <StatusChip
                    tone={award.status === 'received' || award.status === 'delivered' ? 'success' : award.status === 'unclaimed' ? 'danger' : 'warning'}
                  >
                    {formatPrizeFulfillmentStatus(award.status, locale)}
                  </StatusChip>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <select
                    value={statusUpdates[award.id] || award.status}
                    onChange={(e) =>
                      setStatusUpdates((prev) => ({
                        ...prev,
                        [award.id]: e.target.value as PrizeFulfillmentStatus
                      }))
                    }
                    className={SELECT_CLS}
                  >
                    {(canManage || isSponsor) ? (
                      <>
                        <option value="pending">{formatPrizeFulfillmentStatus('pending', locale)}</option>
                        <option value="contacted">{formatPrizeFulfillmentStatus('contacted', locale)}</option>
                        <option value="in_progress">{formatPrizeFulfillmentStatus('in_progress', locale)}</option>
                        <option value="delivered">{formatPrizeFulfillmentStatus('delivered', locale)}</option>
                        <option value="unclaimed">{formatPrizeFulfillmentStatus('unclaimed', locale)}</option>
                      </>
                    ) : (
                      <option value="received">{formatPrizeFulfillmentStatus('received', locale)}</option>
                    )}
                  </select>
                  <input
                    value={noteUpdates[award.id] || ''}
                    onChange={(e) => setNoteUpdates((prev) => ({ ...prev, [award.id]: e.target.value }))}
                    placeholder={isAr ? 'ملاحظة أو رقم تتبع...' : 'Update note or reference...'}
                    className={INPUT_CLS}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleFulfillmentUpdate(award)}
                    className={BTN_SECONDARY_CLS}
                  >
                    {isAr ? 'تحديث الحالة' : 'Update Status'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
