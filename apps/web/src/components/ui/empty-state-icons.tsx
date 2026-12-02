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
      className="mb-6"
    >
      {/* Left tilted card */}
      <rect
        x="16"
        y="14"
        width="46"
        height="68"
        rx="10"
        transform="rotate(-9 16 14)"
        fill="#121217"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.5"
      />
      {/* Right tilted card */}
      <rect
        x="52"
        y="8"
        width="46"
        height="68"
        rx="10"
        transform="rotate(9 52 8)"
        fill="#121217"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.5"
      />
      {/* Center crisp white-stroked 9:16 card */}
      <rect
        x="33"
        y="10"
        width="46"
        height="72"
        rx="11"
        fill="#0b0b0e"
        stroke="#ffffff"
        strokeWidth="2.2"
      />
      {/* Plus inside center card */}
      <path
        d="M56 36V56M46 46H66"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* Bottom-right lavender AI sparkle badge */}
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
      className="mb-6"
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
      className="mb-6"
    >
      {/* Back left card */}
      <rect
        x="16"
        y="10"
        width="44"
        height="68"
        rx="10"
        fill="#0b0b0e"
        stroke="rgba(255,255,255,0.24)"
        strokeWidth="1.6"
      />
      {/* Front right white-stroked card */}
      <rect
        x="38"
        y="10"
        width="44"
        height="68"
        rx="10"
        fill="#0b0b0e"
        stroke="#ffffff"
        strokeWidth="2.2"
      />
      {/* Solid orange lightning bolt */}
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
      className="mb-5"
    >
      <circle cx="36" cy="36" r="32" stroke="#ffffff" strokeWidth="2" />
      <path
        d="M27 23.5C27 22.1193 28.1193 21 29.5 21H42.5C43.8807 21 45 22.1193 45 23.5V50.5L36 44L27 50.5V23.5Z"
        stroke="#ffffff"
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
      className="mb-5"
    >
      <circle cx="30" cy="30" r="21" stroke="#ffffff" strokeWidth="2.2" />
      <path d="M23 30H37" stroke="rgba(255,255,255,0.55)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M45.5 45.5L58 58" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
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
      className="mb-6"
    >
      <rect
        x="2"
        y="2"
        width="92"
        height="64"
        rx="13"
        fill="#16161b"
        stroke="rgba(255,255,255,0.3)"
        strokeWidth="1.8"
      />
      {/* Brand logo placeholder square */}
      <rect x="14" y="14" width="24" height="24" rx="6" fill="#f5f5f7" />
      {/* Brand text bars */}
      <line x1="48" y1="20" x2="80" y2="20" stroke="rgba(255,255,255,0.5)" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="48" y1="31" x2="68" y2="31" stroke="rgba(255,255,255,0.28)" strokeWidth="3.2" strokeLinecap="round" />
      {/* Brand palette dots */}
      <circle cx="19" cy="51" r="4.5" fill="#ff6b2c" />
      <circle cx="33" cy="51" r="4.5" fill="#9d8cff" />
      <circle cx="47" cy="51" r="4.5" fill="#fce588" />
    </svg>
  );
}
