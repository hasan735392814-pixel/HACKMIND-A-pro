import { describe, expect, it } from 'vitest';
import {
  parseStrictBoundaryDate,
  validateHackathonDatesAndPolicy,
  validateHackathonStatusTransition
} from '../../src/utils/hackathonLifecycleValidation';
import {
  sanitizeUploadFilename,
  validateSubmissionAttachmentMetadata,
  validateSubmissionLinks
} from '../../src/utils/submissionSecurity';

describe('hackathonLifecycleValidation', () => {
  it('parses YYYY-MM-DD end-of-day boundary accurately in UTC', () => {
    const dt = parseStrictBoundaryDate('2027-06-15', 'end');
    expect(dt).not.toBeNull();
    expect(dt?.toISOString()).toBe('2027-06-15T23:59:59.999Z');
    expect(parseStrictBoundaryDate('not-a-date', 'end')).toBeNull();
  });

  it('rejects publishing a hackathon without registration and submission deadlines', () => {
    const res = validateHackathonDatesAndPolicy({
      status: 'published',
      startDate: '2027-05-01',
      endDate: '2027-05-10'
    });
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('rejects out-of-order dates and invalid late-submission window', () => {
    const res = validateHackathonDatesAndPolicy({
      status: 'published',
      startDate: '2027-05-10',
      endDate: '2027-05-05',
      registrationDeadline: '2027-05-12',
      submissionDeadline: '2027-05-08',
      allowLateSubmissions: true,
      lateSubmissionDeadline: '2027-05-07',
      latePenaltyPercent: 120
    });
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('accepts a well-formed published hackathon with late submissions and appeal deadline', () => {
    const res = validateHackathonDatesAndPolicy({
      status: 'published',
      startDate: '2027-05-01',
      endDate: '2027-05-10',
      registrationDeadline: '2027-05-05',
      submissionDeadline: '2027-05-09',
      allowLateSubmissions: true,
      lateSubmissionDeadline: '2027-05-10',
      latePenaltyPercent: 10,
      appealDeadline: '2027-05-15'
    });
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('enforces safe lifecycle status transitions including cancelled and archived', () => {
    expect(
      validateHackathonStatusTransition({
        currentStatus: 'draft',
        nextStatus: 'published',
        isAdmin: false
      }).allowed
    ).toBe(true);
    expect(
      validateHackathonStatusTransition({
        currentStatus: 'published',
        nextStatus: 'cancelled',
        isAdmin: false
      }).allowed
    ).toBe(true);
    expect(
      validateHackathonStatusTransition({
        currentStatus: 'completed',
        nextStatus: 'archived',
        isAdmin: false
      }).allowed
    ).toBe(true);
    expect(
      validateHackathonStatusTransition({
        currentStatus: 'completed',
        nextStatus: 'draft',
        isAdmin: false
      }).allowed
    ).toBe(false);
    expect(
      validateHackathonStatusTransition({
        currentStatus: 'archived',
        nextStatus: 'published',
        isAdmin: false
      }).allowed
    ).toBe(false);
    expect(
      validateHackathonStatusTransition({
        currentStatus: 'completed',
        nextStatus: 'cancelled',
        isAdmin: false,
        resultsPublished: true
      }).allowed
    ).toBe(false);
  });
});

describe('submissionSecurity', () => {
  it('validates GitHub repository URLs and rejects embedded credentials', () => {
    const ok = validateSubmissionLinks({
      githubUrl: 'https://github.com/octocat/hello-world',
      demoUrl: 'https://example.com/demo',
      requireGitHubUrl: true
    });
    expect(ok.valid).toBe(true);

    const badHost = validateSubmissionLinks({
      githubUrl: 'https://evil.example.com/octocat/hello-world',
      requireGitHubUrl: true
    });
    expect(badHost.valid).toBe(false);

    const creds = validateSubmissionLinks({
      githubUrl: 'https://user:secret@github.com/octocat/hello-world',
      requireGitHubUrl: true
    });
    expect(creds.valid).toBe(false);
  });

  it('sanitizes filenames and validates safe attachment metadata', () => {
    expect(sanitizeUploadFilename('../../etc/passwd')).toBe('passwd');
    expect(
      validateSubmissionAttachmentMetadata({
        name: 'pitch-deck.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2 * 1024 * 1024
      }).valid
    ).toBe(true);
    expect(
      validateSubmissionAttachmentMetadata({
        name: 'malware.exe',
        mimeType: 'application/x-msdownload',
        sizeBytes: 1024
      }).valid
    ).toBe(false);
  });
});
