import type { CertificateType } from '../types/domain';
import { sha256Hex } from './validation.ts';

const CERT_PREFIX_BY_TYPE: Record<CertificateType, string> = {
  participant: 'PART',
  winner: 'WIN',
  judge: 'JUDG',
  organizer: 'ORGN'
};

export function buildCertificateId(params: {
  type: CertificateType;
  hackathonId: string;
  recipientUid: string;
  revision?: number;
}): string {
  const prefix = CERT_PREFIX_BY_TYPE[params.type] || 'CERT';
  const cleanHack = params.hackathonId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10).toUpperCase();
  const cleanUid = params.recipientUid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10).toUpperCase();
  const rev = Math.max(1, Math.floor(params.revision ?? 1));
  return `HM-${prefix}-${cleanHack}-${cleanUid}-R${rev}`;
}

export async function computeCertificateVerificationDigest(params: {
  certificateId: string;
  hackathonId: string;
  recipientUid: string;
  recipientName: string;
  type: CertificateType;
  issuedAtIso: string;
  rank?: number;
  revision?: number;
}): Promise<string> {
  const canonical = JSON.stringify({
    certificateId: params.certificateId,
    hackathonId: params.hackathonId,
    recipientUid: params.recipientUid,
    recipientName: params.recipientName.trim(),
    type: params.type,
    issuedAtIso: params.issuedAtIso,
    rank: params.rank ?? null,
    revision: params.revision ?? 1
  });
  return sha256Hex(`hackmind_cert_v1:${canonical}`);
}

export function buildCertificateVerificationUrl(
  certificateId: string,
  origin?: string
): string {
  const safeId = encodeURIComponent(certificateId.trim());
  if (origin && /^https?:\/\//i.test(origin)) {
    return `${origin.replace(/\/+$/, '')}/certificates/${safeId}`;
  }
  return `/certificates/${safeId}`;
}
