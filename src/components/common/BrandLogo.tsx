interface BrandLogoProps {
  className?: string;
  iconSize?: number;
  showText?: boolean;
  showBadge?: boolean;
}

export function BrandLogo({
  className = '',
  iconSize = 32,
  showText = true,
  showBadge = false
}: BrandLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      {/* HACKMIND AI PRO — Neural Crystal Brain Emblem */}
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 44 44"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0 drop-shadow-[0_4px_12px_rgba(37,99,235,0.24)]"
      >
        <defs>
          <linearGradient id="hm-brain-grad" x1="6" y1="8" x2="38" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="35%" stopColor="#3B82F6" />
            <stop offset="68%" stopColor="#4F46E5" />
            <stop offset="100%" stopColor="#7C3AED" />
          </linearGradient>
          <linearGradient id="hm-brain-fill" x1="8" y1="8" x2="36" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#9333EA" stopOpacity="0.16" />
          </linearGradient>
          <radialGradient id="hm-brain-glow" cx="22" cy="22" r="20" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#EFF6FF" stopOpacity="0.98" />
            <stop offset="100%" stopColor="#F8FAFC" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="22" cy="22" r="20" fill="url(#hm-brain-glow)" />

        {/* Left Hemisphere Crystal Shell */}
        <path
          d="M20.5 8.5C16.2 8.5 13 11.4 12.6 15C10.3 15.8 8.8 18 8.8 20.6C8.8 22.8 9.9 24.7 11.6 25.8C11.4 29.4 14.3 33.2 18.8 33.2C19.8 33.2 20.5 32.5 20.5 31.4V8.5Z"
          fill="url(#hm-brain-fill)"
          stroke="url(#hm-brain-grad)"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M20.5 14H16.5L14.5 16M20.5 21H14M20.5 27H16L14.5 28.5"
          stroke="#3B82F6"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="14.5" cy="16" r="1.5" fill="#38BDF8" />
        <circle cx="13.5" cy="21" r="1.5" fill="#2563EB" />
        <circle cx="14.5" cy="28.5" r="1.5" fill="#4F46E5" />

        {/* Right Hemisphere Crystal Shell */}
        <path
          d="M23.5 8.5C27.8 8.5 31 11.4 31.4 15C33.7 15.8 35.2 18 35.2 20.6C35.2 22.8 34.1 24.7 32.4 25.8C32.6 29.4 29.7 33.2 25.2 33.2C24.2 33.2 23.5 32.5 23.5 31.4V8.5Z"
          fill="url(#hm-brain-fill)"
          stroke="url(#hm-brain-grad)"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M23.5 14H27.5L29.5 16M23.5 21H30M23.5 27H28L29.5 28.5"
          stroke="#7C3AED"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="29.5" cy="16" r="1.5" fill="#4F46E5" />
        <circle cx="30.5" cy="21" r="1.5" fill="#38BDF8" />
        <circle cx="29.5" cy="28.5" r="1.5" fill="#9333EA" />
      </svg>

      {showText && (
        <span className="flex flex-col leading-none">
          <span className="font-display text-sm sm:text-base font-extrabold tracking-tight text-[#0F172A] flex items-center gap-1.5">
            <span>HACKMIND</span>
            <span className="bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] bg-clip-text text-transparent">
              AI PRO
            </span>
          </span>
          {showBadge && (
            <span className="mt-1 inline-flex w-fit items-center rounded-full bg-gradient-to-r from-[#3B82F6] to-[#7C3AED] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white shadow-sm">
              Neural Crystal
            </span>
          )}
        </span>
      )}
    </span>
  );
}
