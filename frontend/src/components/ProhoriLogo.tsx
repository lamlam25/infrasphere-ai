import React, { useId } from 'react';

interface ProhoriMarkProps {
  /** Pixel size for both width and height of the square emblem. */
  size?: number;
  className?: string;
  decorative?: boolean;
}

/**
 * Standalone SVG emblem for Prohori BD.
 * Combines a guardian shield (Prohori), an infrastructure bridge/radar beacon,
 * and twin delta river waves in the control-room palette.
 */
export const ProhoriMark: React.FC<ProhoriMarkProps> = ({
  size = 40,
  className = '',
  decorative = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const tileBgId = `${uid}-tile-bg`;
  const tileBorderId = `${uid}-tile-border`;
  const shieldGradId = `${uid}-shield-grad`;
  const innerClipId = `${uid}-inner-clip`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={size}
      height={size}
      fill="none"
      className={`shrink-0 ${className}`.trim()}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'Prohori BD'}
      aria-hidden={decorative ? true : undefined}
    >
      <defs>
        <linearGradient id={tileBgId} x1="24" y1="1" x2="24" y2="47" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#162442" />
          <stop offset="100%" stopColor="#0b1222" />
        </linearGradient>
        <linearGradient id={tileBorderId} x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5eead4" stopOpacity="0.5" />
          <stop offset="50%" stopColor="#2dd4bf" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#0d9488" stopOpacity="0.4" />
        </linearGradient>
        <linearGradient id={shieldGradId} x1="10" y1="8" x2="38" y2="41" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5eead4" />
          <stop offset="52%" stopColor="#2dd4bf" />
          <stop offset="100%" stopColor="#0d9488" />
        </linearGradient>
        <clipPath id={innerClipId}>
          <path d="M24 10.6L34.3 14.1C34.7 14.24 35 14.62 35 15.05V22.7C35 29.55 30.4 34.25 24.4 37.15C24.15 37.27 23.85 37.27 23.6 37.15C17.6 34.25 13 29.55 13 22.7V15.05C13 14.62 13.3 14.24 13.7 14.1L24 10.6Z" />
        </clipPath>
      </defs>

      <rect
        x="1"
        y="1"
        width="46"
        height="46"
        rx="12"
        fill={`url(#${tileBgId})`}
        stroke={`url(#${tileBorderId})`}
        strokeWidth="1.25"
      />
      <path
        d="M24 7.5L36.5 11.8C37.28 12.07 37.8 12.8 37.8 13.63V22.8C37.8 31.15 32.1 36.8 24.8 40.3C24.3 40.54 23.7 40.54 23.2 40.3C15.9 36.8 10.2 31.15 10.2 22.8V13.63C10.2 12.8 10.72 12.07 11.5 11.8L24 7.5Z"
        fill={`url(#${shieldGradId})`}
      />
      <path
        d="M24 10.6L34.3 14.1C34.7 14.24 35 14.62 35 15.05V22.7C35 29.55 30.4 34.25 24.4 37.15C24.15 37.27 23.85 37.27 23.6 37.15C17.6 34.25 13 29.55 13 22.7V15.05C13 14.62 13.3 14.24 13.7 14.1L24 10.6Z"
        fill="#0c1526"
      />
      <g clipPath={`url(#${innerClipId})`}>
        <path
          d="M20.4 14.5A4.8 4.8 0 0 1 27.6 14.5"
          stroke="#5eead4"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeOpacity="0.85"
        />
        <path
          d="M14.8 23.1Q24 14.2 33.2 23.1"
          stroke="#2dd4bf"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <circle cx="24" cy="18.7" r="3.1" fill="#0c1526" stroke="#5eead4" strokeWidth="1.6" />
        <circle cx="24" cy="18.7" r="1.25" fill="#f1f5f9" />
        <path
          d="M14.5 27.1C17.5 25.1 20.8 25.1 24 27.1C27.2 29.1 30.5 29.1 33.5 27.1"
          stroke="#2dd4bf"
          strokeWidth="2.15"
          strokeLinecap="round"
        />
        <path
          d="M16.8 31.6C19.2 30.1 21.6 30.1 24 31.6C26.4 33.1 28.8 33.1 31.2 31.6"
          stroke="#5eead4"
          strokeWidth="1.95"
          strokeLinecap="round"
          strokeOpacity="0.78"
        />
      </g>
    </svg>
  );
};

