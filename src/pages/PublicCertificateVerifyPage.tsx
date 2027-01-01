import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, ShieldAlert, ArrowLeft } from 'lucide-react';
import { apiVerifyCertificatePublic } from '../services/platform/platformApi';
import { CARD_CLS, StatusChip } from '../components/common/SaaSUi';
import { BrandLogo } from '../components/common/BrandLogo';

type VerifyResponse = Awaited<ReturnType<typeof apiVerifyCertificatePublic>>;

export function PublicCertificateVerifyPage() {
  const { certificateId } = useParams<{ certificateId: string }>();
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<VerifyResponse | null>(null);

  useEffect(() => {
    if (!certificateId) return;
    let active = true;
    void apiVerifyCertificatePublic(certificateId)
      .then((res) => {
        if (active) setResult(res);
      })
      .catch(() => {
        if (active) setResult({ valid: false, error: 'Verification service temporarily unavailable.' });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [certificateId]);

  const cert = result?.certificate;

  return (
    <div className="min-h-screen bg-[#EFF6FF] ml-ambient-canvas flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-xl space-y-6">
        <div className="flex items-center justify-between">
          <BrandLogo />
          <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] hover:underline">
            <ArrowLeft className="h-3.5 w-3.5" />
            Home
          </Link>
        </div>

        <div className={`${CARD_CLS} p-8 space-y-5`}>
          <h1 className="font-display text-2xl font-bold text-[#0F172A]">Certificate Verification</h1>

          {loading ? (
            <p className="text-sm text-[#64748B]">Verifying authenticity against server records...</p>
          ) : cert ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                {result?.valid ? (
                  <CheckCircle2 className="h-8 w-8 text-emerald-600 shrink-0" />
                ) : (
                  <ShieldAlert className="h-8 w-8 text-red-600 shrink-0" />
                )}
                <div>
                  <StatusChip tone={result?.valid ? 'success' : 'danger'}>
                    {result?.valid ? 'AUTHENTIC & VALID' : cert.status.toUpperCase()}
                  </StatusChip>
                  <p className="text-xs text-[#64748B] mt-1">
                    Certificate ID: <span className="font-mono">{cert.id}</span>
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#EFF6FF] text-sm">
                <div>
                  <dt className="text-xs text-[#64748B]">Recipient</dt>
                  <dd className="font-semibold text-[#0F172A]">{cert.recipientName}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[#64748B]">Type</dt>
                  <dd className="font-semibold text-[#0F172A] capitalize">{cert.type}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[#64748B]">Hackathon</dt>
                  <dd className="font-semibold text-[#2563EB]">{cert.hackathonTitle}</dd>
                </div>
                {cert.projectTitle && (
                  <div>
                    <dt className="text-xs text-[#64748B]">Project</dt>
                    <dd className="font-medium text-[#0F172A]">{cert.projectTitle}</dd>
                  </div>
                )}
                {cert.rank !== undefined && (
                  <div>
                    <dt className="text-xs text-[#64748B]">Rank</dt>
                    <dd className="font-medium text-[#0F172A]">#{cert.rank}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-[#64748B]">Issued At</dt>
                  <dd className="font-mono text-xs text-[#0F172A]">{cert.issuedAtIso}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[#64748B]">Revision</dt>
                  <dd className="font-mono text-xs text-[#0F172A]">v{cert.revision}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[#64748B]">SHA-256 Verification Digest</dt>
                  <dd className="font-mono text-[11px] break-all text-[#0F172A] bg-[#F8FAFC] p-2 rounded-lg border border-[#DBEAFE]">
                    {cert.verificationDigest}
                  </dd>
                </div>
              </dl>

              {cert.revokedReason && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  Revocation Reason: {cert.revokedReason}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-4">
              <ShieldAlert className="h-5 w-5 shrink-0" />
              <span>{result?.error || 'Certificate ID was not found in our official registry.'}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
