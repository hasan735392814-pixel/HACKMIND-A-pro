import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bug, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import type { User } from 'firebase/auth';
import { getFirebaseConfigStatus } from '../../services/firebase/config';
import {
  inspectCompositeRegistrationForDiagnostics,
  inspectUserRegistrationsForDiagnostics,
  type CompositeVerificationDiagnosticResult,
  type UserRegistrationsDiagnosticResult
} from '../../services/firebase/firestoreService';
import type { Hackathon, HackathonRegistration } from '../../types/domain';
import {
  analyzeRegistrationDiagnostics,
  formatDiagnosticTimestamp
} from '../../utils/registrationDiagnostics';

interface RegistrationDiagnosticPanelProps {
  user: User | null;
  emailVerified: boolean;
  selectedHackathonId: string;
  selectedHackathon: Hackathon | undefined;
  builderStateRegistrations: HackathonRegistration[];
}

export function RegistrationDiagnosticPanel({
  user,
  emailVerified,
  selectedHackathonId,
  selectedHackathon,
  builderStateRegistrations
}: RegistrationDiagnosticPanelProps) {
  const [running, setRunning] = useState(false);
  const [lastRunAt, setLastRunAt] = useState<string>('');
  const [queryResult, setQueryResult] = useState<UserRegistrationsDiagnosticResult | null>(null);
  const [compositeResult, setCompositeResult] =
    useState<CompositeVerificationDiagnosticResult | null>(null);

  const fbConfig = getFirebaseConfigStatus();

  const fetchDiagnosticResults = useCallback(async () => {
    if (!user) return null;
    const [regDiag, compDiag] = await Promise.all([
      inspectUserRegistrationsForDiagnostics(user.uid),
      inspectCompositeRegistrationForDiagnostics(user.uid, selectedHackathonId)
    ]);
    return { regDiag, compDiag, checkedAt: new Date().toISOString() };
  }, [user, selectedHackathonId]);

  const runDiagnostics = useCallback(async () => {
    if (!user) return;
    setRunning(true);
    try {
      const res = await fetchDiagnosticResults();
      if (!res) return;
      setQueryResult(res.regDiag);
      setCompositeResult(res.compDiag);
      setLastRunAt(res.checkedAt);
    } finally {
      setRunning(false);
    }
  }, [fetchDiagnosticResults, user]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const res = await fetchDiagnosticResults();
      if (!active || !res) return;
      setQueryResult(res.regDiag);
      setCompositeResult(res.compDiag);
      setLastRunAt(res.checkedAt);
    })();
    return () => {
      active = false;
    };
  }, [fetchDiagnosticResults, emailVerified, builderStateRegistrations.length]);

  // Diagnostic Access Control: Only render for authenticated users inspecting their own UID.
  if (!user) {
    return null;
  }

  const analysis =
    queryResult && compositeResult
      ? analyzeRegistrationDiagnostics({
          uid: user.uid,
          emailVerified,
          selectedHackathonId,
          queryResult,
          compositeResult,
          builderStateRegistrations
        })
      : null;

  return (
    <section
      aria-label="Temporary Registration Diagnostic Panel"
      className="ml-card rounded-[18px] border border-[#E2E8F0] bg-[#FFFFFF] p-5 space-y-5 text-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bug className="h-4 w-4 text-amber-600" />
            <h2 className="font-display text-sm font-bold text-[#0F172A]">
              Temporary Registration Diagnostic Panel (Read-Only)
            </h2>
            <span className="rounded-full bg-[#E0F2FE] border border-[#0EA5E9]/25 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#0284C7]">
              NO WRITES · SELF-UID ONLY
            </span>
          </div>
          <p className="text-[11px] text-[#64748B]">
            Reads only your authenticated account&apos;s registration documents and surfaces raw
            Firestore errors without modifying data or rules.
            {lastRunAt ? ` Last checked: ${lastRunAt}` : ''}
          </p>
        </div>

        <button
          type="button"
          disabled={running}
          onClick={() => void runDiagnostics()}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:border-[#0EA5E9]/50 hover:bg-[#F8FAFC] disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-[#0EA5E9] ${running ? 'animate-spin' : ''}`} />
          <span>{running ? 'Inspecting...' : 'Re-run Read-Only Check'}</span>
        </button>
      </div>

      {/* 1. Authenticated User & 2. Selected Hackathon */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-[18px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-1.5">
          <div className="font-semibold text-[#0F172A]">
            1. Current Authenticated User
          </div>
          <div className="grid grid-cols-[150px_1fr] gap-y-1 text-[11px]">
            <span className="text-[#64748B]">Firebase Auth UID:</span>
            <span className="font-mono break-all text-[#0F172A]">{user.uid}</span>
            <span className="text-[#64748B]">Signed-in status:</span>
            <span className="font-mono text-emerald-600">Signed In</span>
            <span className="text-[#64748B]">Email verification:</span>
            <span
              className={`font-mono font-semibold ${
                emailVerified
                  ? 'text-emerald-600'
                  : 'text-[#EF4444]'
              }`}
            >
              {emailVerified ? 'Verified (true)' : 'Unverified (false)'}
            </span>
          </div>
        </div>

        <div className="rounded-[18px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-1.5">
          <div className="font-semibold text-[#0F172A]">
            2. Selected Hackathon &amp; Firestore Target
          </div>
          <div className="grid grid-cols-[150px_1fr] gap-y-1 text-[11px]">
            <span className="text-[#64748B]">Hackathon title:</span>
            <span className="font-medium text-[#0F172A]">
              {selectedHackathon?.title || '(None selected)'}
            </span>
            <span className="text-[#64748B]">Hackathon doc ID:</span>
            <span className="font-mono break-all text-[#0F172A]">
              {selectedHackathon?.id || selectedHackathonId || '(empty)'}
            </span>
            <span className="text-[#64748B]">Firestore database ID:</span>
            <span className="font-mono text-[#0F172A]">
              {fbConfig.firestoreDatabaseId} (project: {fbConfig.projectId})
            </span>
          </div>
        </div>
      </div>

      {/* 3. Registration Records Table */}
      <div className="rounded-[18px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-[#0F172A]">
            3. Registration Records (`where(&apos;userId&apos;, &apos;==&apos;, uid)`)
          </div>
          <div className="font-mono text-[11px] text-[#64748B]">
            {queryResult
              ? `Total returned: ${queryResult.records.length} · Matching selected hackathon: ${analysis?.matchingSelectedCount ?? 0}`
              : 'Loading...'}
          </div>
        </div>

        {queryResult?.errorCode && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-700 font-mono">
            <strong>Query Error:</strong> code={queryResult.errorCode} · message=
            {queryResult.errorMessage}
          </div>
        )}

        {analysis && analysis.duplicateGroups.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-800 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>Duplicate Registration Records Detected ({analysis.duplicateGroups.length} group(s)):</span>
            </div>
            {analysis.duplicateGroups.map((grp) => (
              <div key={grp.key} className="font-mono text-[11px] ps-5 text-[#0F172A]">
                hackathonId={grp.hackathonId} · userId={grp.userId} → {grp.records.length} docs:{' '}
                {grp.records.map((r) => `${r.docId} (${r.status})`).join(' | ')}
                {grp.hasMixedStatuses ? ' [MIXED STATUSES]' : ''}
              </div>
            ))}
          </div>
        )}

        {queryResult && !queryResult.errorCode && queryResult.records.length === 0 ? (
          <p className="text-[11px] text-[#64748B] font-mono">
            Zero registration documents returned for userId=&quot;{user.uid}&quot;.
          </p>
        ) : queryResult && queryResult.records.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                  <th className="py-1.5 pe-3">Exact Doc ID</th>
                  <th className="py-1.5 pe-3">Document Path</th>
                  <th className="py-1.5 pe-3">hackathonId</th>
                  <th className="py-1.5 pe-3">userId</th>
                  <th className="py-1.5 pe-3">status</th>
                  <th className="py-1.5 pe-3">createdAt</th>
                  <th className="py-1.5">updatedAt</th>
                </tr>
              </thead>
              <tbody>
                {queryResult.records.map((rec) => {
                  const matchesSelected = Boolean(
                    selectedHackathonId && rec.hackathonId === selectedHackathonId
                  );
                  const matchesCompositeId =
                    Boolean(compositeResult?.expectedCompositeId) &&
                    rec.docId === compositeResult?.expectedCompositeId;
                  return (
                    <tr
                      key={rec.docPath}
                      className={`border-b border-[#E2E8F0] font-mono ${
                        matchesSelected
                          ? 'bg-[#E0F2FE]/60 text-[#0F172A]'
                          : 'text-[#64748B]'
                      }`}
                    >
                      <td className="py-1.5 pe-3 align-top">
                        <div>{rec.docId}</div>
                        <div className="text-[10px]">
                          {matchesSelected && (
                            <span className="text-[#0284C7] me-1.5">
                              [selected hackathon]
                            </span>
                          )}
                          {matchesCompositeId && (
                            <span className="text-emerald-600">
                              [exact composite ID]
                            </span>
                          )}
                          {rec.dataId && rec.dataId !== rec.docId && (
                            <span className="text-[#EF4444]">
                              [data.id={rec.dataId} != doc.id]
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 pe-3 align-top break-all">{rec.docPath}</td>
                      <td className="py-1.5 pe-3 align-top break-all">{rec.hackathonId}</td>
                      <td className="py-1.5 pe-3 align-top break-all">{rec.userId}</td>
                      <td className="py-1.5 pe-3 align-top font-semibold">{rec.status}</td>
                      <td className="py-1.5 pe-3 align-top whitespace-nowrap">
                        {formatDiagnosticTimestamp(rec.createdAt)}
                      </td>
                      <td className="py-1.5 align-top whitespace-nowrap">
                        {formatDiagnosticTimestamp(rec.updatedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {/* 4. Verification Diagnostics */}
      <div className="rounded-[18px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2">
        <div className="font-semibold text-[#0F172A]">
          4. Composite Verification Diagnostics (`verifyUserRegistrationApproved`)
        </div>
        {compositeResult ? (
          <div className="space-y-2 text-[11px]">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 font-mono text-[#0F172A]">
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">Expected composite ID:</span>
                <span className="break-all text-end">
                  {compositeResult.expectedCompositeId || '(none)'}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">Exact document exists:</span>
                <span>
                  {compositeResult.exists === null
                    ? 'Read Failed (see error)'
                    : String(compositeResult.exists)}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">userId matches:</span>
                <span>
                  {String(compositeResult.userIdMatches)} (stored:{' '}
                  {compositeResult.storedUserId ?? 'null'})
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">hackathonId matches:</span>
                <span>
                  {String(compositeResult.hackathonIdMatches)} (stored:{' '}
                  {compositeResult.storedHackathonId ?? 'null'})
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">Actual stored status:</span>
                <span className="font-semibold">{compositeResult.storedStatus ?? 'null'}</span>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">Final verification result:</span>
                <span
                  className={`font-semibold ${
                    compositeResult.verifyFnResult
                      ? 'text-emerald-600'
                      : 'text-[#EF4444]'
                  }`}
                >
                  {String(compositeResult.verifyFnResult)}
                </span>
              </div>
            </div>

            {compositeResult.errorCode && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-rose-700 font-mono">
                <strong>Firestore Read Error:</strong> path=&quot;{compositeResult.documentPath}&quot;
                {' · '}code=&quot;{compositeResult.errorCode}&quot;
                {' · '}message=&quot;{compositeResult.errorMessage}&quot;
              </div>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-[#64748B]">Running verification probe...</p>
        )}
      </div>

      {/* 5. Compare Registration Sources + Exact Summary */}
      {analysis && compositeResult && (
        <div className="rounded-[18px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-3">
          <div className="font-semibold text-[#0F172A]">
            5. Source Comparison (Discover Hackathons vs Builder Workspace)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px] text-[#0F172A]">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-2.5 space-y-1">
              <div className="font-semibold text-[#0F172A]">
                Discover Hackathons (Map → Last Wins)
              </div>
              <div className="font-mono text-[#64748B]">
                docId: {analysis.discoverResolvedRecord?.docId || 'none'}
              </div>
              <div className="font-mono text-[#64748B]">
                status: {analysis.discoverResolvedRecord?.status || 'none'}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-2.5 space-y-1">
              <div className="font-semibold text-[#0F172A]">
                Builder UI (.find → First Wins)
              </div>
              <div className="font-mono text-[#64748B]">
                fresh docId: {analysis.builderQueryFirstRecord?.docId || 'none'}
              </div>
              <div className="font-mono text-[#64748B]">
                fresh status: {analysis.builderQueryFirstRecord?.status || 'none'}
              </div>
              <div className="font-mono text-[#64748B]">
                state cached status: {analysis.builderStateResolvedRecord?.status || 'none'} (
                {analysis.builderStateCount} cached)
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-2.5 space-y-1">
              <div className="font-semibold text-[#0F172A]">
                Duplicate / Consistency Checks
              </div>
              <div className="font-mono text-[#64748B]">
                duplicatesForSelected: {String(analysis.duplicatesForSelected)}
              </div>
              <div className="font-mono text-[#64748B]">
                firstVsLastMismatch: {String(analysis.firstVsLastMismatch)}
              </div>
              <div className="font-mono text-[#64748B]">
                queryAndStateMismatch: {String(analysis.queryAndStateMismatch)}
              </div>
            </div>
          </div>

          <div
            className={`rounded-xl border p-3 flex items-start gap-2 text-[11px] ${
              compositeResult.verifyFnResult && !analysis.firstVsLastMismatch
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {compositeResult.verifyFnResult && !analysis.firstVsLastMismatch ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-[#EF4444]" />
            )}
            <div className="space-y-1">
              <div className="font-semibold">Live Diagnostic Determination:</div>
              <div>{analysis.blockReason}</div>
              <div className="font-mono text-[10px] pt-1 opacity-90">
                Summary: matchingDocs={analysis.matchingSelectedCount} · duplicates=
                {String(analysis.duplicatesForSelected)} · approvedDocs=[
                {analysis.approvedRecordsForSelected.map((r) => r.docId).join(', ') || 'none'}] ·
                approvedMatchesCompositeId={String(analysis.approvedCompositeMatchExists)} ·
                listError={queryResult?.errorCode ?? 'none'} · getError=
                {compositeResult.errorCode ?? 'none'}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-2.5 space-y-1.5 text-[11px] text-[#0F172A]">
            <div className="font-semibold text-[#0F172A]">
              6. Team Creation Rule &amp; Payload Readiness (`firestore.rules` vs `createTeamWithLeader`)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 font-mono">
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">Hackathon organizerId:</span>
                <span className="break-all text-end">
                  {selectedHackathon?.organizerId || '(missing)'}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">Rule registration path:</span>
                <span className="break-all text-end">
                  {compositeResult.documentPath || '(none)'}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">hasApprovedRegistration():</span>
                <span>{String(compositeResult.verificationResult)}</span>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#E2E8F0] py-1">
                <span className="text-[#64748B] font-sans">Payload omits registrationId:</span>
                <span>{String(analysis.approvedCompositeMatchExists)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
