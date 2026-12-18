export function HolographicBrainVisual({ className = '' }: { className?: string }) {
  return (
    <div className={`relative flex items-center justify-center select-none ${className}`}>
      {/* Soft icy ambient halo */}
      <div className="absolute inset-0 bg-gradient-to-tr from-[#E0F2FE] via-[#0EA5E9]/15 to-[#6366F1]/10 blur-2xl rounded-full" />

      <svg
        viewBox="0 0 360 260"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full relative z-10 drop-shadow-[0_14px_28px_rgba(14,165,233,0.18)]"
      >
        <defs>
          <linearGradient id="hb-grad-ice" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#6366F1" />
          </linearGradient>

          <linearGradient id="hb-grad-ice-beam" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.28" />
            <stop offset="65%" stopColor="#E0F2FE" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>

          <radialGradient id="hb-pedestal-light" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#E0F2FE" stopOpacity="1" />
            <stop offset="55%" stopColor="#0EA5E9" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </radialGradient>

          <linearGradient id="hb-chip-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#E0F2FE" stopOpacity="0.9" />
          </linearGradient>
        </defs>

        {/* Soft Icy Waves at Base */}
        <path
          d="M28 232 Q105 212 180 226 T332 222"
          stroke="#E0F2FE"
          strokeWidth="6"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M46 242 Q125 224 195 236 T322 232"
          stroke="#BAE6FD"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
          opacity="0.7"
        />

        {/* Vertical Light Beam from Platform */}
        <polygon
          points="140,210 220,210 240,80 120,80"
          fill="url(#hb-grad-ice-beam)"
          opacity="0.7"
        />

        {/* Tiered Light Blue Glowing Platform */}
        <ellipse cx="180" cy="225" rx="110" ry="24" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="2" />
        <ellipse cx="180" cy="221" rx="104" ry="20" fill="#F8FAFC" stroke="#0EA5E9" strokeOpacity="0.35" strokeWidth="1.5" />

        <ellipse cx="180" cy="214" rx="84" ry="17" fill="#E0F2FE" stroke="#0EA5E9" strokeOpacity="0.5" strokeWidth="1.8" />
        <ellipse cx="180" cy="210" rx="78" ry="14" fill="#FFFFFF" stroke="#6366F1" strokeOpacity="0.4" strokeWidth="1.4" />

        <ellipse cx="180" cy="204" rx="58" ry="11" fill="url(#hb-pedestal-light)" />
        <ellipse cx="180" cy="204" rx="52" ry="9" stroke="#0EA5E9" strokeWidth="1.2" strokeOpacity="0.6" />

        {/* Platform Edge Highlights */}
        <path d="M70,225 C70,238 290,238 290,225" stroke="#0EA5E9" strokeWidth="2" strokeOpacity="0.45" fill="none" />
        <path d="M96,214 C96,224 264,224 264,214" stroke="#6366F1" strokeWidth="2" strokeOpacity="0.4" fill="none" />

        {/* Orbital Ring around Ice Blue Brain */}
        <ellipse
          cx="180"
          cy="125"
          rx="95"
          ry="32"
          stroke="url(#hb-grad-ice)"
          strokeWidth="1.8"
          strokeDasharray="6 3"
          transform="rotate(-12 180 125)"
          opacity="0.7"
        />

        {/* 3D Ice Blue Brain */}
        <g transform="translate(180 115) scale(1.15) translate(-50 -45)">
          <path
            d="M50 15 C32 15 20 28 20 44 C20 54 25 62 30 68 C28 78 35 88 50 88 C65 88 72 78 70 68 C75 62 80 54 80 44 C80 28 68 15 50 15 Z"
            fill="#E0F2FE"
            fillOpacity="0.75"
          />

          <path
            d="M47 20 C34 20 25 28 25 40 C25 48 29 55 33 59 C31 66 36 74 47 75"
            stroke="url(#hb-grad-ice)"
            strokeWidth="3"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M47 30 C38 30 33 36 33 44 C33 52 38 56 47 57"
            stroke="#0EA5E9"
            strokeWidth="2.2"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M33 44 C27 44 26 50 31 53"
            stroke="#6366F1"
            strokeWidth="2"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M47 40 C41 40 38 45 42 49 C45 52 47 54 47 62"
            stroke="#0284C7"
            strokeWidth="1.8"
            strokeLinecap="round"
            fill="none"
          />

          <line x1="49" y1="20" x2="49" y2="76" stroke="#0EA5E9" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="4 2" />
          <line x1="51" y1="20" x2="51" y2="76" stroke="#6366F1" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="4 2" />

          <path
            d="M53 20 C66 20 75 28 75 40 C75 48 71 55 67 59 C69 66 64 74 53 75"
            stroke="url(#hb-grad-ice)"
            strokeWidth="3"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M53 30 C62 30 67 36 67 44 C67 52 62 56 53 57"
            stroke="#0EA5E9"
            strokeWidth="2.2"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M67 44 C73 44 74 50 69 53"
            stroke="#6366F1"
            strokeWidth="2"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M53 40 C59 40 62 45 58 49 C55 52 53 54 53 62"
            stroke="#0284C7"
            strokeWidth="1.8"
            strokeLinecap="round"
            fill="none"
          />

          {/* Synapse Nodes */}
          <circle cx="25" cy="40" r="2.5" fill="#0EA5E9" />
          <circle cx="75" cy="40" r="2.5" fill="#0EA5E9" />
          <circle cx="47" cy="20" r="2" fill="#FFFFFF" stroke="#0EA5E9" strokeWidth="1" />
          <circle cx="53" cy="20" r="2" fill="#FFFFFF" stroke="#6366F1" strokeWidth="1" />
          <circle cx="33" cy="59" r="2" fill="#6366F1" />
          <circle cx="67" cy="59" r="2" fill="#6366F1" />
          <circle cx="47" cy="75" r="2.5" fill="#0EA5E9" />
          <circle cx="53" cy="75" r="2.5" fill="#0EA5E9" />
          <circle cx="50" cy="48" r="3" fill="#FFFFFF" stroke="#0EA5E9" strokeWidth="1.2" />
        </g>

        {/* Floating Icy Glass Cards */}
        <g transform="translate(68, 78)">
          <rect width="40" height="36" rx="8" fill="url(#hb-chip-grad)" stroke="#E2E8F0" strokeWidth="1.5" />
          <text x="20" y="24" fill="#0F172A" fontSize="14" fontWeight="bold" fontFamily="monospace" textAnchor="middle">&lt;/&gt;</text>
        </g>

        <g transform="translate(252, 68)">
          <rect width="40" height="36" rx="8" fill="url(#hb-chip-grad)" stroke="#E2E8F0" strokeWidth="1.5" />
          <path
            d="M14 13 h12 v4 c0 3.5 -2.5 6 -6 6 s-6 -2.5 -6 -6 v-4 z M11 15 h3 v2 c0 2 -1 3 -3 3 z M29 15 h-3 v2 c0 2 1 3 3 3 z M17 23 v3 h6 v-3 z M15 26 h10"
            stroke="#0EA5E9"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </g>

        <g transform="translate(244, 126)">
          <rect width="40" height="36" rx="8" fill="url(#hb-chip-grad)" stroke="#E2E8F0" strokeWidth="1.5" />
          <line x1="12" y1="27" x2="12" y2="21" stroke="#0EA5E9" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="17" y1="27" x2="17" y2="16" stroke="#6366F1" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="22" y1="27" x2="22" y2="12" stroke="#0EA5E9" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="27" y1="27" x2="27" y2="18" stroke="#6366F1" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      </svg>
    </div>
  );
}

