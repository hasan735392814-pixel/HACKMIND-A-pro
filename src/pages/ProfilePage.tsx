import { useEffect, useState, type FormEvent } from 'react';
import { UserCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  upsertUserPrivateInfo,
  upsertUserProfile
} from '../services/firebase/firestoreService';
import type {
  AccountRole,
  AvailabilityLevel,
  ExperienceLevel,
  TeamPreference
} from '../types/domain';
import { isValidHttpUrl } from '../utils/validation';
import { formatActionableError } from '../utils/registrationResolution';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  INPUT_CLS,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatAccountRole } from '../i18n/statusLabels';
import { apiExportMyData, apiRequestAccountDeletion } from '../services/platform/platformApi';

export function ProfilePage() {
  const { user, profile, privateInfo, emailVerified, isAdmin, reloadUserAndProfile } = useAuth();
  const { locale, setLocale, t } = useLanguage();

  const [displayName, setDisplayName] = useState('');
  const [title, setTitle] = useState('');
  const [bio, setBio] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [interestsText, setInterestsText] = useState('');
  const [rolesText, setRolesText] = useState('');
  const [languagesText, setLanguagesText] = useState('English');
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>('intermediate');
  const [availability, setAvailability] = useState<AvailabilityLevel>('full_time');
  const [teamPreference, setTeamPreference] = useState<TeamPreference>('looking_for_team');
  const [requestedRole, setRequestedRole] = useState<AccountRole>('participant');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [aiCloudConsent, setAiCloudConsent] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleExportMyData = async () => {
    setPrivacyBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const archive = await apiExportMyData();
      const blob = new Blob([JSON.stringify(archive, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hackmind-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMsg(locale === 'ar' ? 'تم تنزيل نسخة من بياناتك.' : 'Your data archive has been downloaded.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export data.');
    } finally {
      setPrivacyBusy(false);
    }
  };

  const handleRequestDeletion = async () => {
    setPrivacyBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiRequestAccountDeletion('User requested account deletion from Profile Settings.');
      setStatusMsg(
        locale === 'ar'
          ? `تم تسجيل طلب حذف الحساب (${res.requestId}) للمراجعة من قبل مسؤول المنصة.`
          : `Account deletion request (${res.requestId}) logged for administrator review.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to request account deletion.');
    } finally {
      setPrivacyBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      if (profile) {
        setDisplayName(profile.displayName || '');
        setTitle(profile.title || '');
        setBio(profile.bio || '');
        setSkillsText((profile.skills || []).join(', '));
        setInterestsText((profile.interests || []).join(', '));
        setRolesText((profile.preferredRoles || []).join(', '));
        setLanguagesText((profile.preferredLanguages || ['English']).join(', '));
        setExperienceLevel(profile.experienceLevel || 'intermediate');
        setAvailability(profile.availability || 'full_time');
        setTeamPreference(profile.teamPreference || 'looking_for_team');
        setRequestedRole(profile.requestedRole || profile.accountRole || 'participant');
        setPortfolioUrl(profile.portfolioUrl || '');
        setGithubUrl(profile.githubUrl || '');
        setLinkedinUrl(profile.linkedinUrl || '');
        setPhotoUrl(profile.photoUrl || '');
      } else if (user) {
        setDisplayName(user.displayName || '');
      }
      if (privateInfo) {
        setAiCloudConsent(privateInfo.aiCloudConsent);
        setNotificationsEnabled(privateInfo.notificationsEnabled);
      }
    });
    return () => {
      active = false;
    };
  }, [profile, privateInfo, user]);

  const splitList = (text: string) =>
    text
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setErrorMsg('');
    setStatusMsg('');

    if (!emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يرجى تأكيد البريد الإلكتروني أولاً لتحديث ملفك في Firestore.'
          : 'Verify your email address before saving profile updates to Firestore.'
      );
      return;
    }

    for (const url of [portfolioUrl, githubUrl, linkedinUrl, photoUrl]) {
      if (url.trim() && !isValidHttpUrl(url)) {
        setErrorMsg(
          locale === 'ar'
            ? 'يرجى إدخال روابط http/https صحيحة فقط.'
            : 'All URL fields must start with http:// or https://'
        );
        return;
      }
    }

    setSaving(true);
    try {
      await upsertUserProfile(
        {
          uid: user.uid,
          displayName: displayName.trim() || 'Builder',
          title,
          bio,
          skills: splitList(skillsText),
          experienceLevel,
          interests: splitList(interestsText),
          preferredRoles: splitList(rolesText),
          preferredLanguages: splitList(languagesText),
          availability,
          teamPreference,
          portfolioUrl,
          githubUrl,
          linkedinUrl,
          photoUrl,
          requestedRole
        },
        !profile,
        { ensureParticipantRoleIfMissing: Boolean(profile && !profile.approvedRole) }
      );

      await upsertUserPrivateInfo(
        {
          uid: user.uid,
          email: privateInfo?.email || user.email || '',
          notificationsEnabled,
          aiCloudConsent,
          preferredLocale: locale
        },
        !privateInfo
      );

      await reloadUserAndProfile();
      setStatusMsg(
        locale === 'ar' ? 'تم حفظ الملف الشخصي وإعدادات الخصوصية بنجاح.' : 'Profile and privacy settings saved.'
      );
    } catch (err) {
      setErrorMsg(
        formatActionableError(
          err,
          locale === 'ar' ? 'تعذر حفظ الملف الشخصي.' : 'Failed to save profile'
        )
      );
    } finally {
      setSaving(false);
    }
  };

  const approvedRole = profile?.approvedRole || 'participant';

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title={t.sidebar.profile}
        description={
          locale === 'ar'
            ? 'البيانات الشخصية الخاصة معزولة عن القراءة العامة، وتُستخدم المهارات والأدوار فقط في المطابقة العادلة.'
            : 'Private PII (email and consent) is isolated in owner-only storage; skills and roles power fair team matching.'
        }
        icon={<UserCheck className="h-5 w-5" />}
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip tone="accent">{formatAccountRole(approvedRole, locale)}</StatusChip>
            <StatusChip tone={emailVerified ? 'success' : 'warning'}>
              {emailVerified
                ? locale === 'ar'
                  ? 'بريد موثق'
                  : 'Verified Email'
                : locale === 'ar'
                  ? 'بانتظار توثيق البريد'
                  : 'Unverified Email'}
            </StatusChip>
          </div>
        }
      />

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {statusMsg && <StatusAlert tone="success">{statusMsg}</StatusAlert>}

      <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
        <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            {locale === 'ar' ? 'الهوية المهنية والمهارات' : 'Builder Identity & Skills'}
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'الاسم الكامل' : 'Full Name'}
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'المسمى المهني' : 'Professional Title'}
              </label>
              <input
                type="text"
                maxLength={100}
                placeholder="Full-Stack & Edge AI Engineer"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {t.auth.roleLabel}
              </label>
              {isAdmin ? (
                <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF]/70 px-3 py-2.5 text-xs text-[#0F172A]">
                  <div className="font-semibold text-[#2563EB]">
                    {locale === 'ar'
                      ? 'مسؤول النظام (حوكمة المنصة)'
                      : 'System Administrator (Platform Governance)'}
                  </div>
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    {locale === 'ar'
                      ? 'حسابات الإدارة مخصصة لحوكمة المنصة فقط ولا تُستخدم للمشاركة كمنافس أو طلب تغيير دور.'
                      : 'Administrator accounts are reserved for platform governance and do not submit role upgrade requests or compete as participants.'}
                  </p>
                </div>
              ) : (
                <>
                  <select
                    value={requestedRole}
                    onChange={(e) => setRequestedRole(e.target.value as AccountRole)}
                    className={`${SELECT_CLS} w-full`}
                  >
                    <option value="participant">{t.auth.roleParticipant}</option>
                    <option value="organizer">{t.auth.roleOrganizer}</option>
                    <option value="judge">{t.auth.roleJudge}</option>
                    <option value="sponsor">{t.auth.roleSponsor}</option>
                  </select>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                    <span>
                      {t.auth.approvedRoleLabel}:{' '}
                      <strong className="text-[#0F172A]">
                        {formatAccountRole(approvedRole, locale)}
                      </strong>
                    </span>
                    {requestedRole !== approvedRole && (
                      <span className="text-[#7C3AED] font-medium">
                        {locale === 'ar' ? 'بانتظار موافقة الإدارة' : 'Pending admin approval'}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'مستوى الخبرة' : 'Experience Level'}
              </label>
              <select
                value={experienceLevel}
                onChange={(e) => setExperienceLevel(e.target.value as ExperienceLevel)}
                className={`${SELECT_CLS} w-full`}
              >
                <option value="beginner">{locale === 'ar' ? 'مبتدئ' : 'Beginner'}</option>
                <option value="intermediate">{locale === 'ar' ? 'متوسط' : 'Intermediate'}</option>
                <option value="advanced">{locale === 'ar' ? 'متقدم' : 'Advanced'}</option>
                <option value="expert">{locale === 'ar' ? 'خبير' : 'Expert'}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'التفرغ' : 'Availability'}
              </label>
              <select
                value={availability}
                onChange={(e) => setAvailability(e.target.value as AvailabilityLevel)}
                className={`${SELECT_CLS} w-full`}
              >
                <option value="full_time">
                  {locale === 'ar' ? 'تفرغ كامل خلال الهاكاثون' : 'Full-time during hackathon'}
                </option>
                <option value="part_time">{locale === 'ar' ? 'دوام جزئي' : 'Part-time'}</option>
                <option value="weekends_only">
                  {locale === 'ar' ? 'نهاية الأسبوع فقط' : 'Weekends only'}
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'تفضيل الفريق' : 'Team Preference'}
              </label>
              <select
                value={teamPreference}
                onChange={(e) => setTeamPreference(e.target.value as TeamPreference)}
                className={`${SELECT_CLS} w-full`}
              >
                <option value="looking_for_team">
                  {locale === 'ar' ? 'أبحث عن فريق' : 'Looking for a team'}
                </option>
                <option value="open_to_join">
                  {locale === 'ar' ? 'منفتح لدعوات الفرق' : 'Open to team invitations'}
                </option>
                <option value="already_have_team">
                  {locale === 'ar' ? 'لدي فريق بالفعل' : 'Already have a team'}
                </option>
                <option value="solo">{locale === 'ar' ? 'مشارك منفرد' : 'Solo builder'}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#64748B] mb-1">
              {locale === 'ar' ? 'نبذة تعريفية' : 'Biography'}
            </label>
            <textarea
              rows={3}
              maxLength={1000}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'المهارات (مفصولة بفاصلة)' : 'Skills (comma-separated)'}
              </label>
              <input
                type="text"
                placeholder="TypeScript, React, Firebase, Python"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'الأدوار المفضلة' : 'Preferred Roles (comma-separated)'}
              </label>
              <input
                type="text"
                placeholder="AI Engineer, Frontend Lead, Product"
                value={rolesText}
                onChange={(e) => setRolesText(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'الاهتمامات' : 'Interests (comma-separated)'}
              </label>
              <input
                type="text"
                placeholder="Healthcare, Climate, Edge AI"
                value={interestsText}
                onChange={(e) => setInterestsText(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                {locale === 'ar' ? 'لغات البرمجة والتواصل' : 'Preferred Languages'}
              </label>
              <input
                type="text"
                placeholder="English, Arabic, TypeScript"
                value={languagesText}
                onChange={(e) => setLanguagesText(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                GitHub URL
              </label>
              <input
                type="url"
                placeholder="https://github.com/username"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                LinkedIn URL
              </label>
              <input
                type="url"
                placeholder="https://linkedin.com/in/username"
                value={linkedinUrl}
                onChange={(e) => setLinkedinUrl(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#64748B] mb-1">
                Portfolio URL
              </label>
              <input
                type="url"
                placeholder="https://portfolio.example.com"
                value={portfolioUrl}
                onChange={(e) => setPortfolioUrl(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
          </div>
        </div>

        {/* Private Settings & AI Cloud Consent */}
        <div className={`${CARD_CLS} p-5 sm:p-6 space-y-4`}>
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            {locale === 'ar' ? 'إعدادات الخصوصية وموافقة الذكاء السحابي' : 'Privacy & Hybrid AI Consent'}
          </h2>
          <div className="text-xs text-[#64748B]">
            {locale === 'ar' ? 'البريد الإلكتروني الخاص:' : 'Private Email:'}{' '}
            <span className="font-mono text-[#0F172A]">{user?.email}</span>
          </div>

          <label className="flex items-start gap-3 text-sm cursor-pointer py-1">
            <input
              type="checkbox"
              checked={aiCloudConsent}
              onChange={(e) => setAiCloudConsent(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#DBEAFE] bg-[#FFFFFF] accent-[#2563EB] text-[#2563EB] focus:ring-[#2563EB]"
            />
            <span>
              <span className="font-medium text-[#0F172A] block">
                {locale === 'ar'
                  ? 'السماح بإرسال سياق المشروع إلى الذكاء الاصطناعي السحابي عند الحاجة'
                  : 'Allow Cloud Gemini AI processing when on-device inference is unavailable or cloud mode is selected'}
              </span>
              <span className="text-xs text-[#64748B]">
                {locale === 'ar'
                  ? 'عند إلغاء التحديد، ستقتصر طلبات الذكاء الاصطناعي على وضع الجهاز المحلي فقط.'
                  : 'When disabled, cloud-routed AI requests are blocked until you explicitly consent.'}
              </span>
            </span>
          </label>

          <label className="flex items-center gap-3 text-sm cursor-pointer py-1">
            <input
              type="checkbox"
              checked={notificationsEnabled}
              onChange={(e) => setNotificationsEnabled(e.target.checked)}
              className="h-5 w-5 shrink-0 rounded border-[#DBEAFE] bg-[#FFFFFF] accent-[#2563EB] text-[#2563EB] focus:ring-[#2563EB]"
            />
            <span className="font-medium text-[#0F172A]">
              {locale === 'ar' ? 'تفعيل الإشعارات داخل التطبيق' : 'Enable in-app Firestore notifications'}
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <span className="text-xs font-medium text-[#64748B]">
              {locale === 'ar' ? 'لغة الواجهة:' : 'Interface Language:'}
            </span>
            <button
              type="button"
              onClick={() => setLocale('en')}
              className={`rounded-full px-4 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold transition-all ${
                locale === 'en'
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#7C3AED] text-[#FFFFFF] shadow-sm'
                  : 'border border-[#DBEAFE] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#EFF6FF]'
              }`}
            >
              English (LTR)
            </button>
            <button
              type="button"
              onClick={() => setLocale('ar')}
              className={`rounded-full px-4 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold transition-all ${
                locale === 'ar'
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#7C3AED] text-[#FFFFFF] shadow-sm'
                  : 'border border-[#DBEAFE] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#EFF6FF]'
              }`}
            >
              العربية (RTL)
            </button>
          </div>
        </div>

        <div className={`${CARD_CLS} p-5 sm:p-6 space-y-2 text-xs text-[#64748B]`}>
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">
            {locale === 'ar' ? 'ضوابط الحساب وحماية البيانات' : 'Account & Data Safeguards'}
          </h2>
          <p className="leading-relaxed">
            {locale === 'ar'
              ? 'يُمسح التخزين المحلي المؤقت للمسودات وبيانات الفحص تلقائياً عند تسجيل الخروج أو تبديل الحساب. ولحماية نزاهة سجلات التحكيم والتدقيق، يقتصر حذف سجلات الحسابات الدائمة على مسؤول المنصة بعد التحقق.'
              : 'Local offline drafts and repository inspection caches are cleared automatically on sign-out or account switch. To preserve competition audit and judging integrity, permanent user record deletion is restricted to platform administrators.'}
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              disabled={privacyBusy}
              onClick={() => void handleExportMyData()}
              className={`${BTN_SECONDARY_CLS} !text-xs`}
            >
              {locale === 'ar' ? 'تصدير بياناتي (JSON)' : 'Export My Data (JSON)'}
            </button>
            <button
              type="button"
              disabled={privacyBusy}
              onClick={() => void handleRequestDeletion()}
              className="rounded-full border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
            >
              {locale === 'ar' ? 'طلب حذف الحساب' : 'Request Account Deletion'}
            </button>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className={BTN_PRIMARY_CLS}
          >
            {saving ? t.common.saving : t.common.save}
          </button>
        </div>
      </form>
    </div>
  );
}
