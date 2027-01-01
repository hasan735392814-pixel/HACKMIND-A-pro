import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  adminListAllSubmissions,
  adminListAllTeams,
  adminListAllUsers,
  listAllCertificatesAdmin,
  listAppeals,
  listOrganizerRegistrations,
  listPrizeAwards,
  listVisibleHackathons
} from '../services/firebase/firestoreService';
import {
  buildAppealsCsv,
  buildCertificatesCsv,
  buildParticipantsCsv,
  buildPrizeAwardsCsv,
  buildSubmissionsCsv,
  buildTeamsCsv,
  buildUsersCsv,
  triggerCsvDownload
} from '../utils/csvExport';
import type { Hackathon } from '../types/domain';
import {
  BTN_PRIMARY_CLS,
  CARD_CLS,
  PageHeader,
  SELECT_CLS,
  StatusAlert
} from '../components/common/SaaSUi';

export function ReportsPage() {
  const { user, isAdmin } = useAuth();
  const { locale } = useLanguage();
  const isAr = locale === 'ar';

  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [selectedHackId, setSelectedHackId] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadHackathons = useCallback(async () => {
    if (!user) return;
    try {
      const hacks = await listVisibleHackathons(user.uid, isAdmin);
      setHackathons(hacks);
      setSelectedHackId((prev) => prev || hacks[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load hackathons.');
    }
  }, [user, isAdmin]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadHackathons();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHackathons]);

  const runExport = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    setError('');
    setSuccess('');
    try {
      await fn();
      setSuccess(isAr ? 'تم تنزيل ملف CSV الآمن بنجاح.' : 'Sanitized CSV report downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const exports = [
    {
      key: 'participants',
      title: isAr ? 'تقرير المشاركين' : 'Participants Report',
      desc: isAr ? 'التسجيلات، المسارات، قوائم الانتظار، وحالة الحضور.' : 'Registrations, tracks, waitlists, and check-in attendance.',
      action: async () => {
        if (!user) return;
        const rows = await listOrganizerRegistrations(user.uid);
        const scoped = selectedHackId ? rows.filter((r) => r.hackathonId === selectedHackId) : rows;
        triggerCsvDownload(`participants-${selectedHackId || 'all'}.csv`, buildParticipantsCsv(scoped));
      }
    },
    {
      key: 'teams',
      title: isAr ? 'تقرير الفرق' : 'Teams Report',
      desc: isAr ? 'الفرق المشاركة وعدد الأعضاء والحالة.' : 'Participating teams, member counts, tracks, and statuses.',
      adminOnly: true,
      action: async () => {
        const rows = await adminListAllTeams();
        triggerCsvDownload('teams-report.csv', buildTeamsCsv(rows));
      }
    },
    {
      key: 'submissions',
      title: isAr ? 'تقرير المشاريع المسلّمة' : 'Submissions Report',
      desc: isAr ? 'المشاريع، الروابط، الإصدارات، وحالات التسليم المتأخر.' : 'Submissions, links, versions, and late-submission flags.',
      adminOnly: true,
      action: async () => {
        const rows = await adminListAllSubmissions();
        triggerCsvDownload('submissions-report.csv', buildSubmissionsCsv(rows));
      }
    },
    {
      key: 'users',
      title: isAr ? 'تقرير المستخدمين' : 'Users Directory (Admin)',
      desc: isAr ? 'دليل الأدوار والحسابات بدون بيانات حساسة.' : 'Role directory without sensitive private PII.',
      adminOnly: true,
      action: async () => {
        const rows = await adminListAllUsers();
        triggerCsvDownload('users-directory.csv', buildUsersCsv(rows));
      }
    },
    {
      key: 'certificates',
      title: isAr ? 'تقرير الشهادات' : 'Certificates Report',
      desc: isAr ? 'الشهادات الصادرة والملغاة وبصمات التحقق.' : 'Issued/revoked certificates and SHA-256 verification digests.',
      adminOnly: true,
      action: async () => {
        const rows = await listAllCertificatesAdmin();
        triggerCsvDownload('certificates-report.csv', buildCertificatesCsv(rows));
      }
    },
    {
      key: 'prizes',
      title: isAr ? 'تقرير الجوائز والتسليم' : 'Prize Awards Report',
      desc: isAr ? 'حالات تسليم الجوائز والمراجع الموثّقة.' : 'Prize fulfillment statuses and delivery references.',
      action: async () => {
        if (!user) return;
        const scope = isAdmin
          ? selectedHackId ? { hackathonId: selectedHackId } : {}
          : { organizerId: user.uid, ...(selectedHackId ? { hackathonId: selectedHackId } : {}) };
        const rows = await listPrizeAwards(scope);
        triggerCsvDownload('prize-awards-report.csv', buildPrizeAwardsCsv(rows));
      }
    },
    {
      key: 'appeals',
      title: isAr ? 'تقرير الاعتراضات' : 'Appeals Report',
      desc: isAr ? 'الاعتراضات المقدّمة وقرارات المراجعة المستقلة.' : 'Submitted appeals and independent review outcomes.',
      action: async () => {
        if (!user) return;
        const scope = isAdmin
          ? selectedHackId ? { hackathonId: selectedHackId } : {}
          : { organizerId: user.uid, ...(selectedHackId ? { hackathonId: selectedHackId } : {}) };
        const rows = await listAppeals(scope);
        triggerCsvDownload('appeals-report.csv', buildAppealsCsv(rows));
      }
    }
  ].filter((item) => !item.adminOnly || isAdmin);

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAr ? 'التقارير وتصدير CSV' : 'Reports & CSV Exports'}
        description={
          isAr
            ? 'جميع التقارير محمية ضد حقن الصيغ (CWE-1236) ومقيّدة حسب الصلاحيات.'
            : 'All exports are protected against CSV formula injection (CWE-1236) and role-scoped.'
        }
      />

      {error && <StatusAlert tone="error">{error}</StatusAlert>}
      {success && <StatusAlert tone="success">{success}</StatusAlert>}

      <div className={`${CARD_CLS} p-5 flex flex-wrap items-center gap-3`}>
        <FileSpreadsheet className="h-5 w-5 text-[#2563EB]" />
        <label className="text-sm font-medium text-[#0F172A]">
          {isAr ? 'نطاق الهاكاثون:' : 'Hackathon scope:'}
        </label>
        <select
          value={selectedHackId}
          onChange={(e) => setSelectedHackId(e.target.value)}
          className={`${SELECT_CLS} max-w-sm`}
        >
          {hackathons.map((h) => (
            <option key={h.id} value={h.id}>{h.title}</option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {exports.map((exp) => (
          <div key={exp.key} className={`${CARD_CLS} p-5 flex flex-col justify-between gap-4`}>
            <div className="space-y-1">
              <h3 className="font-display font-semibold text-[#0F172A]">{exp.title}</h3>
              <p className="text-xs text-[#64748B]">{exp.desc}</p>
            </div>
            <button
              type="button"
              disabled={busyKey === exp.key}
              onClick={() => void runExport(exp.key, exp.action)}
              className={`${BTN_PRIMARY_CLS} inline-flex items-center justify-center gap-2`}
            >
              <Download className="h-4 w-4" />
              {busyKey === exp.key
                ? isAr ? 'جارٍ التصدير...' : 'Exporting...'
                : isAr ? 'تنزيل CSV' : 'Download CSV'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
