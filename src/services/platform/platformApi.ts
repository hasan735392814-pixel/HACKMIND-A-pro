import { auth, getAppCheckHeaderToken } from '../firebase/config';
import type { Certificate, CertificateType, HackathonRegistration } from '../../types/domain';

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  const currentUser = auth?.currentUser;
  if (currentUser) {
    const idToken = await currentUser.getIdToken();
    headers.Authorization = `Bearer ${idToken}`;
  }
  if (typeof getAppCheckHeaderToken === 'function') {
    const appCheckToken = await getAppCheckHeaderToken().catch(() => null);
    if (appCheckToken) {
      headers['X-Firebase-AppCheck'] = appCheckToken;
    }
  }
  return headers;
}

export class PlatformApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'PlatformApiError';
    this.status = status;
  }
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new PlatformApiError(data.error || `Request failed with status ${res.status}`, res.status);
  }
  return data;
}

export async function apiRegisterWithCapacity(params: {
  hackathonId: string;
  userName: string;
  userTitle: string;
  preferredTrack: string;
  motivation: string;
  termsAccepted: boolean;
  termsVersion: string;
}): Promise<{
  ok: true;
  registrationId: string;
  status: HackathonRegistration['status'];
  waitlistPosition?: number;
  remainingSlots: number | null;
}> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/registrations/register', {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  return parseJsonResponse(res);
}

export async function apiPromoteWaitlist(hackathonId: string): Promise<{
  ok: true;
  promoted: boolean;
  registrationId?: string;
  userId?: string;
}> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/registrations/promote-waitlist', {
    method: 'POST',
    headers,
    body: JSON.stringify({ hackathonId })
  });
  return parseJsonResponse(res);
}

export async function apiCheckInRegistration(params: {
  registrationId: string;
  attendanceStatus: 'checked_in' | 'no_show' | 'not_checked_in';
}): Promise<{ ok: true }> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/registrations/check-in', {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  return parseJsonResponse(res);
}

export async function apiIssueCertificate(params: {
  hackathonId: string;
  recipientUid: string;
  type: CertificateType;
  reissuedFromId?: string;
}): Promise<{ ok: true; certificate: Certificate }> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/certificates/issue', {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  return parseJsonResponse(res);
}

export async function apiRevokeCertificate(params: {
  certificateId: string;
  reason: string;
}): Promise<{ ok: true }> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/certificates/revoke', {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  return parseJsonResponse(res);
}

export async function apiVerifyCertificatePublic(certificateId: string): Promise<{
  valid: boolean;
  certificate?: {
    id: string;
    hackathonId: string;
    hackathonTitle: string;
    recipientName: string;
    type: CertificateType;
    rank?: number;
    track?: string;
    projectTitle?: string;
    status: Certificate['status'];
    revision: number;
    issuedAtIso: string;
    verificationDigest: string;
    revokedReason?: string;
  };
  error?: string;
}> {
  const res = await fetch(`/api/certificates/verify/${encodeURIComponent(certificateId)}`, {
    method: 'GET'
  });
  if (res.status === 404) {
    return { valid: false, error: 'Certificate not found.' };
  }
  return parseJsonResponse(res);
}

export async function apiExportMyData(): Promise<Record<string, unknown>> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/privacy/export-my-data', {
    method: 'GET',
    headers
  });
  return parseJsonResponse(res);
}

export async function apiRequestAccountDeletion(reason: string): Promise<{
  ok: true;
  requestId: string;
  status: string;
}> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/privacy/request-account-deletion', {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason })
  });
  return parseJsonResponse(res);
}
