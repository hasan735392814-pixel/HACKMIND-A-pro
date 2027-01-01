import { describe, expect, it } from 'vitest';
import {
  buildCertificateId,
  buildCertificateVerificationUrl,
  computeCertificateVerificationDigest
} from '../../src/utils/certificates';
import {
  buildAppealsCsv,
  buildCertificatesCsv,
  buildParticipantsCsv,
  buildPrizeAwardsCsv
} from '../../src/utils/csvExport';

describe('certificates & CWE-1236 CSV exports', () => {
  it('generates deterministic certificate IDs and SHA-256 verification digests', async () => {
    const id = buildCertificateId({
      type: 'winner',
      hackathonId: 'hack_ai_2027',
      recipientUid: 'user_abc123',
      revision: 2
    });
    expect(id).toMatch(/^HM-WIN-[A-Z0-9]+-[A-Z0-9]+-R2$/);

    const digest1 = await computeCertificateVerificationDigest({
      certificateId: id,
      hackathonId: 'hack_ai_2027',
      recipientUid: 'user_abc123',
      recipientName: 'Ada Lovelace',
      type: 'winner',
      issuedAtIso: '2027-05-20T00:00:00.000Z',
      rank: 1,
      revision: 2
    });
    const digest2 = await computeCertificateVerificationDigest({
      certificateId: id,
      hackathonId: 'hack_ai_2027',
      recipientUid: 'user_abc123',
      recipientName: 'Ada Lovelace',
      type: 'winner',
      issuedAtIso: '2027-05-20T00:00:00.000Z',
      rank: 1,
      revision: 2
    });
    expect(digest1).toMatch(/^[a-f0-9]{64}$/);
    expect(digest1).toBe(digest2);

    const url = buildCertificateVerificationUrl(id, 'https://hackmind-ai-pro.ai.studio/');
    expect(url).toBe(`https://hackmind-ai-pro.ai.studio/certificates/${encodeURIComponent(id)}`);
  });

  it('neutralizes CSV formula injection (CWE-1236) across all new exports', () => {
    const participantsCsv = buildParticipantsCsv([
      {
        id: 'reg_1',
        hackathonId: 'h1',
        organizerId: 'o1',
        userId: 'u1',
        userName: '=CMD|"/C calc"!A0',
        userTitle: 'Builder',
        preferredTrack: '+SUM(1,1)',
        motivation: 'hello',
        status: 'approved'
      }
    ]);
    expect(participantsCsv).toContain("'=CMD");
    expect(participantsCsv).toContain("'+SUM");

    const certsCsv = buildCertificatesCsv([
      {
        id: 'HM-WIN-1',
        hackathonId: 'h1',
        hackathonTitle: 'AI Hack',
        organizerId: 'o1',
        recipientUid: 'u1',
        recipientName: '@malicious',
        type: 'winner',
        status: 'issued',
        revision: 1,
        verificationDigest: 'a'.repeat(64),
        issuedByUid: 'o1',
        issuedByName: 'Org',
        issuedAtIso: '2027-05-20T00:00:00Z'
      }
    ]);
    expect(certsCsv).toContain("'@malicious");

    const awardsCsv = buildPrizeAwardsCsv([
      {
        id: 'aw_1',
        prizeId: 'p1',
        prizeTitle: 'Grand Prize',
        hackathonId: 'h1',
        organizerId: 'o1',
        submissionId: 'sub_1',
        teamId: 'team_1',
        teamName: 'Team Alpha',
        recipientLeadUid: 'u1',
        recipientLeadName: '-cmd',
        status: 'delivered',
        notes: '',
        updatedByUid: 'o1',
        history: []
      }
    ]);
    expect(awardsCsv).toContain("'-cmd");

    const appealsCsv = buildAppealsCsv([
      {
        id: 'apl_1',
        hackathonId: 'h1',
        organizerId: 'o1',
        appellantUid: 'u1',
        appellantName: 'Bob',
        category: 'scoring',
        title: 'Score Dispute',
        description: 'Details',
        evidenceUrls: [],
        status: 'submitted',
        decisionSummary: '=HYPERLINK("http://evil")',
        history: []
      }
    ]);
    expect(appealsCsv).toContain("'=HYPERLINK");
  });
});
