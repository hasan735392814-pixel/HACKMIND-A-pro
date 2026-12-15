interface BrandLogoProps {
  className?: string;
  iconSize?: number;
  showText?: boolean;
}

export function BrandLogo({ className = '', iconSize = 30, showText = true }: BrandLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      {/* HACKMIND AI PRO Neural Brain Emblem (Royal Purple #8B5CF6 -> Electric Blue #3B82F6 -> Tech Cyan #06B6DA) */}
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 44 44"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0 drop-shadow-[0_0_12px_rgba(59,130,246,0.45)]"
      >
        <defs>
          <linearGradient id="hm-brain-grad" x1="6" y1="22" x2="38" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#8B5CF6" />
            <stop offset="50%" stopColor="#3B82F6" />
            <stop offset="100%" stopColor="#06B6DA" />
          </linearGradient>
          <radialGradient id="hm-brain-glow" cx="22" cy="22" r="20" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6366F1" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#081020" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="22" cy="22" r="20" fill="url(#hm-brain-glow)" />

        {/* Left Hemisphere Outer Shell */}
        <path
          d="M20.5 8.5C16.2 8.5 13 11.4 12.6 15C10.3 15.8 8.8 18 8.8 20.6C8.8 22.8 9.9 24.7 11.6 25.8C11.4 29.4 14.3 33.2 18.8 33.2C19.8 33.2 20.5 32.5 20.5 31.4V8.5Z"
          stroke="url(#hm-brain-grad)"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Left Neural Circuit Traces */}
        <path
          d="M20.5 14H16.5L14.5 16M20.5 21H14M20.5 27H16L14.5 28.5"
          stroke="#8B5CF6"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="14.5" cy="16" r="1.4" fill="#8B5CF6" />
        <circle cx="13.5" cy="21" r="1.4" fill="#6366F1" />
        <circle cx="14.5" cy="28.5" r="1.4" fill="#8B5CF6" />

        {/* Right Hemisphere Outer Shell */}
        <path
          d="M23.5 8.5C27.8 8.5 31 11.4 31.4 15C33.7 15.8 35.2 18 35.2 20.6C35.2 22.8 34.1 24.7 32.4 25.8C32.6 29.4 29.7 33.2 25.2 33.2C24.2 33.2 23.5 32.5 23.5 31.4V8.5Z"
          stroke="url(#hm-brain-grad)"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Right Neural Circuit Traces */}
        <path
          d="M23.5 14H27.5L29.5 16M23.5 21H30M23.5 27H28L29.5 28.5"
          stroke="#06B6DA"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="29.5" cy="16" r="1.4" fill="#06B6DA" />
        <circle cx="30.5" cy="21" r="1.4" fill="#3B82F6" />
        <circle cx="29.5" cy="28.5" r="1.4" fill="#06B6DA" />
      </svg>

      {showText && (
        <span className="font-display text-base font-extrabold tracking-tight text-slate-900 dark:text-[#F8FAFC] flex items-center gap-1.5">
          <span>HACKMIND</span>
          <span className="bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#3B82F6] bg-clip-text text-transparent">
            AI PRO
          </span>
        </span>
      )}
    </span>
  );
}
