import React from "react";

interface IconProps {
  className?: string;
}

/**
 * Sleek flat cyan-blue-violet infinity emblem paired with the V2 heading.
 */
export const InfinityBrandMark: React.FC<IconProps> = ({ className = "w-9 h-9" }) => (
  <svg
    viewBox="0 0 64 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    <defs>
      <linearGradient id="ir-v2-inf-grad" x1="4" y1="6" x2="60" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#06B6D4" />
        <stop offset="50%" stopColor="#2563EB" />
        <stop offset="100%" stopColor="#7C3AED" />
      </linearGradient>
    </defs>
    <path
      d="M17.5 27.5C11.1487 27.5 6 23.2467 6 18C6 12.7533 11.1487 8.5 17.5 8.5C24.8 8.5 28.4 13.7 32 18C35.6 22.3 39.2 27.5 46.5 27.5C52.8513 27.5 58 23.2467 58 18C58 12.7533 52.8513 8.5 46.5 8.5C39.2 8.5 35.6 13.7 32 18C28.4 22.3 24.8 27.5 17.5 27.5Z"
      stroke="url(#ir-v2-inf-grad)"
      strokeWidth="5.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Compact cyan sine micro-wave icon shown in the Sign In / Create Account header.
 */
export const MicroWaveIcon: React.FC<{ reducedMotion?: boolean; className?: string }> = ({
  reducedMotion = false,
  className = "w-7 h-5",
}) => (
  <svg
    viewBox="0 0 36 20"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    <defs>
      <linearGradient id="ir-v2-wave-grad" x1="0" y1="10" x2="36" y2="10" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#06B6D4" />
        <stop offset="55%" stopColor="#3B82F6" />
        <stop offset="100%" stopColor="#8B5CF6" />
      </linearGradient>
    </defs>
    <path
      d="M2 10H6.5L10 3.5L14 16.5L18.5 6.5L22.5 13L26 8.5L29.5 10H34"
      stroke="url(#ir-v2-wave-grad)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={reducedMotion ? undefined : "animate-pulse"}
    />
  </svg>
);

/**
 * Magnifying glass wrapped with an inclined orbital ring for Feature Card 1.
 */
export const DiscoveryOrbitIcon: React.FC<IconProps> = ({ className = "w-6 h-6" }) => (
  <svg
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    <ellipse
      cx="14"
      cy="14"
      rx="11"
      ry="5.2"
      transform="rotate(-28 14 14)"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeOpacity="0.65"
    />
    <circle cx="13" cy="13" r="5.2" stroke="currentColor" strokeWidth="1.75" />
    <path d="M17 17L20.8 20.8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    <circle cx="22.5" cy="9.2" r="1.4" fill="currentColor" fillOpacity="0.85" />
  </svg>
);
