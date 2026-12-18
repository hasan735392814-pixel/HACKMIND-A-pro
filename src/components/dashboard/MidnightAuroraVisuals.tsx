export function HolographicBrainVisual({
  className = '',
  showBadgeChips = false,
  isAr = false
}: {
  className?: string;
  showBadgeChips?: boolean;
  isAr?: boolean;
}) {
  return (
    <div className={`relative flex items-center justify-center select-none ${className}`}>
      {/* Luminous Neural Crystal ambient aura */}
      <div className="pointer-events-none absolute inset-2 rounded-full bg-[radial-gradient(circle_at_50%_42%,rgba(56,189,248,0.32),rgba(59,130,246,0.20)_44%,rgba(124,58,237,0.16)_68%,transparent_86%)] blur-2xl" />

      <svg
        viewBox="0 0 380 280"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full relative z-10 drop-shadow-[0_18px_36px_rgba(37,99,235,0.26)]"
      >
        <defs>
          <linearGradient id="nc-brain-grad" x1="12%" y1="8%" x2="88%" y2="92%">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="32%" stopColor="#3B82F6" />
            <stop offset="65%" stopColor="#4F46E5" />
            <stop offset="86%" stopColor="#7C3AED" />
            <stop offset="100%" stopColor="#9333EA" />
          </linearGradient>

          <linearGradient id="nc-brain-core" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.90" />
            <stop offset="45%" stopColor="#DBEAFE" stopOpacity="0.86" />
            <stop offset="100%" stopColor="#EDE9FE" stopOpacity="0.78" />
          </linearGradient>

          <linearGradient id="nc-beam-grad" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.42" />
            <stop offset="52%" stopColor="#4F46E5" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="nc-pedestal-ring" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="38%" stopColor="#2563EB" />
            <stop offset="75%" stopColor="#4F46E5" />
            <stop offset="100%" stopColor="#7C3AED" />
          </linearGradient>

          <radialGradient id="nc-pedestal-surface" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
            <stop offset="52%" stopColor="#DBEAFE" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.48" />
          </radialGradient>

          <linearGradient id="nc-glass-chip" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.94" />
            <stop offset="100%" stopColor="#EFF6FF" stopOpacity="0.88" />
          </linearGradient>
        </defs>

        {/* Flowing crystal waves underneath pedestal */}
        <path
          d="M16 244 Q105 216 190 236 T364 230"
          stroke="#DBEAFE"
          strokeWidth="8"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M36 258 Q128 232 204 248 T348 244"
          stroke="#38BDF8"
          strokeOpacity="0.52"
          strokeWidth="3.5"
          strokeLinecap="round"
          fill="none"
        />

        {/* Holographic projection cone */}
        <polygon points="122,222 258,222 284,78 96,78" fill="url(#nc-beam-grad)" />

        {/* Three-tier luminous futuristic pedestal */}
        <ellipse cx="190" cy="240" rx="122" ry="26" fill="#FFFFFF" stroke="#DBEAFE" strokeWidth="2" />
        <ellipse cx="190" cy="236" rx="114" ry="21" fill="#EFF6FF" stroke="#3B82F6" strokeOpacity="0.42" strokeWidth="1.6" />

        <ellipse cx="190" cy="226" rx="94" ry="18" fill="url(#nc-pedestal-ring)" fillOpacity="0.92" />
        <ellipse cx="190" cy="222" rx="86" ry="15" fill="#F8FAFC" stroke="#38BDF8" strokeWidth="1.6" />

        <ellipse cx="190" cy="214" rx="64" ry="12" fill="url(#nc-pedestal-surface)" />
        <ellipse cx="190" cy="214" rx="56" ry="9" stroke="#3B82F6" strokeWidth="1.4" strokeOpacity="0.78" />

        {/* Orbital telemetry rings */}
        <ellipse
          cx="190"
          cy="128"
          rx="108"
          ry="34"
          stroke="url(#nc-brain-grad)"
          strokeWidth="1.8"
          strokeDasharray="6 4"
          transform="rotate(-11 190 128)"
          opacity="0.75"
        />
        <ellipse
          cx="190"
          cy="128"
          rx="96"
          ry="28"
          stroke="#9333EA"
          strokeOpacity="0.35"
          strokeWidth="1.25"
          transform="rotate(9 190 128)"
        />

        {/* Luminous 2-Hemisphere Holographic Brain */}
        <g transform="translate(190 120) scale(1.24) translate(-50 -45)">
          <path
            d="M50 13 C31 13 18 26 18 43 C18 54 23 63 29 69 C27 80 35 90 50 90 C65 90 73 80 71 69 C77 63 82 54 82 43 C82 26 69 13 50 13 Z"
            fill="url(#nc-brain-core)"
          />

          {/* Left Hemisphere Neural Web */}
          <path
            d="M47 18 C33 18 23 27 23 40 C23 49 27 56 32 61 C30 69 36 78 47 79"
            stroke="url(#nc-brain-grad)"
            strokeWidth="3.2"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M47 29 C37 29 31 36 31 44 C31 53 37 58 47 59"
            stroke="#38BDF8"
            strokeWidth="2.3"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M32 45 C25 45 24 51 30 55"
            stroke="#4F46E5"
            strokeWidth="2.1"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M47 40 C40 40 37 45 41 50 C45 53 47 56 47 64"
            stroke="#2563EB"
            strokeWidth="1.9"
            strokeLinecap="round"
            fill="none"
          />

          {/* Corpus Callosum Luminance */}
          <line x1="48.8" y1="18" x2="48.8" y2="79" stroke="#38BDF8" strokeWidth="2.3" strokeLinecap="round" strokeDasharray="4 2.5" />
          <line x1="51.2" y1="18" x2="51.2" y2="79" stroke="#7C3AED" strokeWidth="2.3" strokeLinecap="round" strokeDasharray="4 2.5" />

          {/* Right Hemisphere Neural Web */}
          <path
            d="M53 18 C67 18 77 27 77 40 C77 49 73 56 68 61 C70 69 64 78 53 79"
            stroke="url(#nc-brain-grad)"
            strokeWidth="3.2"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M53 29 C63 29 69 36 69 44 C69 53 63 58 53 59"
            stroke="#7C3AED"
            strokeWidth="2.3"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M68 45 C75 45 76 51 70 55"
            stroke="#9333EA"
            strokeWidth="2.1"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M53 40 C60 40 63 45 59 50 C55 53 53 56 53 64"
            stroke="#4F46E5"
            strokeWidth="1.9"
            strokeLinecap="round"
            fill="none"
          />

          {/* Glowing Synaptic Nodes */}
          <circle cx="23" cy="40" r="2.7" fill="#FFFFFF" stroke="#38BDF8" strokeWidth="1.5" />
          <circle cx="77" cy="40" r="2.7" fill="#FFFFFF" stroke="#9333EA" strokeWidth="1.5" />
          <circle cx="47" cy="18" r="2.3" fill="#FFFFFF" stroke="#3B82F6" strokeWidth="1.4" />
          <circle cx="53" cy="18" r="2.3" fill="#FFFFFF" stroke="#7C3AED" strokeWidth="1.4" />
          <circle cx="32" cy="61" r="2.3" fill="#3B82F6" />
          <circle cx="68" cy="61" r="2.3" fill="#9333EA" />
          <circle cx="47" cy="79" r="2.5" fill="#2563EB" />
          <circle cx="53" cy="79" r="2.5" fill="#7C3AED" />
          <circle cx="50" cy="49" r="3.4" fill="#FFFFFF" stroke="#38BDF8" strokeWidth="1.5" />
        </g>

        {/* Ambient floating glass icon chips */}
        <g transform="translate(52, 74)">
          <rect width="42" height="38" rx="12" fill="url(#nc-glass-chip)" stroke="#DBEAFE" strokeWidth="1.6" />
          <text x="21" y="24" fill="#0F172A" fontSize="13" fontWeight="bold" fontFamily="monospace" textAnchor="middle">&lt;/&gt;</text>
        </g>

        <g transform="translate(284, 62)">
          <rect width="42" height="38" rx="12" fill="url(#nc-glass-chip)" stroke="#DBEAFE" strokeWidth="1.6" />
          <path
            d="M15 13 h12 v4 c0 3.5 -2.5 6 -6 6 s-6 -2.5 -6 -6 v-4 z M12 15 h3 v2 c0 2 -1 3 -3 3 z M30 15 h-3 v2 c0 2 1 3 3 3 z M18 23 v3 h6 v-3 z M16 26 h10"
            stroke="#2563EB"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </g>

        <g transform="translate(280, 128)">
          <rect width="42" height="38" rx="12" fill="url(#nc-glass-chip)" stroke="#DBEAFE" strokeWidth="1.6" />
          <line x1="13" y1="28" x2="13" y2="21" stroke="#38BDF8" strokeWidth="2.6" strokeLinecap="round" />
          <line x1="18.5" y1="28" x2="18.5" y2="16" stroke="#3B82F6" strokeWidth="2.6" strokeLinecap="round" />
          <line x1="24" y1="28" x2="24" y2="12" stroke="#4F46E5" strokeWidth="2.6" strokeLinecap="round" />
          <line x1="29.5" y1="28" x2="29.5" y2="18" stroke="#7C3AED" strokeWidth="2.6" strokeLinecap="round" />
        </g>
      </svg>

      {showBadgeChips && (
        <div className="pointer-events-none hidden sm:flex flex-col gap-2 absolute start-3 top-4 z-20">
          <div className="nc-glass-pill rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#0F172A]">
            {isAr ? 'مدعوم بالذكاء الاصطناعي' : 'AI Powered'}
          </div>
          <div className="nc-glass-pill rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#2563EB]">
            {isAr ? 'آمن وموثوق' : 'Secure & Reliable'}
          </div>
          <div className="nc-glass-pill rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#7C3AED]">
            {isAr ? 'مجتمع عالمي' : 'Global Community'}
          </div>
        </div>
      )}
    </div>
  );
}

