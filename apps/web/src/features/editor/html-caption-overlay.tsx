import type { CSSProperties } from 'react';
import type { ParsedCaptionClip, ParsedTimeline } from './document-parser';

export interface HtmlCaptionOverlayProps {
  caption: ParsedCaptionClip | null;
  currentSec: number;
  styleId: string;
  transform: ParsedTimeline['captionTransform'];
}

function resolveFontStack(customFont?: string, fallback = "'Bricolage Grotesque', 'Plus Jakarta Sans', system-ui, sans-serif"): string {
  switch (customFont) {
    case 'serif':
      return "'Instrument Serif', Georgia, serif";
    case 'mono':
      return "ui-monospace, 'SF Mono', Menlo, monospace";
    case 'rounded':
      return "'Bricolage Grotesque', 'SF Pro Rounded', system-ui, sans-serif";
    case 'script':
      return "'Instrument Serif', Georgia, serif";
    case 'sans':
      return "'Plus Jakarta Sans', system-ui, sans-serif";
    default:
      return fallback;
  }
}

export function HtmlCaptionOverlay({
  caption,
  currentSec,
  styleId,
  transform,
}: HtmlCaptionOverlayProps) {
  if (!caption || !caption.text.trim()) return null;

  const isUpper =
    styleId === 'hormozi' ||
    styleId === 'pop_yellow' ||
    styleId === 'karaoke' ||
    styleId === 'highlighter_tape';

  const rawText = isUpper ? caption.text.toUpperCase() : caption.text;
  const words = rawText.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;

  const durationSec = Math.max(0.15, caption.endSec - caption.startSec);
  const elapsedSec = Math.max(0, currentSec - caption.startSec);

  const activeWordIndex =
    caption.activeWordIndex !== undefined &&
    caption.activeWordIndex >= 0 &&
    caption.activeWordIndex < words.length
      ? caption.activeWordIndex
      : Math.min(words.length - 1, Math.floor((elapsedSec / durationSec) * words.length));

  const accentColor = transform.color?.trim() || (styleId === 'karaoke' ? '#7B4BFF' : '#FFE45C');

  const containerStyle: CSSProperties = {
    left: `${50 + (transform.x || 0)}%`,
    top: `${84 + (transform.y || 0)}%`,
    transform: `translate(-50%, -50%) rotate(${transform.rotation || 0}deg) scale(${transform.scale || 1})`,
    maxWidth: '88%',
  };

  // Entrance spring animation keyed by caption.id so every new caption pops cleanly
  const isBlurIn = styleId === 'pop_yellow';

  return (
    <>
      <style>{`
        @keyframes koraCapPop {
          0% { opacity: 0; transform: translateY(8px) scale(0.8); }
          65% { opacity: 1; transform: translateY(-1px) scale(1.05); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes koraCapBlur {
          0% { opacity: 0; filter: blur(6px); transform: translateY(6px) scale(0.88); }
          100% { opacity: 1; filter: blur(0px); transform: translateY(0) scale(1); }
        }
      `}</style>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute z-[15] flex justify-center text-center select-none"
        style={containerStyle}
      >
        <div
          key={caption.id}
          style={{
            animation: isBlurIn
              ? 'koraCapBlur 170ms cubic-bezier(0.22, 1, 0.36, 1) forwards'
              : 'koraCapPop 145ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards',
          }}
          className={
            styleId === 'classic'
              ? 'inline-flex flex-wrap items-center justify-center gap-x-[0.3em] gap-y-0.5 rounded-xl bg-black/78 px-3.5 py-1.5 backdrop-blur-sm shadow-lg'
              : styleId === 'minimal'
                ? 'inline-flex flex-wrap items-center justify-center gap-x-[0.28em] gap-y-0.5 rounded-full bg-black/48 px-3 py-1 backdrop-blur-sm'
                : styleId === 'pop_yellow'
                  ? 'inline-flex flex-wrap items-center justify-center gap-x-[0.3em] gap-y-0.5 rounded-xl bg-[#FCE588] px-3.5 py-1.5 shadow-[0_4px_0_#0b0b0e] border-2 border-[#0b0b0e]'
                  : 'inline-flex flex-wrap items-center justify-center gap-x-[0.32em] gap-y-1 px-2 py-1'
          }
        >
          {words.map((word, idx) => {
            const isActive = idx === activeWordIndex;

            if (styleId === 'editorial_mix') {
              return (
                <span
                  key={`${idx}-${word}`}
                  style={{
                    fontFamily: isActive
                      ? "'Instrument Serif', Georgia, serif"
                      : resolveFontStack(transform.fontFamily, "'Plus Jakarta Sans', system-ui, sans-serif"),
                    fontStyle: isActive ? 'italic' : 'normal',
                    fontWeight: isActive ? 400 : 700,
                    fontSize: isActive ? 'clamp(19px, 4.4cqw, 25px)' : 'clamp(15px, 3.6cqw, 20px)',
                    color: isActive ? accentColor : '#FFFDF8',
                    textShadow: '0 2px 10px rgba(0,0,0,0.85), 0 1px 2px rgba(0,0,0,0.95)',
                    transform: isActive ? 'scale(1.08) translateY(-1px)' : 'scale(1)',
                    transition: 'transform 90ms ease-out, color 90ms ease-out',
                    lineHeight: 1.12,
                  }}
                >
                  {word}
                </span>
              );
            }

            if (styleId === 'highlighter_tape') {
              return (
                <span
                  key={`${idx}-${word}`}
                  style={{
                    fontFamily: resolveFontStack(transform.fontFamily, "'Bricolage Grotesque', system-ui, sans-serif"),
                    fontWeight: 800,
                    fontSize: 'clamp(15px, 3.8cqw, 21px)',
                    letterSpacing: '-0.02em',
                    color: isActive ? '#0B0B0E' : '#FFFFFF',
                    backgroundColor: isActive ? accentColor : 'transparent',
                    padding: isActive ? '1px 7px' : '1px 2px',
                    borderRadius: isActive ? '5px' : '0px',
                    transform: isActive ? 'rotate(-1.8deg) scale(1.08)' : 'none',
                    boxShadow: isActive ? '2px 2px 0 #0B0B0E' : 'none',
                    textShadow: isActive ? 'none' : '0 2px 6px rgba(0,0,0,0.92), 1px 1px 0 #0B0B0E',
                    transition: 'all 85ms cubic-bezier(0.34, 1.56, 0.64, 1)',
                    lineHeight: 1.15,
                  }}
                >
                  {word}
                </span>
              );
            }

            if (styleId === 'karaoke') {
              return (
                <span
                  key={`${idx}-${word}`}
                  style={{
                    fontFamily: resolveFontStack(transform.fontFamily, "'Bricolage Grotesque', system-ui, sans-serif"),
                    fontWeight: 900,
                    fontSize: 'clamp(15px, 3.8cqw, 21px)',
                    color: '#FFFFFF',
                    backgroundColor: isActive ? accentColor : 'rgba(11,11,14,0.62)',
                    padding: '2px 7px',
                    borderRadius: '7px',
                    transform: isActive ? 'scale(1.1)' : 'scale(1)',
                    boxShadow: isActive ? '0 3px 12px rgba(0,0,0,0.45)' : 'none',
                    transition: 'all 85ms cubic-bezier(0.34, 1.56, 0.64, 1)',
                    lineHeight: 1.15,
                  }}
                >
                  {word}
                </span>
              );
            }

            if (styleId === 'pop_yellow') {
              return (
                <span
                  key={`${idx}-${word}`}
                  style={{
                    fontFamily: resolveFontStack(transform.fontFamily, "'Bricolage Grotesque', system-ui, sans-serif"),
                    fontWeight: 900,
                    fontSize: 'clamp(15px, 3.8cqw, 20px)',
                    letterSpacing: '-0.02em',
                    color: '#0B0B0E',
                    opacity: isActive ? 1 : 0.72,
                    transform: isActive ? 'scale(1.1)' : 'scale(1)',
                    transition: 'transform 85ms ease-out, opacity 85ms ease-out',
                    lineHeight: 1.12,
                  }}
                >
                  {word}
                </span>
              );
            }

            if (styleId === 'minimal') {
              return (
                <span
                  key={`${idx}-${word}`}
                  style={{
                    fontFamily: resolveFontStack(transform.fontFamily, "'Plus Jakarta Sans', system-ui, sans-serif"),
                    fontWeight: isActive ? 700 : 500,
                    fontSize: 'clamp(13px, 3.2cqw, 17px)',
                    color: '#FFFFFF',
                    opacity: isActive ? 1 : 0.68,
                    transition: 'opacity 85ms ease-out',
                    lineHeight: 1.2,
                  }}
                >
                  {word}
                </span>
              );
            }

            if (styleId === 'classic') {
              return (
                <span
                  key={`${idx}-${word}`}
                  style={{
                    fontFamily: resolveFontStack(transform.fontFamily, "'Plus Jakarta Sans', system-ui, sans-serif"),
                    fontWeight: isActive ? 800 : 600,
                    fontSize: 'clamp(14px, 3.4cqw, 18px)',
                    color: isActive ? accentColor : '#FFFFFF',
                    transition: 'color 85ms ease-out',
                    lineHeight: 1.2,
                  }}
                >
                  {word}
                </span>
              );
            }

            // Default: 'hormozi' (Viral Pop)
            return (
              <span
                key={`${idx}-${word}`}
                style={{
                  fontFamily: resolveFontStack(transform.fontFamily, "'Anton', 'Bricolage Grotesque', system-ui, sans-serif"),
                  fontWeight: 900,
                  fontSize: 'clamp(17px, 4.2cqw, 24px)',
                  letterSpacing: '0.015em',
                  color: isActive ? accentColor : '#FFFDF5',
                  WebkitTextStroke: '1.5px #0B0B0E',
                  paintOrder: 'stroke fill',
                  textShadow: '2.5px 2.5px 0 #0B0B0E, -1px -1px 0 #0B0B0E, 1px -1px 0 #0B0B0E, -1px 1px 0 #0B0B0E',
                  transform: isActive ? 'scale(1.13) translateY(-1px)' : 'scale(1)',
                  transition: 'transform 85ms cubic-bezier(0.34, 1.56, 0.64, 1), color 85ms ease-out',
                  lineHeight: 1.1,
                }}
              >
                {word}
              </span>
            );
          })}
        </div>
      </div>
    </>
  );
}