interface ProhoriWordmarkProps {
  /** Height in pixels; width scales proportionally to the SVG viewBox. */
  height?: number;
  showSubtitle?: boolean;
  className?: string;
}

/**
 * Standalone SVG wordmark for "Prohori BD" (with optional subtitle).
 */
export const ProhoriWordmark: React.FC<ProhoriWordmarkProps> = ({
  height = 40,
  showSubtitle = true,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const bdGradId = `${uid}-bd-grad`;

  const viewBoxWidth = showSubtitle ? 168 : 114;
  const viewBoxHeight = showSubtitle ? 40 : 24;
  const width = Math.round((viewBoxWidth / viewBoxHeight) * height);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${viewBoxWidth} ${viewBoxHeight}`}
      width={width}
      height={height}
      fill="none"
      className={`block max-w-full ${className}`.trim()}
      role="img"
      aria-label={showSubtitle ? 'Prohori BD — Infrastructure operations' : 'Prohori BD'}
    >
      <defs>
        <linearGradient id={bdGradId} x1="0" y1="0" x2="0" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5eead4" />
          <stop offset="100%" stopColor="#2dd4bf" />
        </linearGradient>
      </defs>
      <text
        x="0"
        y={showSubtitle ? '18.5' : '19'}
        fontFamily="Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
        fontSize="20.5"
        fontWeight="700"
        letterSpacing="-0.5"
      >
        <tspan fill="#f1f5f9">Prohori</tspan>
        <tspan dx="5.5" fill={`url(#${bdGradId})`} fontWeight="800" letterSpacing="0.4">
          BD
        </tspan>
      </text>
      {showSubtitle && (
        <>
          <rect x="0" y="23.5" width="22" height="1.6" rx="0.8" fill="#2dd4bf" fillOpacity="0.65" />
          <text
            x="0"
            y="36.5"
            fill="#7f8da6"
            fontFamily="Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
            fontSize="11.5"
            fontWeight="500"
            letterSpacing="0.15"
          >
            Infrastructure operations
          </text>
        </>
      )}
    </svg>
  );
};

interface ProhoriLogoProps {
  /** Compact sidebar lockup ("sm") or prominent auth/hero lockup ("lg"). */
  size?: 'sm' | 'md' | 'lg';
  /** When true, renders only the square SVG emblem mark. */
  collapsed?: boolean;
  showSubtitle?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: { mark: 36, wordmark: 34, gap: 'gap-2.5' },
  md: { mark: 42, wordmark: 38, gap: 'gap-3' },
  lg: { mark: 50, wordmark: 44, gap: 'gap-3.5' },
} as const;

/**
 * Unified Prohori BD brand lockup combining the SVG shield emblem and SVG brand text.
 */
export const ProhoriLogo: React.FC<ProhoriLogoProps> = ({
  size = 'md',
  collapsed = false,
  showSubtitle = true,
  className = '',
}) => {
  const dims = SIZE_MAP[size];

  if (collapsed) {
    return <ProhoriMark size={dims.mark} className={className} />;
  }

  return (
    <div className={`inline-flex min-w-0 items-center ${dims.gap} ${className}`.trim()}>
      <ProhoriMark size={dims.mark} decorative />
      <div className="min-w-0 overflow-hidden">
        <ProhoriWordmark height={dims.wordmark} showSubtitle={showSubtitle} />
      </div>
    </div>
  );
};
