import { describe, expect, it } from 'vitest';
import type { HackathonRegistration } from '../../src/types/domain';
import {
  checkSubmissionDeadlineWindow,
  evaluateRegistrationCapacity,
  selectNextWaitlistCandidate
} from '../../src/utils/registrationCapacity';

function makeReg(
  overrides: Partial<HackathonRegistration> & Pick<HackathonRegistration, 'id' | 'status'>
): HackathonRegistration {
  return {
    hackathonId: 'h1',
    organizerId: 'o1',
    userId: `u_${overrides.id}`,
    userName: `User ${overrides.id}`,
    userTitle: 'Builder',
    preferredTrack: 'AI',
    motivation: 'Build something impactful',
    ...overrides
  };
}

describe('registrationCapacity & waitlist', () => {
  it('approves automatically when capacity is open', () => {
    const res = evaluateRegistrationCapacity({
      maxParticipants: 10,
      waitlistEnabled: true,
      registrationApprovalMode: 'auto',
      currentApprovedCount: 4,
      currentWaitlistCount: 0
    });
    expect(res.status).toBe('approved');
    expect(res.capacityReached).toBe(false);
    expect(res.remainingSlots).toBe(6);
  });

  it('waitlists when full and waitlistEnabled is true', () => {
    const res = evaluateRegistrationCapacity({
      maxParticipants: 10,
      waitlistEnabled: true,
      registrationApprovalMode: 'auto',
      currentApprovedCount: 10,
      currentWaitlistCount: 3
    });
    expect(res.status).toBe('waitlisted');
    expect(res.capacityReached).toBe(true);
    expect(res.waitlistPosition).toBe(4);
  });

  it('rejects capacity overflow when waitlist is disabled', () => {
    const res = evaluateRegistrationCapacity({
      maxParticipants: 10,
      waitlistEnabled: false,
      registrationApprovalMode: 'auto',
      currentApprovedCount: 10,
      currentWaitlistCount: 0
    });
    expect(res.status).toBe('rejected');
    expect(res.capacityReached).toBe(true);
  });

  it('selects FIFO next waitlist candidate', () => {
    const candidate = selectNextWaitlistCandidate([
      makeReg({ id: 'r3', status: 'waitlisted', waitlistPosition: 3 }),
      makeReg({ id: 'r1', status: 'approved', waitlistPosition: 1 }),
      makeReg({ id: 'r2', status: 'waitlisted', waitlistPosition: 2 })
    ]);
    expect(candidate?.id).toBe('r2');
  });

  it('fails closed when submission deadline is missing and enforces late window penalty', () => {
    const missing = checkSubmissionDeadlineWindow({
      hackathon: {
        status: 'published',
        submissionDeadline: ''
      }
    });
    expect(missing.allowed).toBe(false);

    const lateOk = checkSubmissionDeadlineWindow({
      hackathon: {
        status: 'published',
        submissionDeadline: '2027-05-01T12:00:00Z',
        allowLateSubmissions: true,
        lateSubmissionDeadline: '2027-05-02T12:00:00Z',
        latePenaltyPercent: 15
      },
      now: new Date('2027-05-01T14:00:00Z')
    });
    expect(lateOk.allowed).toBe(true);
    expect(lateOk.isLate).toBe(true);
    expect(lateOk.lateByMinutes).toBe(120);
    expect(lateOk.appliedPenaltyPercent).toBe(15);

    const closed = checkSubmissionDeadlineWindow({
      hackathon: {
        status: 'published',
        submissionDeadline: '2027-05-01T12:00:00Z',
        allowLateSubmissions: false
      },
      now: new Date('2027-05-01T12:01:00Z')
    });
    expect(closed.allowed).toBe(false);
  });
});