export function TrophyPedestalVisual({ className = '' }: { className?: string }) {
  return (
    <div className={`relative flex items-center justify-center select-none overflow-hidden rounded-[20px] bg-gradient-to-br from-[#FFFFFF] via-[#EFF6FF] to-[#DBEAFE]/90 border border-[#DBEAFE] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] ${className}`}>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,rgba(56,189,248,0.22),rgba(124,58,237,0.12)_55%,transparent_75%)]" />

      <svg
        viewBox="0 0 240 180"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full relative z-10"
      >
        <defs>
          <linearGradient id="tp-trophy-crystal" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="45%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#7C3AED" />
          </linearGradient>

          <linearGradient id="tp-stage-crystal" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#DBEAFE" />
            <stop offset="100%" stopColor="#FFFFFF" />
          </linearGradient>

          <radialGradient id="tp-pedestal-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#DBEAFE" stopOpacity="0" />
          </radialGradient>
        </defs>

        <polygon points="120,38 48,150 192,150" fill="url(#tp-pedestal-glow)" />

        {/* Crystal laurel arcs */}
        <path d="M62 124 C50 100 54 72 72 56" stroke="#38BDF8" strokeOpacity="0.55" strokeWidth="3.5" strokeLinecap="round" strokeDasharray="3 5" fill="none" />
        <path d="M178 124 C190 100 186 72 168 56" stroke="#7C3AED" strokeOpacity="0.45" strokeWidth="3.5" strokeLinecap="round" strokeDasharray="3 5" fill="none" />

        <ellipse cx="120" cy="154" rx="74" ry="16" fill="#FFFFFF" stroke="#DBEAFE" strokeWidth="2" />
        <ellipse cx="120" cy="151" rx="68" ry="13" fill="#F8FAFC" stroke="#3B82F6" strokeOpacity="0.38" strokeWidth="1.2" />

        <ellipse cx="120" cy="144" rx="54" ry="11" fill="url(#tp-stage-crystal)" stroke="#3B82F6" strokeWidth="1.6" />
        <ellipse cx="120" cy="141" rx="46" ry="8" fill="#FFFFFF" stroke="#4F46E5" strokeWidth="1" strokeOpacity="0.45" />

        <g transform="translate(120, 84)">
          <path
            d="M-23 -33 H23 V-12 C23 3 13 15 0 15 C-13 15 -23 3 -23 -12 Z"
            fill="url(#tp-trophy-crystal)"
          />
          <path
            d="M-18 -30 H18 V-12 C18 0 10 10 0 10 C-10 10 -18 0 -18 -12 Z"
            fill="#FFFFFF"
            opacity="0.28"
          />

          <path
            d="M-23 -26 C-34 -26 -34 -5 -21 -3"
            stroke="url(#tp-trophy-crystal)"
            strokeWidth="3.5"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M23 -26 C34 -26 34 -5 21 -3"
            stroke="url(#tp-trophy-crystal)"
            strokeWidth="3.5"
            strokeLinecap="round"
            fill="none"
          />

          <path d="M-5 15 H5 V27 H-5 Z" fill="url(#tp-trophy-crystal)" />

          <polygon points="-16,37 16,37 12,27 -12,27" fill="#4F46E5" />
          <rect x="-19" y="37" width="38" height="7" rx="2.5" fill="url(#tp-trophy-crystal)" />

          <polygon
            points="0,-16 2.8,-8 10.5,-8 4.2,-3 6.8,5 0,0 -6.8,5 -4.2,-3 -10.5,-8 -2.8,-8"
            fill="#FFFFFF"
          />
        </g>
      </svg>
    </div>
  );
}

