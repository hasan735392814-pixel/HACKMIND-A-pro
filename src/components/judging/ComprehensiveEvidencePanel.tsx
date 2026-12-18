import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCode2,
  FolderTree,
  Globe,
  HelpCircle,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal
} from 'lucide-react';
import type {
  AuditExecutionStatus,
  ComprehensiveJudgingReport,
  VerificationStatus
} from '../../services/judging/evidenceTypes';
import { BTN_SECONDARY_CLS, CARD_CLS } from '../common/SaaSUi';

export type ReportTab = 'matrix' | 'coverage' | 'security' | 'tests_demo' | 'claims' | 'rubric';

interface ComprehensiveEvidencePanelProps {
  report: ComprehensiveJudgingReport;
  locale: 'en' | 'ar';
  initialTab?: ReportTab;
}

const STATUS_BADGE_MAP: Record<
  VerificationStatus,
  { en: string; ar: string; className: string }
> = {
  CODE_CONFIRMED: {
    en: 'CODE_CONFIRMED',
    ar: 'CODE_CONFIRMED · مؤكد بالكود',
    className: 'border-[#3B82F6]/35 bg-[#DBEAFE] text-[#2563EB]'
  },
  TEST_CONFIRMED: {
    en: 'TEST_CONFIRMED',
    ar: 'TEST_CONFIRMED · مؤكد بالاختبار',
    className: 'border-[#38BDF8]/45 bg-[#EFF6FF] text-[#2563EB]'
  },
  RUNTIME_CONFIRMED: {
    en: 'RUNTIME_CONFIRMED',
    ar: 'RUNTIME_CONFIRMED · مؤكد تشغيلياً',
    className: 'border-[#4F46E5]/35 bg-[#EEF2FF] text-[#4F46E5]'
  },
  PRODUCTION_CONFIRMED: {
    en: 'PRODUCTION_CONFIRMED',
    ar: 'PRODUCTION_CONFIRMED · مؤكد بالإنتاج',
    className: 'border-[#38BDF8]/45 bg-[#EFF6FF] text-[#2563EB]'
  },
  UNVERIFIED: {
    en: 'UNVERIFIED',
    ar: 'UNVERIFIED · غير متحقق',
    className: 'border-[#7C3AED]/30 bg-[#EDE9FE]/70 text-[#7C3AED]'
  },
  CONTRADICTED: {
    en: 'CONTRADICTED',
    ar: 'CONTRADICTED · متعارض',
    className: 'border-rose-200 bg-rose-50 text-rose-700'
  },
  BLOCKED: {
    en: 'BLOCKED',
    ar: 'BLOCKED · محجوب',
    className: 'border-[#DBEAFE] bg-[#EFF6FF] text-[#64748B]'
  },
  NOT_APPLICABLE: {
    en: 'NOT_APPLICABLE',
    ar: 'NOT_APPLICABLE · غير منطبق',
    className: 'border-[#DBEAFE] bg-[#EFF6FF] text-[#64748B]'
  }
};

