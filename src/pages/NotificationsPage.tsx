import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Check, CheckCheck, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  deleteNotification,
  listDerivedUserActivity,
  listDerivedUserActivityDetailed,
  markAllNotificationsRead,
  markNotificationRead,
  subscribeUserNotifications,
  type DerivedActivityItem
} from '../services/firebase/firestoreService';
import type { AppNotification } from '../types/domain';
import { isValidInternalAppLink } from '../utils/validation';
import {
  BTN_SECONDARY_CLS,
  CARD_CLS,
  EmptyStateCard,
  PageHeader,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatNotificationType } from '../i18n/statusLabels';

export function NotificationsPage() {
  const { user, emailVerified } = useAuth();
  const { locale, t } = useLanguage();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [derivedActivity, setDerivedActivity] = useState<DerivedActivityItem[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [markingAll, setMarkingAll] = useState(false);
  const markingAllRef = useRef(false);
  const markingIdsRef = useRef<Set<string>>(new Set());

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

  const unreadOwnItems = user
    ? items.filter((n) => n.userId === user.uid && !n.read)
    : [];

  const handleMarkRead = async (id: string) => {
    if (!user || markingIdsRef.current.has(id)) return;
    const target = items.find((n) => n.id === id);
    if (!target || target.read || target.userId !== user.uid) return;
    markingIdsRef.current.add(id);
    setErrorMsg('');
    setSuccessMsg('');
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
    } finally {
      markingIdsRef.current.delete(id);
    }
  };

  const handleMarkAllRead = async () => {
    if (!user || markingAllRef.current) return;
    setErrorMsg('');
    setSuccessMsg('');

    if (unreadOwnItems.length === 0) {
      setSuccessMsg(
        locale === 'ar'
          ? 'لا توجد إشعارات غير مقروءة.'
          : 'There are no unread notifications.'
      );
      return;
    }

    if (!emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يرجى توثيق بريدك الإلكتروني أولاً لتحديث حالة الإشعارات.'
          : 'Please verify your email address before updating notifications.'
      );
      return;
    }

    markingAllRef.current = true;
    setMarkingAll(true);
    try {
      const result = await markAllNotificationsRead(user.uid);
      if (result.updatedCount === 0) {
        setSuccessMsg(
          locale === 'ar'
            ? 'جميع إشعاراتك مقروءة بالفعل.'
            : 'All of your notifications are already marked as read.'
        );
      } else {
        setItems((prev) =>
          prev.map((n) => (n.userId === user.uid ? { ...n, read: true } : n))
        );
        setSuccessMsg(
          locale === 'ar'
            ? `تم تحديد ${result.updatedCount} إشعار كمقروء بنجاح.`
            : `Marked ${result.updatedCount} notification${result.updatedCount === 1 ? '' : 's'} as read.`
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : locale === 'ar'
            ? 'تعذر تحديد جميع الإشعارات كمقروءة.'
            : 'Failed to mark all notifications as read.'
      );
    } finally {
      markingAllRef.current = false;
      setMarkingAll(false);
    }
  };

  const handleDelete = async (id: string) => {
    setErrorMsg('');
    setSuccessMsg('');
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
        actions={
          items.length > 0 ? (
            <button
              type="button"
              disabled={markingAll || unreadOwnItems.length === 0 || !user}
              onClick={() => void handleMarkAllRead()}
              className={BTN_SECONDARY_CLS}
            >
              <CheckCheck className="h-4 w-4 text-[#2563EB]" />
              <span>
                {markingAll
                  ? locale === 'ar'
                    ? 'جاري التحديث...'
                    : 'Updating...'
                  : locale === 'ar'
                    ? unreadOwnItems.length > 0
                      ? `تحديد الكل كمقروء (${unreadOwnItems.length})`
                      : 'تحديد الكل كمقروء'
                    : unreadOwnItems.length > 0
                      ? `Mark all as read (${unreadOwnItems.length})`
                      : 'Mark all as read'}
              </span>
            </button>
          ) : undefined
        }
      />

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {successMsg && <StatusAlert tone="success">{successMsg}</StatusAlert>}

      {derivedActivity.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-display text-sm font-semibold text-[#64748B]">
            {locale === 'ar' ? 'تحديثات السجلات الموثقة' : 'Authoritative Activity Updates'}
          </h2>
          {derivedActivity.map((act) => (
            <div
              key={act.id}
              className={`p-4 flex flex-wrap items-center justify-between gap-4 ${
                act.actionRequired
                  ? 'rounded-[20px] border border-[#60A5FA]/45 bg-[#DBEAFE]/55 shadow-sm'
                  : CARD_CLS
              }`}
            >
              <div className="space-y-1 min-w-0 flex-1">
                <StatusChip tone={act.actionRequired ? 'accent' : 'neutral'}>
                  {formatNotificationType(act.type, locale)}
                </StatusChip>
                <div>
                  <Link
                    to={safeInternalLink(act.link)}
                    className="font-semibold text-sm text-[#0F172A] hover:text-[#2563EB] hover:underline transition-colors"
                  >
                    {act.title}
                  </Link>
                </div>
                <p className="text-xs text-[#64748B]">{act.message}</p>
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
          <h2 className="font-display text-sm font-semibold text-[#64748B]">
            {locale === 'ar' ? 'التنبيهات الشخصية' : 'Personal Alerts'}
          </h2>
          {items.map((n) => (
            <div
              key={n.id}
              className={`p-4 flex flex-wrap items-center justify-between gap-4 ${
                n.read
                  ? CARD_CLS
                  : 'rounded-[20px] border border-[#60A5FA]/45 bg-[#DBEAFE]/55 shadow-sm'
              }`}
            >
              <div className="space-y-1 min-w-0 flex-1">
                <StatusChip tone={n.read ? 'neutral' : 'accent'}>
                  {formatNotificationType(n.type, locale)}
                </StatusChip>
                <div>
                  <Link
                    to={safeInternalLink(n.link)}
                    className="font-semibold text-sm text-[#0F172A] hover:text-[#2563EB] hover:underline transition-colors"
                  >
                    {n.title}
                  </Link>
                </div>
                <p className="text-xs text-[#64748B]">{n.message}</p>
              </div>
              <div className="flex items-center gap-2">
                {!n.read && (
                  <button
                    type="button"
                    onClick={() => void handleMarkRead(n.id)}
                    className={BTN_SECONDARY_CLS}
                  >
                    <Check className="h-3.5 w-3.5 text-[#3B82F6]" />
                    <span>{locale === 'ar' ? 'تحديد كمقروء' : 'Mark Read'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDelete(n.id)}
                  className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#DBEAFE] bg-[#FFFFFF] text-[#64748B] hover:border-rose-300 hover:text-rose-600 transition-colors"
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