export function RocketLaunchVisual({ className = '' }: { className?: string }) {
  return (
    <div className={`relative flex items-center justify-center select-none ${className}`}>
      <svg
        viewBox="0 0 160 160"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full"
      >
        <defs>
          <linearGradient id="rk-body-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="55%" stopColor="#DBEAFE" />
            <stop offset="100%" stopColor="#EDE9FE" />
          </linearGradient>

          <linearGradient id="rk-flame-grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="55%" stopColor="#4F46E5" stopOpacity="0.68" />
            <stop offset="100%" stopColor="#9333EA" stopOpacity="0" />
          </linearGradient>
        </defs>

        <g transform="translate(68, 92) rotate(-45)">
          <path
            d="M-10,0 C-10,25 0,42 0,56 C0,42 10,25 10,0 Z"
            fill="url(#rk-flame-grad)"
          />
          <path
            d="M-5,0 C-5,16 0,26 0,34 C0,26 5,16 5,0 Z"
            fill="#FFFFFF"
          />
        </g>

        <g transform="translate(86, 68) rotate(45)">
          <path
            d="M0 -42 C14 -20 16 12 14 30 H-14 C-16 12 -14 -20 0 -42 Z"
            fill="url(#rk-body-grad)"
            stroke="#DBEAFE"
          />
          <path
            d="M0 -42 C7 -30 11 -18 12 -12 H-12 C-11 -18 -7 -30 0 -42 Z"
            fill="#2563EB"
          />
          <circle cx="0" cy="-6" r="6" fill="#38BDF8" stroke="#DBEAFE" strokeWidth="1.5" />
          <circle cx="-1.5" cy="-7.5" r="2" fill="#FFFFFF" />
          <path d="M-14 10 L-26 28 L-14 26 Z" fill="#3B82F6" />
          <path d="M14 10 L26 28 L14 26 Z" fill="#7C3AED" />
          <path d="M-2 12 H2 V28 H-2 Z" fill="#4F46E5" />
          <polygon points="-7,30 7,30 9,35 -9,35" fill="#64748B" />
        </g>
      </svg>
    </div>
  );
}

