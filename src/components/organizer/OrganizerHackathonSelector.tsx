import { useMemo, useState } from 'react';
import { Calendar, RefreshCw, Search } from 'lucide-react';
import type { Hackathon } from '../../types/domain';
import { BTN_PRIMARY_CLS, INPUT_CLS, SELECT_CLS, StatusAlert } from '../common/SaaSUi';
import { formatHackathonStatus } from '../../i18n/statusLabels';

interface OrganizerHackathonSelectorProps {
  id: string;
  label: string;
  hackathons: Hackathon[];
  selectedHackathonId: string;
  onSelectHackathon: (hackathonId: string) => void;
  loading?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  onCreateHackathon?: () => void;
  locale: 'en' | 'ar';
  currentUserId?: string;
  isAdmin?: boolean;
  includeStatusInOption?: boolean;
  helperText?: string;
}

export function OrganizerHackathonSelector({
  id,
  label,
  hackathons,
  selectedHackathonId,
  onSelectHackathon,
  loading = false,
  errorMessage = '',
  onRetry,
  onCreateHackathon,
  locale,
  currentUserId,
  isAdmin = false,
  includeStatusInOption = false,
  helperText
}: OrganizerHackathonSelectorProps) {
  const [searchTerm, setSearchTerm] = useState('');

  const normalizedQuery = searchTerm.trim().toLowerCase();

  const filteredHackathons = useMemo(() => {
    if (!normalizedQuery) return hackathons;
    return hackathons.filter((h) => {
      const haystacks = [
        h.title || '',
        h.id || '',
        h.status || '',
        h.organizerName || '',
        ...(Array.isArray(h.tracks) ? h.tracks : [])
      ];
      return haystacks.some((val) => val.toLowerCase().includes(normalizedQuery));
    });
  }, [hackathons, normalizedQuery]);

  const selectedHackathon = useMemo(
    () => hackathons.find((h) => h.id === selectedHackathonId) || null,
    [hackathons, selectedHackathonId]
  );

  // Keep currently selected hackathon selectable even when search filters other items out
  const displayedOptions = useMemo(() => {
    if (
      !selectedHackathon ||
      filteredHackathons.some((item) => item.id === selectedHackathon.id)
    ) {
      return filteredHackathons;
    }
    return [selectedHackathon, ...filteredHackathons];
  }, [filteredHackathons, selectedHackathon]);

  const selectValue = hackathons.some((h) => h.id === selectedHackathonId)
    ? selectedHackathonId
    : '';

  const showOwnerBadge = Boolean(
    isAdmin &&
      selectedHackathon?.organizerId &&
      currentUserId &&
      selectedHackathon.organizerId !== currentUserId
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          {label}
        </label>
        {hackathons.length > 0 && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {normalizedQuery
              ? locale === 'ar'
                ? `${filteredHackathons.length} من ${hackathons.length}`
                : `${filteredHackathons.length} of ${hackathons.length}`
              : locale === 'ar'
                ? `${hackathons.length} هاكاثون`
                : `${hackathons.length} available`}
          </span>
        )}
      </div>

      {errorMessage && (
        <StatusAlert tone="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{errorMessage}</span>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-red-500/30 bg-white/80 dark:bg-[#0B1528]/80 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-500/10"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{locale === 'ar' ? 'إعادة المحاولة' : 'Retry'}</span>
              </button>
            )}
          </div>
        </StatusAlert>
      )}

      {loading && hackathons.length === 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 dark:border-[#3B82F6]/20 bg-slate-50 dark:bg-[#070E1C] px-3.5 py-2.5 text-xs text-slate-600 dark:text-[#F8FAFC]"
        >
          <RefreshCw className="h-4 w-4 animate-spin text-[#06B6DA] shrink-0" />
          <span>{locale === 'ar' ? 'جاري تحميل قائمة الهاكاثونات...' : 'Loading hackathons...'}</span>
        </div>
      ) : hackathons.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#3B82F6]/25 bg-slate-50/70 dark:bg-[#070E1C] p-3.5 space-y-2.5">
          <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-[#94A3B8]">
            <Calendar className="h-4 w-4 text-[#06B6DA] shrink-0 mt-0.5" />
            <span>
              {locale === 'ar'
                ? 'لا توجد هاكاثونات متاحة للاختيار حالياً. أنشئ هاكاثوناً جديداً من تبويب الفعاليات للبدء.'
                : 'No hackathons found yet. Create a hackathon in the Events tab to assign judges and publish rankings.'}
            </span>
          </div>
          {onCreateHackathon && (
            <button
              type="button"
              onClick={onCreateHackathon}
              className={BTN_PRIMARY_CLS}
            >
              {locale === 'ar' ? 'إنشاء هاكاثون الآن' : 'Create Hackathon'}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 start-3 h-3.5 w-3.5 text-slate-400 dark:text-[#94A3B8]"
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-label={locale === 'ar' ? 'بحث في الهاكاثونات' : 'Search hackathons'}
              placeholder={
                locale === 'ar' ? 'ابحث باسم الهاكاثون أو المسار...' : 'Search hackathons by title or track...'
              }
              className={`${INPUT_CLS} min-h-[40px] ps-9 text-xs`}
            />
          </div>

          <select
            id={id}
            value={selectValue}
            disabled={loading}
            onChange={(e) => onSelectHackathon(e.target.value)}
            className={`${SELECT_CLS} w-full min-h-[44px] text-sm font-medium`}
          >
            <option value="">
              {locale === 'ar' ? 'اختر هاكاثوناً...' : 'Select hackathon...'}
            </option>
            {displayedOptions.map((h) => {
              const titleLabel = (h.title || '').trim() || h.id;
              const statusSuffix = includeStatusInOption
                ? ` (${formatHackathonStatus(h.status, locale)})`
                : '';
              const ownerSuffix =
                isAdmin && h.organizerId && h.organizerId !== currentUserId
                  ? ` — ${(h.organizerName || h.organizerId).trim()}`
                  : '';
              return (
                <option key={h.id} value={h.id}>
                  {`${titleLabel}${statusSuffix}${ownerSuffix}`}
                </option>
              );
            })}
          </select>

          {normalizedQuery && filteredHackathons.length === 0 && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-amber-700 dark:text-amber-300">
              <span>
                {locale === 'ar'
                  ? 'لا توجد هاكاثونات مطابقة لعبارة البحث.'
                  : 'No hackathons match your search query.'}
              </span>
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="font-semibold underline hover:no-underline"
              >
                {locale === 'ar' ? 'مسح البحث' : 'Clear search'}
              </button>
            </div>
          )}

          {showOwnerBadge && selectedHackathon && (
            <p className="text-[11px] text-[#6366F1] dark:text-[#06B6DA]">
              {locale === 'ar'
                ? `المنظّم المالك: ${selectedHackathon.organizerName || selectedHackathon.organizerId}`
                : `Managed on behalf of organizer: ${selectedHackathon.organizerName || selectedHackathon.organizerId}`}
            </p>
          )}
        </div>
      )}

      {helperText && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{helperText}</p>
      )}
    </div>
  );
}
