import { CheckCircle2, HelpCircle, MinusCircle, XCircle } from 'lucide-react';
import type { EligibilityReport, EligibilityStatus } from '../../services/judgingV2/types';
import { CARD_CLS } from '../common/SaaSUi';

interface Props {
  locale: 'en' | 'ar';
  report: EligibilityReport;
}

function renderStatusText(status: EligibilityStatus, isAr: boolean) {
  switch (status) {
    case 'PASS':
      return {
        label: isAr ? 'مستوفى (PASS)' : 'PASS',
        cls: 'text-emerald-600',
        Icon: CheckCircle2
      };
    case 'FAIL':
      return {
        label: isAr ? 'غير مستوفى (FAIL)' : 'FAIL',
        cls: 'text-[#EF4444]',
        Icon: XCircle
      };
    case 'NOT_APPLICABLE':
      return {
        label: isAr ? 'لا ينطبق' : 'NOT_APPLICABLE',
        cls: 'text-[#64748B]',
        Icon: MinusCircle
      };
    default:
      return {
        label: isAr ? 'غير موثّق' : 'UNVERIFIED',
        cls: 'text-amber-600',
        Icon: HelpCircle
      };
  }
}

export function EligibilitySection({ locale, report }: Props) {
  const isAr = locale === 'ar';

  return (
    <section className={`${CARD_CLS} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {isAr
              ? 'فحص الأهلية والامتثال (منفصل تماماً عن التقييم)'
              : 'Eligibility & Compliance Checks (Separated from Judging Score)'}
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            {isAr
              ? 'تعتمد النتائج فقط على قواعد الهاكاثون المصرّح بها في السجل ولا تؤثر إطلاقاً على درجات التحكيم.'
              : 'Evaluated strictly from accessible hackathon metadata. Eligibility checks never alter judging weights or weighted scores.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
          <span className="text-emerald-600">
            PASS: {report.summary.passCount}
          </span>
          <span className="text-[#E2E8F0]">·</span>
          <span className="text-[#EF4444]">
            FAIL: {report.summary.failCount}
          </span>
          <span className="text-[#E2E8F0]">·</span>
          <span className="text-amber-600">
            UNVERIFIED: {report.summary.unverifiedCount}
          </span>
          <span className="text-[#E2E8F0]">·</span>
          <span className="text-[#64748B]">
            N/A: {report.summary.notApplicableCount}
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-[#E2E8F0] text-[#64748B]">
              <th className="py-2 pe-4 text-start font-medium">{isAr ? 'المعيار' : 'Check'}</th>
              <th className="py-2 pe-4 text-start font-medium">{isAr ? 'الحالة' : 'Status'}</th>
              <th className="py-2 pe-4 text-start font-medium">{isAr ? 'القيمة الفعلية' : 'Observed Value'}</th>
              <th className="py-2 pe-4 text-start font-medium">{isAr ? 'القاعدة المتوقعة' : 'Rule Source & Spec'}</th>
              <th className="py-2 text-start font-medium">{isAr ? 'ملاحظة' : 'Note'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {report.checks.map((item) => {
              const st = renderStatusText(item.status, isAr);
              const Icon = st.Icon;
              return (
                <tr key={item.id} className="align-top hover:bg-[#F8FAFC] transition-colors">
                  <td className="py-2.5 pe-4 font-medium text-[#0F172A] whitespace-nowrap">
                    {isAr ? item.labelAr : item.label}
                  </td>
                  <td className="py-2.5 pe-4 whitespace-nowrap">
                    <span className={`inline-flex items-center gap-1.5 font-mono font-semibold ${st.cls}`}>
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{st.label}</span>
                    </span>
                  </td>
                  <td className="py-2.5 pe-4 font-mono text-[#0284C7]">
                    {item.actualValue}
                  </td>
                  <td className="py-2.5 pe-4 text-[#64748B]">
                    <div className="font-mono text-[11px] text-[#64748B]">{item.ruleSource}</div>
                    <div className="text-[#0F172A]">{item.expectedRule}</div>
                  </td>
                  <td className="py-2.5 text-[#64748B]">{item.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
