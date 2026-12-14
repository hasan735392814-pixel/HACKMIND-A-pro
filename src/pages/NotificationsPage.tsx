import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Check, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  deleteNotification,
  listDerivedUserActivity,
  listDerivedUserActivityDetailed,
  markNotificationRead,
  subscribeUserNotifications,
  type DerivedActivityItem
} from '../services/firebase/firestoreService';
import type { AppNotification } from '../types/domain';
import { isValidInternalAppLink } from '../utils/validation';
import {
  BTN_SECONDARY_CLS,
  EmptyStateCard,
  PageHeader,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatNotificationType } from '../i18n/statusLabels';

export function NotificationsPage() {
  const { user } = useAuth();
  const { locale, t } = useLanguage();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [derivedActivity, setDerivedActivity] = useState<DerivedActivityItem[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const toMillis = (val: unknown): number => {
    if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
      return (val as { toMillis: () => number }).toMillis();
    }
    if (val && typeof val === 'object' && 'seconds' in val) {
      return Number((val as { seconds: number }).seconds) * 1000;
    }
    return 0;
  };

  useEffect(() => {
    if (!user) return;
    let active = true;
    const loadActivity = async () => {
      try {
        if (typeof listDerivedUserActivityDetailed === 'function') {
          const { items: activity, warnings } = await listDerivedUserActivityDetailed(user.uid);
          if (!active) return;
          setDerivedActivity(activity);
          if (warnings.length > 0) {
            setErrorMsg(warnings.join(' · '));
          }
        } else {
          const activity = await listDerivedUserActivity(user.uid);
          if (!active) return;
          setDerivedActivity(activity);
        }
      } catch (err) {
        if (!active) return;
        setDerivedActivity([]);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : locale === 'ar'
              ? 'تعذر تحميل سجل النشاط.'
              : 'Unable to load derived activity.'
        );
      }
    };
    void loadActivity();

    const unsub = subscribeUserNotifications(
      user.uid,
      (list) => {
        const sorted = [...list].sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        setItems(sorted);
      },
      (err) => {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : locale === 'ar'
              ? 'تعذر مزامنة الإشعارات.'
              : 'Unable to stream notifications.'
        );
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, [user, locale]);

  const handleMarkRead = async (id: string) => {
    setErrorMsg('');
    try {
      await markNotificationRead(id);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : locale === 'ar'
            ? 'تعذر تحديد الإشعار كمقروء.'
            : 'Failed to mark notification read'
      );
    }
  };

  const handleDelete = async (id: string) => {
    setErrorMsg('');
    try {
      await deleteNotification(id);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : locale === 'ar'
            ? 'تعذر حذف الإشعار.'
            : 'Failed to delete notification'
      );
    }
  };

  const safeInternalLink = (link?: string) => (link && isValidInternalAppLink(link) ? link : '/app');

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title={t.sidebar.notifications}
        description={
          locale === 'ar'
            ? 'نشاطات موثقة مباشرة من سجلات Firestore (الدعوات، التسجيلات، مهام التحكيم، والنتائج) بدون إشعارات عابرة للمستخدمين.'
            : 'Authoritative in-app activity derived directly from Firestore records alongside your personal alerts.'
        }
        icon={<Bell className="h-5 w-5" />}
      />

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}

      {derivedActivity.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-700 dark:text-slate-300">
            {locale === 'ar' ? 'تحديثات السجلات الموثقة' : 'Authoritative Activity Updates'}
          </h2>
          {derivedActivity.map((act) => (
            <div
              key={act.id}
              className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm ${
                act.actionRequired
                  ? 'border-indigo-500/40 bg-indigo-500/5'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]'
              }`}
            >
              <div className="space-y-1 min-w-0 flex-1">
                <StatusChip tone={act.actionRequired ? 'accent' : 'neutral'}>
                  {formatNotificationType(act.type, locale)}
                </StatusChip>
                <div>
                  <Link
                    to={safeInternalLink(act.link)}
                    className="font-semibold text-sm text-slate-900 dark:text-white hover:underline"
                  >
                    {act.title}
                  </Link>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">{act.message}</p>
              </div>
              <Link
                to={safeInternalLink(act.link)}
                className={BTN_SECONDARY_CLS}
              >
                {locale === 'ar' ? 'فتح' : 'Open'}
              </Link>
            </div>
          ))}
        </div>
      )}

      {items.length === 0 && derivedActivity.length === 0 ? (
        <EmptyStateCard
          icon={<Bell className="h-5 w-5" />}
          title={locale === 'ar' ? 'لا توجد إشعارات حتى الآن' : 'No notifications yet'}
          description={
            locale === 'ar'
              ? 'ستظهر هنا دعوات الفرق وحالات التسجيل ومهام التحكيم وتحديثات النتائج.'
              : 'Team invitations, registration confirmations, judging assignments, and official results will appear here.'
          }
        />
      ) : items.length > 0 ? (
        <div className="space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-700 dark:text-slate-300">
            {locale === 'ar' ? 'التنبيهات الشخصية' : 'Personal Alerts'}
          </h2>
          {items.map((n) => (
            <div
              key={n.id}
              className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm ${
                n.read
                  ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]'
                  : 'border-indigo-500/40 bg-indigo-500/5'
              }`}
            >
              <div className="space-y-1 min-w-0 flex-1">
                <StatusChip tone={n.read ? 'neutral' : 'accent'}>
                  {formatNotificationType(n.type, locale)}
                </StatusChip>
                <div>
                  <Link
                    to={safeInternalLink(n.link)}
                    className="font-semibold text-sm text-slate-900 dark:text-white hover:underline"
                  >
                    {n.title}
                  </Link>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">{n.message}</p>
              </div>
              <div className="flex items-center gap-2">
                {!n.read && (
                  <button
                    type="button"
                    onClick={() => void handleMarkRead(n.id)}
                    className={BTN_SECONDARY_CLS}
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{locale === 'ar' ? 'تحديد كمقروء' : 'Mark Read'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDelete(n.id)}
                  className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-400 hover:border-red-400/50 hover:text-red-500 transition-colors"
                  aria-label={t.common.delete}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