function StatusBadge({ status, locale }: { status: VerificationStatus; locale: 'en' | 'ar' }) {
  const cfg = STATUS_BADGE_MAP[status] || STATUS_BADGE_MAP.UNVERIFIED;
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${cfg.className}`}
    >
      {locale === 'ar' ? cfg.ar : cfg.en}
    </span>
  );
}

export function ComprehensiveEvidencePanel({
  report,
  locale,
  initialTab = 'matrix'
}: ComprehensiveEvidencePanelProps) {
  const [activeTab, setActiveTab] = useState<ReportTab>(initialTab);
  const [showAllInventory, setShowAllInventory] = useState(false);

  const handleDownloadJson = () => {
    const json = JSON.stringify(report, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (report.submissionTitle || 'submission').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();
    a.download = `hackmind-evidence-audit-${safeName}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: ReportTab; labelEn: string; labelAr: string }> = [
    { id: 'matrix', labelEn: 'A & C · Matrix & Eligibility', labelAr: 'أ و ج · المصفوفة والأهلية' },
    { id: 'coverage', labelEn: 'B · Coverage & Repo', labelAr: 'ب · التغطية والمستودع' },
    { id: 'security', labelEn: 'D & G · Architecture & Security', labelAr: 'د و ز · المعمارية والأمان' },
    { id: 'tests_demo', labelEn: 'E & F · Tests & Live Demo', labelAr: 'هـ و و · الاختبارات والعرض الحي' },
    { id: 'claims', labelEn: 'H & I · Claims & Gaps', labelAr: 'ح و ط · الادعاءات والفجوات' },
    { id: 'rubric', labelEn: 'J · Rubric Evidence', labelAr: 'ي · أدلة معايير التحكيم' }
  ];

  const { sectionB_coverage: cov, sectionK_confidence: conf } = report;
  const effectiveAuditStatus: AuditExecutionStatus =
    report.auditStatus ||
    (!cov.accessible
      ? 'FAILED'
      : cov.interrupted && (cov.batchesCompleted ?? 0) > 0
        ? 'PARTIAL'
        : cov.interrupted
          ? 'INTERRUPTED'
          : 'COMPLETED');

  const auditStatusBadgeClass =
    effectiveAuditStatus === 'COMPLETED'
      ? 'border-[#38BDF8]/45 bg-[#EFF6FF] text-[#2563EB]'
      : effectiveAuditStatus === 'PARTIAL'
        ? 'border-[#7C3AED]/30 bg-[#EDE9FE]/70 text-[#7C3AED]'
        : effectiveAuditStatus === 'INTERRUPTED'
          ? 'border-[#7C3AED]/30 bg-[#EDE9FE]/70 text-[#7C3AED]'
          : 'border-rose-200 bg-rose-50 text-rose-700';

  const batchStateSuffixEn =
    effectiveAuditStatus === 'COMPLETED'
      ? ''
      : effectiveAuditStatus === 'PARTIAL'
        ? ' (Partial)'
        : effectiveAuditStatus === 'FAILED'
          ? ' (Failed)'
          : ' (Interrupted)';

  const batchStateSuffixAr =
    effectiveAuditStatus === 'COMPLETED'
      ? ''
      : effectiveAuditStatus === 'PARTIAL'
        ? ' (جزئي)'
        : effectiveAuditStatus === 'FAILED'
          ? ' (فشل)'
          : ' (متوقف)';

  return (
    <div className="space-y-4 text-xs">
      {/* Header Summary + Confidence + Export (Section K Overview) */}
      <div className={`${CARD_CLS} p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="font-semibold text-sm text-[#0F172A] flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#3B82F6]" />
              <span>
                {locale === 'ar'
                  ? `تقرير التحقق الشامل المبني على الأدلة — ${report.hackathonTitle}`
                  : `Comprehensive Evidence Audit — ${report.hackathonTitle}`}
              </span>
            </div>
            <div className="font-mono text-[11px] text-[#64748B]">
              {cov.repoFullName || 'No Repo'} ·{' '}
              {cov.commitSha && cov.commitShaVerified !== false
                ? `commit ${cov.commitSha.slice(0, 10)}`
                : `commit unverified (${cov.defaultBranch || 'HEAD'})`}{' '}
              · {locale === 'ar' ? 'الاستراتيجيات:' : 'Strategies:'}{' '}
              {report.detectedStrategies.join(', ')}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] font-bold ${auditStatusBadgeClass}`}>
              {locale === 'ar' ? 'حالة التدقيق:' : 'Audit:'} {effectiveAuditStatus}
            </span>
            <span
              className={`rounded-full border px-2.5 py-1 font-mono text-[10px] font-bold ${
                conf.overallConfidence === 'HIGH'
                  ? 'border-[#38BDF8]/45 bg-[#EFF6FF] text-[#2563EB]'
                  : conf.overallConfidence === 'MEDIUM'
                    ? 'border-[#7C3AED]/30 bg-[#EDE9FE]/70 text-[#7C3AED]'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {locale === 'ar' ? 'الثقة:' : 'Confidence:'} {conf.overallConfidence}
            </span>
            <button
              type="button"
              onClick={handleDownloadJson}
              className={`${BTN_SECONDARY_CLS} px-3 py-1.5 text-xs`}
            >
              <Download className="h-3.5 w-3.5 text-[#3B82F6]" />
              <span>{locale === 'ar' ? 'تصدير JSON' : 'Export JSON'}</span>
            </button>
          </div>
        </div>

        {effectiveAuditStatus !== 'COMPLETED' && (
          <div
            className={`rounded-xl border px-3 py-2 text-[11px] space-y-1 ${
              effectiveAuditStatus === 'FAILED'
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-[#7C3AED]/30 bg-[#EDE9FE]/70 text-[#4C1D95]'
            }`}
          >
            <div className="font-semibold">
              {locale === 'ar'
                ? `حالة التنفيذ: ${effectiveAuditStatus} (${cov.batchesCompleted ?? 0}/${cov.batchesTotal ?? 0} دفعات مكتملة)`
                : `Audit Execution State: ${effectiveAuditStatus} (${cov.batchesCompleted ?? 0}/${cov.batchesTotal ?? 0} batch(es) completed)`}
            </div>
            {report.auditStatusReason && <p>{report.auditStatusReason}</p>}
            {report.resumable && (
              <p className="font-medium">
                {locale === 'ar'
                  ? 'تم حفظ النتائج المكتملة ويمكنك استئناف أو إعادة المحاولة دون تكرار الدفعات المكتملة.'
                  : 'Completed batch findings and fetched source files are preserved — use Resume/Retry Audit above without repeating finished Gemini calls.'}
              </p>
            )}
          </div>
        )}

        {/* Metrics Strip (Honest, never inflating 100%) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2.5">
            <div className="text-[10px] text-[#64748B]">
              {locale === 'ar' ? 'تغطية شجرة الملفات' : 'Repo Files Inspected'}
            </div>
            <div className="font-mono font-bold tabular-nums text-[#0F172A] mt-0.5 text-[11px]">
              {cov.fullyInspectedCount} full · {cov.partiallyInspectedCount} partial / {cov.totalFilesInTree}
            </div>
            <div className="font-mono text-[10px] tabular-nums text-[#64748B] mt-0.5">
              {cov.skippedCount} skipped · {cov.inaccessibleCount} inacc · {cov.failedCount ?? 0} failed
            </div>
            {typeof cov.inspectedSourceFilesCount === 'number' && cov.inspectedSourceFilesCount === 0 && cov.readmeInspected && (
              <div className="font-mono text-[10px] text-[#7C3AED] mt-0.5">
                {locale === 'ar' ? '0 ملفات برمجية (README فقط)' : '0 source files (README only)'}
              </div>
            )}
            {typeof cov.batchesTotal === 'number' && cov.batchesTotal > 0 && (
              <div className="font-mono text-[10px] text-[#2563EB] mt-0.5">
                {locale === 'ar'
                  ? `الدفعات: ${cov.batchesCompleted ?? 0}/${cov.batchesTotal}${cov.batchesPendingCount ? ` · ${cov.batchesPendingCount} متبقية` : ''}${batchStateSuffixAr}`
                  : `Batches: ${cov.batchesCompleted ?? 0}/${cov.batchesTotal}${cov.batchesPendingCount ? ` · ${cov.batchesPendingCount} pending` : ''}${batchStateSuffixEn}`}
              </div>
            )}
          </div>
          <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2.5">
            <div className="text-[10px] text-[#64748B]">
              {locale === 'ar' ? 'الأهلية والمتطلبات' : 'Mandatory Requirements'}
            </div>
            <div className="mt-0.5">
              <StatusBadge status={report.sectionA_eligibility.overallStatus} locale={locale} />
            </div>
          </div>
          <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2.5">
            <div className="text-[10px] text-[#64748B]">
              {locale === 'ar' ? 'الاختبارات المنفذة' : 'Automated Tests'}
            </div>
            <div className="mt-0.5">
              <StatusBadge status={report.sectionE_tests.summaryStatus} locale={locale} />
            </div>
          </div>
          <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2.5">
            <div className="text-[10px] text-[#64748B]">
              {locale === 'ar' ? 'العرض المباشر (قراءة فقط)' : 'Live Demo Probe'}
            </div>
            <div className="mt-0.5">
              <StatusBadge status={report.sectionF_liveDemo.status} locale={locale} />
            </div>
          </div>
        </div>

        {/* Honest Confidence & Limitations Notice (Section K) */}
        <div className="rounded-xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 p-3 space-y-1">
          <div className="font-semibold text-[#4C1D95] flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-[#7C3AED]" />
            <span>
              {locale === 'ar' ? 'القسم ك · الثقة والقيود الموثقة' : 'Section K · Confidence & Verification Limitations'}
            </span>
          </div>
          <p className="text-[#0F172A]">{conf.reason}</p>
          {conf.limitations.length > 0 && (
            <ul className="list-disc ps-4 space-y-0.5 text-[#64748B]">
              {conf.limitations.map((lim, i) => (
                <li key={`${i}-${lim.slice(0, 24)}`}>{lim}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Section Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#DBEAFE] pb-2">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition-all ${
              activeTab === tab.id
                ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-[#FFFFFF] shadow-sm'
                : 'bg-[#FFFFFF] border border-[#DBEAFE] text-[#64748B] hover:border-[#3B82F6]/45 hover:text-[#0F172A]'
            }`}
          >
            {locale === 'ar' ? tab.labelAr : tab.labelEn}
          </button>
        ))}
      </div>

      {/* TAB 1: Sections A & C (Eligibility + Verification Matrix) */}
      {activeTab === 'matrix' && (
        <div className="space-y-4">
          <div className="rounded-[20px] border border-[#DBEAFE] bg-white/80 backdrop-blur-xl p-3.5 space-y-2 shadow-sm">
            <div className="font-semibold flex items-center gap-1.5 text-[#0F172A]">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#3B82F6]" />
              <span>
                {locale === 'ar'
                  ? 'القسم أ · التحقق من الأهلية والمتطلبات الإلزامية الفعلية'
                  : 'Section A · Eligibility & Mandatory Requirements Verification'}
              </span>
            </div>
            <div className="space-y-2">
              {report.sectionA_eligibility.checks.map((chk) => (
                <div
                  key={chk.id}
                  className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2.5 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#0F172A]">
                      {chk.claimOrRequirement}
                    </span>
                    <StatusBadge status={chk.status} locale={locale} />
                  </div>
                  <p className="text-[#64748B]">{chk.observedResult}</p>
                  <div className="text-[10px] font-mono text-[#64748B]">
                    {locale === 'ar' ? 'المصدر:' : 'Source:'} {chk.evidenceSource}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[20px] border border-[#DBEAFE] bg-white/80 backdrop-blur-xl p-3.5 space-y-2 shadow-sm">
            <div className="font-semibold flex items-center gap-1.5 text-[#0F172A]">
              <FileCode2 className="h-3.5 w-3.5 text-[#4F46E5]" />
              <span>
                {locale === 'ar'
                  ? 'القسم ج · مصفوفة ربط المتطلبات بالأدلة'
                  : 'Section C · Requirement-to-Evidence Verification Matrix'}
              </span>
            </div>
            {report.sectionC_matrix.length === 0 ? (
              <p className="text-[#64748B]">
                {locale === 'ar'
                  ? 'لا توجد متطلبات أو معايير مهيأة في هذا الهاكاثون للربط.'
                  : 'No configured requirements or rubric criteria available on this hackathon.'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {report.sectionC_matrix.map((row) => (
                  <div
                    key={row.requirementId}
                    className="rounded-xl border border-[#DBEAFE] p-3 space-y-1.5 bg-[#EFF6FF]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[#0F172A]">
                          {row.requirementTitle}
                        </span>
                        {row.weight !== undefined && (
                          <span className="ms-2 font-mono text-[10px] text-[#2563EB]">
                            ({row.weight}%)
                          </span>
                        )}
                        <span className="ms-2 text-[10px] font-mono text-[#64748B]">
                          [{row.sourceField}]
                        </span>
                      </div>
                      <StatusBadge status={row.finalStatus} locale={locale} />
                    </div>
                    <p className="text-[11px] text-[#64748B]">
                      {row.exactWording}
                    </p>
                    {row.staticCodeEvidence.length > 0 && (
                      <ul className="list-disc ps-4 space-y-0.5 text-[#0F172A]">
                        {row.staticCodeEvidence.map((ev, i) => (
                          <li key={i}>{ev}</li>
                        ))}
                      </ul>
                    )}
                    {row.relevantFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {row.relevantFiles.map((f, i) =>
                          f.blobUrl ? (
                            <a
                              key={`${f.path}-${i}`}
                              href={f.blobUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border border-[#3B82F6]/30 bg-[#DBEAFE] px-2.5 py-0.5 font-mono text-[10px] text-[#2563EB] hover:underline"
                            >
                              <span>
                                {f.path}
                                {f.startLine ? `:L${f.startLine}-${f.endLine || f.startLine}` : ''}
                              </span>
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          ) : (
                            <span
                              key={`${f.path}-${i}`}
                              className="rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-2.5 py-0.5 font-mono text-[10px] text-[#64748B]"
                            >
                              {f.path}
                              {f.startLine ? `:L${f.startLine}-${f.endLine || f.startLine}` : ''}
                            </span>
                          )
                        )}
                      </div>
                    )}
                    <div className="text-[10px] text-[#7C3AED]">
                      {locale === 'ar' ? 'الإجراء / الإثبات الناقص:' : 'Missing Proof / Next Step:'}{' '}
                      {row.missingProofOrAction}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Section B (Complete Repository Coverage) */}
      {activeTab === 'coverage' && (
        <div className="rounded-[20px] border border-[#DBEAFE] bg-white/80 backdrop-blur-xl p-3.5 space-y-3 shadow-sm">
          <div className="font-semibold flex items-center gap-1.5 text-[#0F172A]">
            <FolderTree className="h-3.5 w-3.5 text-[#3B82F6]" />
            <span>
              {locale === 'ar'
                ? 'القسم ب · تغطية المستودع الكاملة وجرد الملفات'
                : 'Section B · Complete Repository Coverage & File Inventory'}
            </span>
          </div>
          <p className="text-[#64748B]">{cov.coverageHonestyNote}</p>

          {cov.hasDivergentRoots && cov.projectRoots.length > 0 && (
            <div className="rounded-xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 p-2.5 space-y-1">
              <div className="font-semibold text-[#4C1D95]">
                {locale === 'ar'
                  ? 'تنبيه: رصد عدة جذور للمشروع داخل المستودع'
                  : 'Notice: Multiple / Divergent Project Roots Detected'}
              </div>
              <ul className="list-disc ps-4 space-y-0.5 font-mono text-[11px] text-[#0F172A]">
                {cov.projectRoots.map((root) => (
                  <li key={root.rootPath}>
                    {root.rootPath} ({root.fileCount} files) — {root.manifestFiles.join(', ')}
                    {root.selectedAsPrimary ? ' [PRIMARY SELECTED]' : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {cov.duplicateFileGroups.length > 0 && (
            <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2.5 space-y-1">
              <div className="font-semibold text-[#0F172A]">
                {locale === 'ar'
                  ? `ملفات متطابقة المحتوى (SHA مكرر: ${cov.duplicateFileGroups.length})`
                  : `Identical File Groups (${cov.duplicateFileGroups.length})`}
              </div>
              <ul className="list-disc ps-4 space-y-0.5 font-mono text-[10px] text-[#64748B]">
                {cov.duplicateFileGroups.slice(0, 6).map((grp) => (
                  <li key={grp.sha}>
                    {grp.sha.slice(0, 8)}: {grp.paths.join(' == ')}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {cov.importantUninspected.length > 0 && (
            <div className="rounded-xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 p-2.5 space-y-1">
              <div className="font-semibold text-[#4C1D95]">
                {locale === 'ar'
                  ? `ملفات مهمة غير مفحوصة / مستثناة (${cov.importantUninspected.length})`
                  : `Important Uninspected / Skipped Files (${cov.importantUninspected.length})`}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {cov.importantUninspected.map((u, idx) => (
                  <span
                    key={`${u.path}-${u.reason}-${idx}`}
                    className="rounded-lg border border-[#7C3AED]/30 bg-[#FFFFFF] px-2 py-0.5 font-mono text-[10px] text-[#7C3AED]"
                  >
                    {u.path} ({u.category} · {u.reason})
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="max-h-72 overflow-y-auto rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] divide-y divide-[#DBEAFE]">
            {(showAllInventory ? cov.fileInventory : cov.fileInventory.slice(0, 80)).map((item) => (
              <div
                key={item.path}
                className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 font-mono text-[10px]"
              >
                <span className="truncate max-w-[60%] text-[#0F172A]">
                  {item.path}
                  {item.chunks && item.chunks.length > 0
                    ? ` (${item.chunks.map((c) => `L${c.startLine}-${c.endLine}`).join(', ')})`
                    : ''}
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-[#64748B]">{item.category}</span>
                  {(() => {
                    const canonical =
                      item.auditStatus ||
                      (item.inspectionStatus === 'inspected'
                        ? 'FULLY_INSPECTED'
                        : item.inspectionStatus === 'partially_inspected'
                          ? 'PARTIALLY_INSPECTED'
                          : item.inspectionStatus === 'inaccessible'
                            ? 'INACCESSIBLE'
                            : item.inspectionStatus === 'failed'
                              ? 'FAILED'
                              : 'SKIPPED');
                    const badgeClass =
                      canonical === 'FULLY_INSPECTED'
                        ? 'bg-[#EFF6FF] text-[#2563EB]'
                        : canonical === 'PARTIALLY_INSPECTED'
                          ? 'bg-[#DBEAFE] text-[#4F46E5]'
                          : canonical === 'FAILED'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-[#EDE9FE]/70 text-[#7C3AED]';
                    return (
                      <span className={`rounded px-1.5 py-0.5 font-semibold ${badgeClass}`}>
                        {canonical} ({item.reason})
                      </span>
                    );
                  })()}
                </span>
              </div>
            ))}
          </div>
          {cov.fileInventory.length > 80 && (
            <button
              type="button"
              onClick={() => setShowAllInventory((prev) => !prev)}
              className="rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-3 py-1 text-[11px] font-semibold text-[#2563EB] hover:border-[#3B82F6]/50 hover:bg-[#EFF6FF]"
            >
              {showAllInventory
                ? locale === 'ar'
                  ? 'عرض أول 80 ملفاً فقط'
                  : 'Show first 80 files only'
                : locale === 'ar'
                  ? `عرض جميع الملفات (${cov.fileInventory.length})`
                  : `Show all ${cov.fileInventory.length} inventory files`}
            </button>
          )}
        </div>
      )}

      {/* TAB 3: Sections D & G (Technical Architecture & Security) */}
      {activeTab === 'security' && (
        <div className="space-y-4">
          <div className="rounded-[20px] border border-[#DBEAFE] bg-white/80 backdrop-blur-xl p-3.5 space-y-2 shadow-sm">
            <div className="font-semibold text-[#0F172A]">
              {locale === 'ar'
                ? 'القسم د · نتائج المعمارية والتنفيذ التقني'
                : 'Section D · Technical Architecture & Implementation Findings'}
            </div>
            {report.sectionD_architecture.length === 0 && report.technicalObservations.length === 0 ? (
              <p className="text-[#64748B]">
                {locale === 'ar' ? 'لا توجد ملاحظات معمارية مفحوصة.' : 'No inspected architectural findings.'}
              </p>
            ) : (
              <div className="space-y-2">
                {report.sectionD_architecture.map((rec) => (
                  <div key={rec.id} className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2.5 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A]">{rec.claimOrRequirement}</span>
                      <StatusBadge status={rec.status} locale={locale} />
                    </div>
                    <p className="text-[#64748B]">{rec.observedResult}</p>
                    {rec.blobUrl ? (
                      <a
                        href={rec.blobUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[10px] text-[#2563EB] hover:underline"
                      >
                        <span>
                          {rec.filePath}
                          {rec.startLine ? `:L${rec.startLine}-${rec.endLine || rec.startLine}` : ''}
                        </span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    ) : rec.filePath ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#64748B]">
                        {rec.filePath}
                        {rec.startLine ? `:L${rec.startLine}-${rec.endLine || rec.startLine}` : ''}
                      </span>
                    ) : null}
                  </div>
                ))}
                {report.technicalObservations.map((obs, idx) => (
                  <div key={idx} className="rounded-xl border border-[#3B82F6]/25 bg-[#DBEAFE]/50 p-2 text-[#0F172A]">
                    {obs}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-[20px] border border-rose-200 bg-white/80 backdrop-blur-xl p-3.5 space-y-2 shadow-sm">
            <div className="font-semibold text-rose-700 flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>
                {locale === 'ar'
                  ? 'القسم ز · الأمان والاعتمادية وحماية الأسرار'
                  : 'Section G · Security, Reliability & Secret Protection Findings'}
              </span>
            </div>
            <div className="rounded-xl border border-[#38BDF8]/45 bg-[#EFF6FF] p-2 flex items-center gap-1.5 text-[#2563EB]">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                {locale === 'ar'
                  ? `ملفات .env والمفاتيح السرية مستثناة من الإرسال لـ Gemini. عدد القيم السرية المنقحة قبل التدقيق: ${report.sectionG_security.redactedSecretsCount}`
                  : `Sensitive .env/key files are blocked before AI transit. Hardcoded secrets scrubbed prior to Gemini audit: ${report.sectionG_security.redactedSecretsCount}.`}
              </span>
            </div>
            {report.sectionG_security.findings.map((f) => (
              <div key={f.id} className="rounded-xl border border-rose-200 bg-rose-50/70 p-2.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#0F172A]">{f.claimOrRequirement}</span>
                  <StatusBadge status={f.status} locale={locale} />
                </div>
                <p className="text-[#64748B]">{f.observedResult}</p>
                {f.blobUrl ? (
                  <a
                    href={f.blobUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-[#2563EB] hover:underline"
                  >
                    <span>
                      {f.evidenceSource}
                      {f.startLine ? `:L${f.startLine}-${f.endLine || f.startLine}` : ''}
                    </span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                ) : (
                  <div className="font-mono text-[10px] text-[#64748B]">
                    {f.evidenceSource}
                    {f.startLine ? `:L${f.startLine}-${f.endLine || f.startLine}` : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: Sections E & F (Executed Tests vs Test Files + Safe Live Demo Probe) */}
      {activeTab === 'tests_demo' && (
        <div className="space-y-4">
          <div className="rounded-[20px] border border-[#DBEAFE] bg-white/80 backdrop-blur-xl p-3.5 space-y-2 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold flex items-center gap-1.5 text-[#0F172A]">
                <Terminal className="h-3.5 w-3.5 text-[#3B82F6]" />
                <span>
                  {locale === 'ar'
                    ? 'القسم هـ · نتائج الاختبارات المنفذة مقابل ملفات الاختبار'
                    : 'Section E · Executed Test Results vs Discovered Test Files'}
                </span>
              </div>
              <StatusBadge status={report.sectionE_tests.summaryStatus} locale={locale} />
            </div>
            <p className="text-[#64748B]">{report.sectionE_tests.honestyNote}</p>

            {((report.sectionE_tests.detectedTestFrameworks?.length ?? 0) > 0 ||
              (report.sectionE_tests.detectedTestCommands?.length ?? 0) > 0) && (
              <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2 font-mono text-[10px] text-[#64748B] space-y-0.5">
                {(report.sectionE_tests.detectedTestFrameworks?.length ?? 0) > 0 && (
                  <div>
                    {locale === 'ar' ? 'الأطر المكتشفة:' : 'Detected Frameworks:'}{' '}
                    {report.sectionE_tests.detectedTestFrameworks!.join(', ')}
                  </div>
                )}
                {(report.sectionE_tests.detectedTestCommands?.length ?? 0) > 0 && (
                  <div>
                    {locale === 'ar' ? 'أوامر الاختبار المعرّفة:' : 'Configured Test Commands:'}{' '}
                    {report.sectionE_tests.detectedTestCommands!.join(' · ')}
                  </div>
                )}
              </div>
            )}

            {report.sectionE_tests.discoveredTestFiles.length > 0 && (
              <div>
                <div className="font-semibold text-[11px] mb-1 text-[#0F172A]">
                  {locale === 'ar'
                    ? `ملفات الاختبار المكتشفة في الكود (${report.sectionE_tests.discoveredTestFiles.length}):`
                    : `Discovered Test Files (${report.sectionE_tests.discoveredTestFiles.length}):`}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {report.sectionE_tests.discoveredTestFiles.map((tf) => (
                    <span
                      key={tf}
                      className="rounded-lg border border-[#3B82F6]/25 bg-[#DBEAFE] px-2 py-0.5 font-mono text-[10px] text-[#2563EB]"
                    >
                      {tf}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {report.sectionE_tests.executedTests.length > 0 && (
              <div className="space-y-2 pt-2">
                {report.sectionE_tests.executedTests.map((t) => (
                  <div key={t.id} className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2.5 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#0F172A]">{t.command}</span>
                      <StatusBadge status={t.status} locale={locale} />
                    </div>
                    <div className="text-[10px] text-[#64748B]">
                      {t.scope} · exitCode={t.exitCode ?? 'unknown'} · {t.source}
                    </div>
                    <pre className="whitespace-pre-wrap rounded-xl bg-[#FFFFFF] text-[#0F172A] border border-[#DBEAFE] p-2 text-[10px] overflow-x-auto">
                      {t.stdoutExcerpt}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-[20px] border border-[#DBEAFE] bg-white/80 backdrop-blur-xl p-3.5 space-y-2 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold flex items-center gap-1.5 text-[#0F172A]">
                <Globe className="h-3.5 w-3.5 text-[#4F46E5]" />
                <span>
                  {locale === 'ar'
                    ? 'القسم و · فحص العرض المباشر الآمن (للقراءة فقط)'
                    : 'Section F · Safe Read-Only Live Demo Verification'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {report.sectionF_liveDemo.probeMethod && (
                  <span className="rounded-full border border-[#3B82F6]/25 bg-[#DBEAFE] px-2.5 py-0.5 font-mono text-[10px] text-[#2563EB]">
                    {report.sectionF_liveDemo.probeMethod}
                  </span>
                )}
                <StatusBadge status={report.sectionF_liveDemo.status} locale={locale} />
              </div>
            </div>
            <p className="text-[#64748B]">{report.sectionF_liveDemo.summary}</p>
            {(report.sectionF_liveDemo.manualVerificationRequired ||
              report.sectionF_liveDemo.browserCorsBlocked) && (
              <div className="rounded-xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 p-2 text-[11px] text-[#4C1D95] flex flex-wrap items-center justify-between gap-2">
                <span>
                  {locale === 'ar'
                    ? 'يلزم التحقق اليدوي في المتصفح للتفاعلات الحية وتسجيل الدخول وسير العمل الكامل.'
                    : 'Manual browser verification required for interactive UI flows, authentication, and end-to-end runtime proof.'}
                </span>
                {report.sectionF_liveDemo.demoUrl && (
                  <a
                    href={report.sectionF_liveDemo.demoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold underline text-[#2563EB]"
                  >
                    <span>{locale === 'ar' ? 'فتح العرض يدوياً' : 'Open Demo Manually'}</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </div>
            )}
            {report.sectionF_liveDemo.checkedAspects.length > 0 && (
              <div>
                <div className="font-semibold text-[11px] text-[#2563EB]">
                  {locale === 'ar' ? 'ما تم فحصه:' : 'Checked (Read-Only):'}
                </div>
                <ul className="list-disc ps-4 text-[#64748B]">
                  {report.sectionF_liveDemo.checkedAspects.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            )}
            {report.sectionF_liveDemo.blockedAspects.length > 0 && (
              <div>
                <div className="font-semibold text-[11px] text-[#7C3AED]">
                  {locale === 'ar' ? 'ما يتعذر إثباته آلياً:' : 'Blocked / Unverified Automatically:'}
                </div>
                <ul className="list-disc ps-4 text-[#64748B]">
                  {report.sectionF_liveDemo.blockedAspects.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: Sections H & I (Contradicted Claims + Missing Evidence + Team Questions) */}
      {activeTab === 'claims' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-[20px] border border-[#7C3AED]/30 bg-white/80 backdrop-blur-xl p-3.5 space-y-2 shadow-sm">
            <div className="font-semibold text-[#4C1D95] flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-[#7C3AED]" />
              <span>
                {locale === 'ar'
                  ? 'القسم ح · الادعاءات المتعارضة أو غير المدعومة'
                  : 'Section H · Contradicted & Unverified Claims'}
              </span>
            </div>
            {report.sectionH_contradictions.map((c) => (
              <div key={c.id} className="rounded-xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 p-2.5 space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-[#0F172A]">{c.claimOrRequirement}</span>
                  <StatusBadge status={c.status} locale={locale} />
                </div>
                <p className="text-[#64748B]">{c.observedResult}</p>
                {c.blobUrl ? (
                  <a
                    href={c.blobUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-[#2563EB] hover:underline"
                  >
                    <span>{c.evidenceSource}</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                ) : (
                  <span className="inline-block font-mono text-[10px] text-[#64748B]">
                    {c.evidenceSource}
                    {c.filePath
                      ? ` (${c.filePath}${c.startLine ? `:L${c.startLine}-${c.endLine || c.startLine}` : ''})`
                      : ''}
                  </span>
                )}
              </div>
            ))}
            {(report.teamClaims || []).map((tc, idx) => (
              <div key={idx} className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-2 text-[#64748B]">
                {tc}
              </div>
            ))}
          </div>

          <div className="rounded-[20px] border border-[#DBEAFE] bg-white/80 backdrop-blur-xl p-3.5 space-y-2 shadow-sm">
            <div className="font-semibold flex items-center gap-1.5 text-[#0F172A]">
              <HelpCircle className="h-3.5 w-3.5 text-[#3B82F6]" />
              <span>
                {locale === 'ar'
                  ? 'القسم ط · الأدلة الناقصة وأسئلة المحكم للفريق'
                  : 'Section I · Missing Evidence & Judge Follow-Up Questions'}
              </span>
            </div>
            <ul className="list-disc ps-4 space-y-1 text-[#64748B]">
              {report.sectionI_missingEvidence.missingItems.map((m, idx) => (
                <li key={`m-${idx}`}>{m}</li>
              ))}
            </ul>
            <div className="pt-2 border-t border-[#DBEAFE]">
              <div className="font-semibold mb-1 text-[#2563EB]">
                {locale === 'ar' ? 'أسئلة التحقق الموصى بطرحها على الفريق:' : 'Questions for Team Verification:'}
              </div>
              <ul className="list-disc ps-4 space-y-1 text-[#0F172A]">
                {report.sectionI_missingEvidence.teamQuestions.map((q, idx) => (
                  <li key={`q-${idx}`}>{q}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: Section J (Evidence-Based Criterion Observations — ZERO numeric scores) */}
      {activeTab === 'rubric' && (
        <div className="rounded-[20px] border border-[#DBEAFE] bg-white/80 backdrop-blur-xl p-3.5 space-y-2.5 shadow-sm">
          <div className="font-semibold text-[#0F172A]">
            {locale === 'ar'
              ? 'القسم ي · ملاحظات مبنية على الأدلة لكل معيار (بدون أي درجات رقمية من الذكاء الاصطناعي)'
              : 'Section J · Evidence-Based Observations per Criterion (No AI Numeric Scores)'}
          </div>
          {report.sectionJ_criterionObservations.map((crit) => (
            <div
              key={crit.criterionId}
              className="rounded-xl border border-[#DBEAFE] p-3 space-y-1.5 bg-[#EFF6FF]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#0F172A]">
                  {crit.criterionName} ({crit.weight}%)
                </span>
                <StatusBadge status={crit.status} locale={locale} />
              </div>
              {crit.description && (
                <p className="text-[11px] text-[#64748B]">{crit.description}</p>
              )}
              <ul className="list-disc ps-4 space-y-0.5 text-[#0F172A]">
                {crit.observations.map((obs, idx) => (
                  <li key={idx}>{obs}</li>
                ))}
              </ul>
              {crit.citations.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {crit.citations.map((c, idx) =>
                    c.blobUrl ? (
                      <a
                        key={`${c.path}-${idx}`}
                        href={c.blobUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-[#3B82F6]/30 bg-[#DBEAFE] px-2.5 py-0.5 font-mono text-[10px] text-[#2563EB] hover:underline"
                      >
                        <span>
                          {c.path}
                          {c.startLine ? `:L${c.startLine}-${c.endLine || c.startLine}` : ''}
                        </span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    ) : (
                      <span
                        key={`${c.path}-${idx}`}
                        className="rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-2.5 py-0.5 font-mono text-[10px] text-[#64748B]"
                      >
                        {c.path}
                        {c.startLine ? `:L${c.startLine}-${c.endLine || c.startLine}` : ''}
                      </span>
                    )
                  )}
                </div>
              )}
              {crit.missingProof.length > 0 && (
                <div className="text-[10px] text-[#7C3AED]">
                  {locale === 'ar' ? 'نقص الإثبات:' : 'Missing proof:'} {crit.missingProof.join(' · ')}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
