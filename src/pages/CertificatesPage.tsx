import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import { Award, CheckCircle2, ExternalLink, Printer, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  listAllCertificatesAdmin,
  listCertificatesByHackathon,
  listCertificatesForUser,
  listVisibleHackathons
} from '../services/firebase/firestoreService';
import { apiIssueCertificate, apiRevokeCertificate } from '../services/platform/platformApi';
import { buildCertificateVerificationUrl } from '../utils/certificates';
import { formatCertificateType } from '../i18n/statusLabels';
import type { Certificate, CertificateType, Hackathon } from '../types/domain';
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

export function CertificatesPage() {
  const { user, profile, isAdmin } = useAuth();
  const { locale } = useLanguage();
  const isAr = locale === 'ar';
  const approvedRole = profile?.approvedRole;
  const canIssue = isAdmin || approvedRole === 'organizer';

  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [qrMap, setQrMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [hackathonId, setHackathonId] = useState('');
  const [recipientUid, setRecipientUid] = useState('');
  const [certType, setCertType] = useState<CertificateType>('participant');
  const [selectedCert, setSelectedCert] = useState<Certificate | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const hacks = await listVisibleHackathons(user.uid, isAdmin);
      setHackathons(hacks);
      setHackathonId((prev) => prev || hacks[0]?.id || '');

      let certs: Certificate[] = [];
      if (isAdmin) {
        certs = await listAllCertificatesAdmin();
      } else if (approvedRole === 'organizer') {
        const ownHacks = hacks.filter((h) => h.organizerId === user.uid);
        const perHack = await Promise.all(
          ownHacks.slice(0, 10).map((h) => listCertificatesByHackathon(h.id, user.uid))
        );
        const mine = await listCertificatesForUser(user.uid);
        const merged = new Map<string, Certificate>();
        [...mine, ...perHack.flat()].forEach((c) => merged.set(c.id, c));
        certs = Array.from(merged.values());
      } else {
        certs = await listCertificatesForUser(user.uid);
      }

      setCertificates(certs);

      const nextQr: Record<string, string> = {};
      await Promise.all(
        certs.map(async (c) => {
          const url = buildCertificateVerificationUrl(c.id, window.location.origin);
          try {
            nextQr[c.id] = await QRCode.toDataURL(url, { width: 140, margin: 1 });
          } catch {
            // Skip QR on unexpected encoding error
          }
        })
      );
      setQrMap(nextQr);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load certificates.');
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, approvedRole]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hackathonId || !recipientUid.trim()) {
      setError(isAr ? 'اختر الهاكاثون ومعرّف المستلم.' : 'Select a hackathon and enter recipient UID.');
      return;
    }
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiIssueCertificate({
        hackathonId,
        recipientUid: recipientUid.trim(),
        type: certType
      });
      setSuccess(
        isAr
          ? `تم إصدار الشهادة بنجاح (${res.certificate.id}).`
          : `Certificate issued successfully (${res.certificate.id}).`
      );
      setRecipientUid('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue certificate.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (cert: Certificate) => {
    if (!revokeReason.trim()) {
      setError(isAr ? 'يرجى إدخال سبب الإلغاء.' : 'Please provide a revocation reason.');
      return;
    }
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await apiRevokeCertificate({ certificateId: cert.id, reason: revokeReason.trim() });
      setSuccess(isAr ? 'تم إلغاء الشهادة.' : 'Certificate revoked.');
      setSelectedCert(null);
      setRevokeReason('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke certificate.');
    } finally {
      setBusy(false);
    }
  };

  const handleReissue = async (cert: Certificate) => {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiIssueCertificate({
        hackathonId: cert.hackathonId,
        recipientUid: cert.recipientUid,
        type: cert.type,
        reissuedFromId: cert.id
      });
      setSuccess(
        isAr
          ? `تمت إعادة إصدار الشهادة (${res.certificate.id}).`
          : `Certificate reissued (${res.certificate.id}).`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reissue certificate.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAr ? 'الشهادات الرقمية الموثّقة' : 'Verified Digital Certificates'}
        description={
          isAr
            ? 'شهادات صادرة من الخادم مع بصمة SHA-256 ورمز QR للتحقق العام الفوري.'
            : 'Server-issued certificates protected by SHA-256 digests and scannable QR verification.'
        }
        actions={
          <button
            type="button"
            onClick={() => window.print()}
            className={`${BTN_SECONDARY_CLS} inline-flex items-center gap-2 print:hidden`}
          >
            <Printer className="h-4 w-4" />
            {isAr ? 'طباعة / PDF' : 'Print / PDF'}
          </button>
        }
      />

      {error && <StatusAlert tone="error">{error}</StatusAlert>}
      {success && <StatusAlert tone="success">{success}</StatusAlert>}

      {canIssue && (
        <form onSubmit={(e) => void handleIssue(e)} className={`${CARD_CLS} p-5 space-y-4 print:hidden`}>
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">
            {isAr ? 'إصدار شهادة جديدة' : 'Issue Verified Certificate'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select value={hackathonId} onChange={(e) => setHackathonId(e.target.value)} className={SELECT_CLS}>
              {hackathons.map((h) => (
                <option key={h.id} value={h.id}>{h.title}</option>
              ))}
            </select>
            <input
              type="text"
              value={recipientUid}
              onChange={(e) => setRecipientUid(e.target.value)}
              placeholder={isAr ? 'معرّف المستلم (UID)' : 'Recipient UID'}
              className={INPUT_CLS}
            />
            <select value={certType} onChange={(e) => setCertType(e.target.value as CertificateType)} className={SELECT_CLS}>
              <option value="participant">{formatCertificateType('participant', locale)}</option>
              <option value="winner">{formatCertificateType('winner', locale)}</option>
              <option value="judge">{formatCertificateType('judge', locale)}</option>
              <option value="organizer">{formatCertificateType('organizer', locale)}</option>
            </select>
            <button type="submit" disabled={busy} className={BTN_PRIMARY_CLS}>
              {busy ? (isAr ? 'جارٍ الإصدار...' : 'Issuing...') : isAr ? 'إصدار الشهادة' : 'Issue Certificate'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className={`${CARD_CLS} p-8 text-center text-sm text-[#64748B]`}>
          {isAr ? 'جارٍ تحميل الشهادات...' : 'Loading certificates...'}
        </div>
      ) : certificates.length === 0 ? (
        <EmptyStateCard
          icon={<Award className="h-8 w-8 text-[#2563EB]" />}
          title={isAr ? 'لا توجد شهادات حتى الآن' : 'No certificates issued yet'}
          description={
            isAr
              ? 'ستظهر شهاداتك الرقمية الموثّقة هنا فور إصدارها من المنظّم.'
              : 'Your verified digital certificates will appear here once issued by the hackathon organizer.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {certificates.map((cert) => (
            <div key={cert.id} className={`${CARD_CLS} p-6 flex flex-col justify-between gap-4 border-2 border-[#DBEAFE]`}>
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusChip
                      tone={cert.status === 'issued' ? 'success' : cert.status === 'revoked' ? 'danger' : 'warning'}
                    >
                      {cert.status.toUpperCase()}
                    </StatusChip>
                    <span className="text-xs font-medium text-[#64748B]">
                      {formatCertificateType(cert.type, locale)}
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#0F172A]">{cert.recipientName}</h3>
                  <p className="text-sm text-[#2563EB] font-medium">{cert.hackathonTitle}</p>
                  {cert.projectTitle && (
                    <p className="text-xs text-[#64748B]">
                      {isAr ? 'المشروع:' : 'Project:'} {cert.projectTitle}
                      {cert.rank ? ` · #${cert.rank}` : ''}
                    </p>
                  )}
                  <p className="text-[11px] font-mono text-[#64748B] pt-1">ID: {cert.id}</p>
                  <p className="text-[11px] font-mono text-[#64748B] truncate max-w-[260px]">
                    SHA-256: {cert.verificationDigest}
                  </p>
                </div>
                {qrMap[cert.id] && (
                  <img
                    src={qrMap[cert.id]}
                    alt={`QR verification code for ${cert.id}`}
                    className="h-24 w-24 shrink-0 rounded-lg border border-[#DBEAFE] bg-white p-1"
                  />
                )}
              </div>

              {cert.revokedReason && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>{cert.revokedReason}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#EFF6FF] print:hidden">
                <Link
                  to={`/certificates/${encodeURIComponent(cert.id)}`}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] hover:underline"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {isAr ? 'صفحة التحقق العامة' : 'Public Verify Page'}
                  <ExternalLink className="h-3 w-3" />
                </Link>

                {canIssue && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleReissue(cert)}
                      className={`${BTN_SECONDARY_CLS} !py-1.5 !px-3 !text-xs inline-flex items-center gap-1`}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {isAr ? 'إعادة إصدار' : 'Reissue'}
                    </button>
                    {cert.status === 'issued' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setSelectedCert(cert)}
                        className="rounded-full border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                      >
                        {isAr ? 'إلغاء' : 'Revoke'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {selectedCert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 print:hidden">
          <div className={`${CARD_CLS} w-full max-w-md p-6 space-y-4 bg-white`}>
            <h3 className="font-display text-base font-bold text-[#0F172A]">
              {isAr ? 'إلغاء الشهادة' : 'Revoke Certificate'}
            </h3>
            <p className="text-xs font-mono text-[#64748B]">{selectedCert.id}</p>
            <textarea
              rows={3}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder={isAr ? 'اكتب سبب إلغاء الشهادة...' : 'Provide reason for revocation...'}
              className={INPUT_CLS}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedCert(null);
                  setRevokeReason('');
                }}
                className={BTN_SECONDARY_CLS}
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevoke(selectedCert)}
                className="rounded-full bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                {isAr ? 'تأكيد الإلغاء' : 'Confirm Revocation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
