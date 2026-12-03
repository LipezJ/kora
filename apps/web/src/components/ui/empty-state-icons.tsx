import type { SceneLayoutId } from '@kora/shared';

/**
 * Exact empty-state SVG illustrations from App UGC · UI móvil.pdf (pages 19–24).
 */

export function ProjectsEmptyIcon() {
  return (
    <svg
      width="112"
      height="96"
      viewBox="0 0 112 96"
      fill="none"
      aria-hidden="true"
      className="text-foreground"
    >
      <rect
        x="16"
        y="14"
        width="46"
        height="68"
        rx="10"
        transform="rotate(-9 16 14)"
        fill="var(--card)"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.5"
      />
      <rect
        x="52"
        y="8"
        width="46"
        height="68"
        rx="10"
        transform="rotate(9 52 8)"
        fill="var(--card)"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.5"
      />
      <rect
        x="33"
        y="10"
        width="46"
        height="72"
        rx="11"
        fill="var(--background)"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      <path
        d="M56 36V56M46 46H66"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="80" cy="76" r="11" fill="#b8a4ff" />
      <path
        d="M80 69.5L81.6 74.4L86.5 76L81.6 77.6L80 82.5L78.4 77.6L73.5 76L78.4 74.4L80 69.5Z"
        fill="#0b0b0e"
      />
    </svg>
  );
}

