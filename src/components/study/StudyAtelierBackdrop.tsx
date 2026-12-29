'use client';

import React from 'react';

/**
 * Lightweight, strictly non-interactive, aria-hidden desk still-life accents
 * for the Study Atelier hero. Uses pure CSS gradients & minimal inline SVG
 * (zero raster downloads, zero animation cost, zero interference with controls).
 */
export function StudyAtelierStillLife() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 overflow-hidden"
    >
      {/* Soft warm desk lamp radial glow on left side */}
      <div
        className="hidden sm:block absolute -top-10 left-4 h-44 w-44 rounded-full opacity-70 dark:opacity-35"
        style={{
          background:
            'radial-gradient(circle, rgba(255, 224, 168, 0.72) 0%, rgba(255, 192, 118, 0.24) 45%, transparent 74%)',
        }}
      />

      {/* Sculpted minimal dome desk lamp silhouette (far top-left edge) */}
      <svg
        viewBox="0 0 120 120"
        className="hidden xl:block absolute top-3 left-2 h-28 w-28 opacity-75 dark:opacity-45"
        fill="none"
      >
        <path
          d="M22 64 C22 34, 42 20, 62 20 C82 20, 102 34, 102 64 Z"
          fill="url(#atelier-lamp-shade)"
        />
        <rect x="58" y="64" width="8" height="44" rx="4" fill="#B5834B" fillOpacity="0.6" />
        <ellipse cx="62" cy="110" rx="26" ry="6" fill="#8E6334" fillOpacity="0.28" />
        <defs>
          <linearGradient id="atelier-lamp-shade" x1="62" y1="20" x2="62" y2="64" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFF7E4" />
            <stop offset="68%" stopColor="#F5D7A2" />
            <stop offset="100%" stopColor="#E4B878" />
          </linearGradient>
        </defs>
      </svg>

      {/* Subtle warm desk shelf plane along bottom edge */}
      <div
        className="absolute inset-x-0 bottom-0 h-14 opacity-80 dark:opacity-45"
        style={{
          background:
            'linear-gradient(180deg, transparent 0%, rgba(226, 200, 174, 0.34) 100%)',
        }}
      />

      {/* Soft spectral lavender sheen at upper right corner */}
      <div
        className="absolute -right-12 -top-12 h-48 w-48 rounded-full opacity-45 dark:opacity-25"
        style={{
          background:
            'radial-gradient(circle, rgba(218, 198, 245, 0.58) 0%, transparent 70%)',
        }}
      />

      {/* Minimal angled notebook accent kept safely above footer controls (xl+) */}
      <div
        className="hidden"
      />
    </div>
  );
}
