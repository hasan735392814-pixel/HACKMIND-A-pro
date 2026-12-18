import { useState, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';

interface SafeImageProps {
  src: string;
  alt: string;
  webpSrc?: string;
  className?: string;
  fallbackTitle?: string;
  fallbackSubtitle?: string;
  fallbackIcon?: ReactNode;
  referrerPolicy?: React.HTMLAttributeReferrerPolicy;
  loading?: 'eager' | 'lazy';
}

export function SafeImage({
  src,
  alt,
  webpSrc,
  className = 'h-full w-full object-cover',
  fallbackTitle,
  fallbackSubtitle,
  fallbackIcon,
  referrerPolicy = 'no-referrer',
  loading
}: SafeImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className="flex h-full w-full min-h-[220px] flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#F8FAFC] via-[#FFFFFF] to-[#E0F2FE]/60 p-6 text-center text-[#64748B]"
      >
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#E0F2FE] text-[#0EA5E9]">
          {fallbackIcon || <ImageOff className="h-5 w-5" />}
        </div>
        <div className="text-sm font-semibold text-[#0F172A]">{fallbackTitle || alt}</div>
        {fallbackSubtitle && (
          <div className="max-w-xs text-xs text-[#64748B]">{fallbackSubtitle}</div>
        )}
      </div>
    );
  }

  if (webpSrc) {
    return (
      <picture className="contents">
        <source srcSet={webpSrc} type="image/webp" />
        <img
          src={src}
          alt={alt}
          referrerPolicy={referrerPolicy}
          loading={loading}
          onError={() => setFailed(true)}
          className={className}
        />
      </picture>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy={referrerPolicy}
      loading={loading}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