export function TrophyPedestalVisual({ className = '' }: { className?: string }) {
  return (
    <div className={`relative flex items-center justify-center select-none overflow-hidden rounded-[18px] bg-gradient-to-b from-[#FFFFFF] to-[#E0F2FE]/60 border border-[#E2E8F0] p-2 ${className}`}>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(14,165,233,0.16),transparent_70%)]" />

      <svg
        viewBox="0 0 240 180"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full relative z-10"
      >
        <defs>
          <linearGradient id="tp-trophy-ice" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#6366F1" />
          </linearGradient>

          <linearGradient id="tp-stage-ice" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#E0F2FE" />
            <stop offset="100%" stopColor="#FFFFFF" />
          </linearGradient>

          <radialGradient id="tp-pedestal-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#E0F2FE" stopOpacity="0" />
          </radialGradient>
        </defs>

        <polygon points="120,40 50,150 190,150" fill="url(#tp-pedestal-glow)" />

        <ellipse cx="120" cy="154" rx="72" ry="16" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="2" />
        <ellipse cx="120" cy="151" rx="66" ry="13" fill="#F8FAFC" stroke="#0EA5E9" strokeOpacity="0.4" strokeWidth="1.2" />

        <ellipse cx="120" cy="144" rx="52" ry="11" fill="url(#tp-stage-ice)" stroke="#0EA5E9" strokeWidth="1.6" />
        <ellipse cx="120" cy="141" rx="46" ry="8" fill="#FFFFFF" stroke="#6366F1" strokeWidth="1" strokeOpacity="0.45" />

        <g transform="translate(120, 85)">
          <path
            d="M-22 -32 H22 V-12 C22 2 12 14 0 14 C-12 14 -22 2 -22 -12 Z"
            fill="url(#tp-trophy-ice)"
          />
          <path
            d="M-18 -30 H18 V-12 C18 0 10 10 0 10 C-10 10 -18 0 -18 -12 Z"
            fill="#0EA5E9"
            opacity="0.4"
          />

          <path
            d="M-22 -26 C-32 -26 -32 -6 -20 -4"
            stroke="url(#tp-trophy-ice)"
            strokeWidth="3.5"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M22 -26 C32 -26 32 -6 20 -4"
            stroke="url(#tp-trophy-ice)"
            strokeWidth="3.5"
            strokeLinecap="round"
            fill="none"
          />

          <path d="M-5 14 H5 V26 H-5 Z" fill="url(#tp-trophy-ice)" />

          <polygon points="-16,36 16,36 12,26 -12,26" fill="#0284C7" />
          <rect x="-18" y="36" width="36" height="7" rx="2" fill="url(#tp-trophy-ice)" />

          <polygon
            points="0,-16 2.5,-8 10,-8 4,-3 6.5,5 0,0 -6.5,5 -4,-3 -10,-8 -2.5,-8"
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
            <stop offset="60%" stopColor="#E0F2FE" />
            <stop offset="100%" stopColor="#E2E8F0" />
          </linearGradient>

          <linearGradient id="rk-flame-grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#0EA5E9" />
            <stop offset="60%" stopColor="#6366F1" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#6366F1" stopOpacity="0" />
          </linearGradient>
        </defs>

        <g transform="translate(68, 92) rotate(-45)">
          <path
            d="M-10,0 C-10,25 0,42 0,55 C0,42 10,25 10,0 Z"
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
            stroke="#E2E8F0"
          />
          <path
            d="M0 -42 C7 -30 11 -18 12 -12 H-12 C-11 -18 -7 -30 0 -42 Z"
            fill="#6366F1"
          />
          <circle cx="0" cy="-6" r="6" fill="#0EA5E9" stroke="#E0F2FE" strokeWidth="1.5" />
          <circle cx="-1.5" cy="-7.5" r="2" fill="#FFFFFF" />
          <path d="M-14 10 L-26 28 L-14 26 Z" fill="#0EA5E9" />
          <path d="M14 10 L26 28 L14 26 Z" fill="#6366F1" />
          <path d="M-2 12 H2 V28 H-2 Z" fill="#0EA5E9" />
          <polygon points="-7,30 7,30 9,35 -9,35" fill="#64748B" />
        </g>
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
    blue: '#0EA5E9',
    purple: '#6366F1',
    gold: '#0284C7',
    green: '#0EA5E9'
  };

  const id = `sparkline-grad-${tone}`;

  return (
    <svg viewBox="0 0 100 32" fill="none" className={`w-24 h-8 overflow-visible ${className}`}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeMap[tone]} stopOpacity="0.22" />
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
            <stop offset="0%" stopColor="#6366F1" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#6366F1" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="growth-sky-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0" />
          </linearGradient>
        </defs>

        <path
          d="M0 85 C 60 95, 120 60, 180 75 C 240 90, 300 45, 400 65 L 400 120 L 0 120 Z"
          fill="url(#growth-indigo-fill)"
        />
        <path
          d="M0 85 C 60 95, 120 60, 180 75 C 240 90, 300 45, 400 65"
          stroke="#6366F1"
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
          stroke="#0EA5E9"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
        />

        <circle cx="190" cy="62" r="4.5" fill="#0EA5E9" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx="400" cy="38" r="4.5" fill="#6366F1" stroke="#FFFFFF" strokeWidth="2" />
      </svg>
    </div>
  );
}