export function IdeasEmptyIcon() {
  return (
    <svg
      width="104"
      height="84"
      viewBox="0 0 104 84"
      fill="none"
      aria-hidden="true"
    >
      {/* Back tilted warm-gray note */}
      <rect
        x="14"
        y="16"
        width="50"
        height="52"
        rx="9"
        transform="rotate(-7 14 16)"
        fill="#5a4f56"
      />
      {/* Front butter-yellow sticky note with folded bottom-right corner */}
      <path
        d="M36 12H82C86.4183 12 90 15.5817 90 20V56L76 70H36C31.5817 70 28 66.4183 28 62V20C28 15.5817 31.5817 12 36 12Z"
        fill="#fce588"
      />
      {/* Folded corner flap */}
      <path
        d="M76 70V60C76 57.7909 77.7909 56 80 56H90L76 70Z"
        fill="#d7b64a"
      />
      {/* Note text lines */}
      <line x1="40" y1="28" x2="72" y2="28" stroke="#8f7a32" strokeWidth="3" strokeLinecap="round" />
      <line x1="40" y1="39" x2="66" y2="39" stroke="#8f7a32" strokeWidth="3" strokeLinecap="round" />
      <line x1="40" y1="50" x2="58" y2="50" stroke="#8f7a32" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function HooksEmptyIcon() {
  return (
    <svg
      width="96"
      height="88"
      viewBox="0 0 96 88"
      fill="none"
      aria-hidden="true"
      className="text-foreground"
    >
      <rect
        x="16"
        y="10"
        width="44"
        height="68"
        rx="10"
        fill="var(--background)"
        stroke="currentColor"
        strokeOpacity="0.24"
        strokeWidth="1.6"
      />
      <rect
        x="38"
        y="10"
        width="44"
        height="68"
        rx="10"
        fill="var(--background)"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      <path
        d="M62.5 29L51.5 45.5H59.5L57.5 59L68.5 42.5H60.5L62.5 29Z"
        fill="#ff6b2c"
      />
    </svg>
  );
}

export function SavedSoundsEmptyIcon() {
  return (
    <svg
      width="72"
      height="72"
      viewBox="0 0 72 72"
      fill="none"
      aria-hidden="true"
      className="text-foreground"
    >
      <circle cx="36" cy="36" r="32" stroke="currentColor" strokeWidth="2" />
      <path
        d="M27 23.5C27 22.1193 28.1193 21 29.5 21H42.5C43.8807 21 45 22.1193 45 23.5V50.5L36 44L27 50.5V23.5Z"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SearchEmptyIcon() {
  return (
    <svg
      width="68"
      height="68"
      viewBox="0 0 68 68"
      fill="none"
      aria-hidden="true"
      className="text-foreground"
    >
      <circle cx="30" cy="30" r="21" stroke="currentColor" strokeWidth="2.2" />
      <path d="M23 30H37" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M45.5 45.5L58 58" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function BrandsEmptyIcon() {
  return (
    <svg
      width="96"
      height="68"
      viewBox="0 0 96 68"
      fill="none"
      aria-hidden="true"
      className="text-foreground"
    >
      <rect
        x="2"
        y="2"
        width="92"
        height="64"
        rx="13"
        fill="var(--card)"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="1.8"
      />
      <rect x="14" y="14" width="24" height="24" rx="6" fill="currentColor" fillOpacity="0.9" />
      <line x1="48" y1="20" x2="80" y2="20" stroke="currentColor" strokeOpacity="0.45" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="48" y1="31" x2="68" y2="31" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="19" cy="51" r="4.5" fill="#ff6b2c" />
      <circle cx="33" cy="51" r="4.5" fill="#9d8cff" />
      <circle cx="47" cy="51" r="4.5" fill="#fce588" />
    </svg>
  );
}

/**
 * Schematic 9:16 layout preview glyphs matching Claude Design (page 59):
 * - Soft pink (#f5b8c8): creator / talking head silhouette
 * - Mint (#a8e6cf): secondary clip / B-roll / showcase
 * - Butter yellow (#fce588): text behind subject
 */
export function LayoutPreviewIcon({ layout }: { layout: SceneLayoutId }) {
  return (
    <svg
      width="34"
      height="50"
      viewBox="0 0 34 50"
      fill="none"
      aria-hidden="true"
      className="text-foreground shrink-0"
    >
      {/* Base 9:16 frame */}
      <rect
        x="1.5"
        y="1.5"
        width="31"
        height="47"
        rx="6"
        fill="#16161b"
        stroke="currentColor"
        strokeOpacity="0.32"
        strokeWidth="1.4"
      />

      {layout === 'fullscreen' ? (
        <>
          <circle cx="17" cy="20" r="5" fill="#f5b8c8" />
          <path
            d="M8 45.5C8 36.8 11.8 32 17 32C22.2 32 26 36.8 26 45.5H8Z"
            fill="#f5b8c8"
          />
        </>
      ) : null}

      {layout === 'presenter_cutout' ? (
        <>
          <rect x="3.5" y="3.5" width="27" height="43" rx="4" fill="#a8e6cf" fillOpacity="0.28" />
          <rect x="6.5" y="7" width="21" height="4.5" rx="1.5" fill="#a8e6cf" fillOpacity="0.85" />
          <rect x="6.5" y="13.5" width="9.5" height="7" rx="1.5" fill="#a8e6cf" fillOpacity="0.7" />
          <rect x="18" y="13.5" width="9.5" height="7" rx="1.5" fill="#a8e6cf" fillOpacity="0.7" />
          <circle cx="13" cy="30" r="4" fill="#f5b8c8" />
          <path d="M6.5 46.5C6.5 40.5 9.2 37.5 13 37.5C16.8 37.5 19.5 40.5 19.5 46.5H6.5Z" fill="#f5b8c8" />
        </>
      ) : null}

      {layout === 'split_screen' ? (
        <>
          {/* Top 50%: mint B-roll */}
          <path d="M3.5 7.5C3.5 5.29 5.29 3.5 7.5 3.5H26.5C28.71 3.5 30.5 5.29 30.5 7.5V24.5H3.5V7.5Z" fill="#a8e6cf" />
          {/* Divider */}
          <line x1="2" y1="25" x2="32" y2="25" stroke="#16161b" strokeWidth="1.8" />
          {/* Bottom 50%: creator */}
          <circle cx="17" cy="33.5" r="3.4" fill="#f5b8c8" />
          <path d="M10.5 46.5C10.5 41.5 13.3 39 17 39C20.7 39 23.5 41.5 23.5 46.5H10.5Z" fill="#f5b8c8" />
        </>
      ) : null}

      {layout === 'reaction_top' ? (
        <>
          {/* Top 42%: creator */}
          <circle cx="17" cy="10" r="3.1" fill="#f5b8c8" />
          <path d="M11.5 20.5C11.5 16.8 13.8 14.8 17 14.8C20.2 14.8 22.5 16.8 22.5 20.5H11.5Z" fill="#f5b8c8" />
          {/* Bottom 58%: mint B-roll */}
          <path d="M3.5 21.5H30.5V42.5C30.5 44.71 28.71 46.5 26.5 46.5H7.5C5.29 46.5 3.5 44.71 3.5 42.5V21.5Z" fill="#a8e6cf" />
        </>
      ) : null}

      {layout === 'pip_bubble' ? (
        <>
          {/* Full mint backdrop */}
          <rect x="3.5" y="3.5" width="27" height="43" rx="4" fill="#a8e6cf" />
          {/* Circular pink bubble in bottom-right */}
          <circle cx="22.5" cy="37" r="6.5" fill="#f5b8c8" stroke="#16161b" strokeWidth="1.6" />
        </>
      ) : null}

      {layout === 'text_behind' ? (
        <>
          {/* Butter-yellow bold typography behind */}
          <rect x="5" y="12" width="24" height="5" rx="2" fill="#fce588" />
          <rect x="7" y="19.5" width="20" height="5" rx="2" fill="#fce588" fillOpacity="0.82" />
          {/* Creator silhouette in front */}
          <circle cx="17" cy="23.5" r="4.5" fill="#f5b8c8" stroke="#16161b" strokeWidth="1.5" />
          <path
            d="M9 46C9 38 12.4 33.5 17 33.5C21.6 33.5 25 38 25 46H9Z"
            fill="#f5b8c8"
            stroke="#16161b"
            strokeWidth="1.5"
          />
        </>
      ) : null}

      {layout === 'collage_2x2' ? (
        <>
          <path d="M3.5 7.5C3.5 5.29 5.29 3.5 7.5 3.5H16.2V24.2H3.5V7.5Z" fill="#f5b8c8" />
          <path d="M17.8 3.5H26.5C28.71 3.5 30.5 5.29 30.5 7.5V24.2H17.8V3.5Z" fill="#a8e6cf" />
          <path d="M3.5 25.8H16.2V46.5H7.5C5.29 46.5 3.5 44.71 3.5 42.5V25.8Z" fill="#7dd3a8" />
          <path d="M17.8 25.8H30.5V42.5C30.5 44.71 28.71 46.5 26.5 46.5H17.8V25.8Z" fill="#a8e6cf" />
        </>
      ) : null}

      {layout === 'collage_3_stack' ? (
        <>
          <path d="M3.5 7.5C3.5 5.29 5.29 3.5 7.5 3.5H26.5C28.71 3.5 30.5 5.29 30.5 7.5V16.8H3.5V7.5Z" fill="#a8e6cf" />
          <rect x="3.5" y="18.3" width="27" height="13.4" fill="#f5b8c8" />
          <path d="M3.5 33.2H30.5V42.5C30.5 44.71 28.71 46.5 26.5 46.5H7.5C5.29 46.5 3.5 44.71 3.5 42.5V33.2Z" fill="#7dd3a8" />
        </>
      ) : null}

      {layout === 'montage_sequence' ? (
        <>
          <rect x="5" y="9" width="18" height="31" rx="3.5" transform="rotate(-7 5 9)" fill="#a8e6cf" fillOpacity="0.35" />
          <rect x="9" y="10" width="18" height="31" rx="3.5" fill="#a8e6cf" />
          <path d="M15.5 21.5L19 25L15.5 28.5M19.5 21.5L23 25L19.5 28.5" stroke="#16161b" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : null}
    </svg>
  );
}