export function HybridAINodeVisual({ className = '' }: { className?: string }) {
  return (
    <div className={`relative flex items-center justify-center overflow-hidden rounded-[20px] bg-gradient-to-br from-[#EFF6FF] via-[#FFFFFF] to-[#EDE9FE]/70 p-6 ${className}`}>
      <div className="pointer-events-none absolute -top-12 -end-12 h-44 w-44 rounded-full bg-[#38BDF8]/20 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-12 -start-12 h-44 w-44 rounded-full bg-[#7C3AED]/15 blur-2xl" />
      <svg viewBox="0 0 360 220" fill="none" className="w-full h-full max-w-[360px] relative z-10">
        <defs>
          <linearGradient id="hn-line" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="50%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#7C3AED" />
          </linearGradient>
        </defs>
        <path d="M76 110 C125 65 235 65 284 110" stroke="url(#hn-line)" strokeWidth="2.5" strokeDasharray="6 4" />
        <path d="M76 110 C125 155 235 155 284 110" stroke="#4F46E5" strokeOpacity="0.45" strokeWidth="2" />
        <rect x="24" y="72" width="100" height="76" rx="18" fill="#FFFFFF" stroke="#DBEAFE" strokeWidth="2" />
        <circle cx="74" cy="98" r="14" fill="#EFF6FF" stroke="#38BDF8" strokeWidth="2" />
        <circle cx="74" cy="98" r="5" fill="#2563EB" />
        <rect x="44" y="122" width="60" height="8" rx="4" fill="#DBEAFE" />
        <rect x="236" y="72" width="100" height="76" rx="18" fill="#FFFFFF" stroke="#DBEAFE" strokeWidth="2" />
        <circle cx="286" cy="98" r="14" fill="#EDE9FE" stroke="#7C3AED" strokeWidth="2" />
        <circle cx="286" cy="98" r="5" fill="#9333EA" />
        <rect x="256" y="122" width="60" height="8" rx="4" fill="#EDE9FE" />
        <circle cx="180" cy="110" r="24" fill="url(#hn-line)" />
        <path d="M172 110 L178 116 L190 103" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export function EvidenceAuditCrystalVisual({ className = '' }: { className?: string }) {
  return (
    <div className={`relative flex items-center justify-center overflow-hidden rounded-[20px] bg-gradient-to-br from-[#F8FAFC] via-[#EFF6FF] to-[#DBEAFE]/80 p-6 ${className}`}>
      <div className="pointer-events-none absolute -top-10 -start-10 h-44 w-44 rounded-full bg-[#3B82F6]/20 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-10 -end-10 h-44 w-44 rounded-full bg-[#9333EA]/14 blur-2xl" />
      <svg viewBox="0 0 380 220" fill="none" className="w-full h-full max-w-[380px] relative z-10">
        <defs>
          <linearGradient id="ea-bar" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="55%" stopColor="#4F46E5" />
            <stop offset="100%" stopColor="#7C3AED" />
          </linearGradient>
        </defs>
        <rect x="34" y="26" width="312" height="168" rx="20" fill="#FFFFFF" fillOpacity="0.92" stroke="#DBEAFE" strokeWidth="2" />
        <rect x="56" y="48" width="140" height="12" rx="6" fill="#0F172A" fillOpacity="0.85" />
        <rect x="274" y="44" width="52" height="20" rx="10" fill="#EFF6FF" stroke="#3B82F6" strokeOpacity="0.4" />
        <rect x="56" y="84" width="210" height="10" rx="5" fill="#DBEAFE" />
        <rect x="56" y="84" width="176" height="10" rx="5" fill="url(#ea-bar)" />
        <rect x="56" y="114" width="210" height="10" rx="5" fill="#DBEAFE" />
        <rect x="56" y="114" width="150" height="10" rx="5" fill="#38BDF8" />
        <rect x="56" y="144" width="210" height="10" rx="5" fill="#EDE9FE" />
        <rect x="56" y="144" width="190" height="10" rx="5" fill="#7C3AED" />
        <circle cx="304" cy="124" r="22" fill="#EFF6FF" stroke="#2563EB" strokeWidth="2" />
        <path d="M295 124 L301 130 L314 117" stroke="#2563EB" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export function NeonSparkline({
  tone = 'blue',
  className = ''
}: {
  tone?: 'blue' | 'purple' | 'gold' | 'green';
  className?: string;
}) {
  const strokeMap = {
    blue: '#3B82F6',
    purple: '#7C3AED',
    gold: '#2563EB',
    green: '#38BDF8'
  };

  const id = `sparkline-grad-${tone}`;

  return (
    <svg viewBox="0 0 100 32" fill="none" className={`w-24 h-8 overflow-visible ${className}`}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeMap[tone]} stopOpacity="0.24" />
          <stop offset="100%" stopColor={strokeMap[tone]} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M2 28 C 22 28, 32 20, 50 18 C 68 16, 78 6, 98 4 L 98 32 L 2 32 Z"
        fill={`url(#${id})`}
      />
      <path
        d="M2 28 C 22 28, 32 20, 50 18 C 68 16, 78 6, 98 4"
        stroke={strokeMap[tone]}
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

export function NeonWaveGrowthChart({ className = '' }: { className?: string }) {
  return (
    <div className={`relative w-full h-36 flex flex-col justify-end ${className}`}>
      <svg
        viewBox="0 0 400 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full overflow-visible"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="growth-indigo-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#4F46E5" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="growth-sky-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
          </linearGradient>
        </defs>

        <path
          d="M0 85 C 60 95, 120 60, 180 75 C 240 90, 300 45, 400 65 L 400 120 L 0 120 Z"
          fill="url(#growth-indigo-fill)"
        />
        <path
          d="M0 85 C 60 95, 120 60, 180 75 C 240 90, 300 45, 400 65"
          stroke="#7C3AED"
          strokeWidth="2.5"
          strokeLinecap="round"
          fill="none"
        />

        <path
          d="M0 98 C 70 80, 130 92, 190 62 C 250 32, 320 70, 400 38 L 400 120 L 0 120 Z"
          fill="url(#growth-sky-fill)"
        />
        <path
          d="M0 98 C 70 80, 130 92, 190 62 C 250 32, 320 70, 400 38"
          stroke="#3B82F6"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
        />

        <circle cx="190" cy="62" r="4.5" fill="#3B82F6" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx="400" cy="38" r="4.5" fill="#9333EA" stroke="#FFFFFF" strokeWidth="2" />
      </svg>
    </div>
  );
}
