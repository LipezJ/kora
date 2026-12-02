import { SpeakerHigh, SpeakerSlash, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export interface ClipPreviewAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  destructive?: boolean;
  onSelect: () => void;
}

export interface ClipPreviewOverlayProps {
  open: boolean;
  mode: 'peek' | 'viewer';
  src: string | null;
  poster?: string | null;
  mediaKind?: 'video' | 'image';
  badge: string;
  durationSec?: number;
  actions: ClipPreviewAction[];
  onClose: () => void;
}

function formatSec(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function ClipPreviewOverlay({
  open,
  mode,
  src,
  poster,
  mediaKind = 'video',
  badge,
  durationSec,
  actions,
  onClose,
}: ClipPreviewOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec ?? 0);

  useEffect(() => {
    setCurrentTime(0);
    setPaused(false);
    setTotalDuration(durationSec ?? 0);
  }, [src, durationSec, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || mediaKind !== 'video' || !videoRef.current) return;
    const vid = videoRef.current;
    vid.muted = muted;
    void vid.play().catch(() => {
      // Autoplay with sound may be blocked on first gesture; retry muted
      vid.muted = true;
      setMuted(true);
      void vid.play().catch(() => undefined);
    });
  }, [open, src, mediaKind]);

  if (!open) return null;

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !muted;
    setMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
  };

  const togglePlay = () => {
    if (mediaKind !== 'video' || !videoRef.current) return;
    if (videoRef.current.paused) {
      void videoRef.current.play().catch(() => undefined);
      setPaused(false);
    } else {
      videoRef.current.pause();
      setPaused(true);
    }
  };

  const handleScrub = (val: number) => {
    setCurrentTime(val);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
    }
  };

  const effectiveDuration =
    totalDuration > 0 ? totalDuration : durationSec && durationSec > 0 ? durationSec : 0;
  const progressPct =
    effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={badge}
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/72 px-6 backdrop-blur-xl transition-opacity duration-200 ease-[var(--ease-out)] [@starting-style]:opacity-0"
    >
      {/* Top-right Close Button (Viewer mode — Page 40 exact) */}
      {mode === 'viewer' ? (
        <button
          type="button"
          aria-label="Cerrar preview"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className="fixed right-4 top-[max(1rem,env(safe-area-inset-top,0px))] z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/14 text-white backdrop-blur-md transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
        >
          <X className="size-5" />
        </button>
      ) : null}

      {/* Focused 9:16 Preview + Scrubber + Floating Action Menu */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-[268px] flex-col items-center gap-3.5 transition-[transform,opacity] duration-200 ease-[var(--ease-out)] [@starting-style]:scale-95 [@starting-style]:opacity-0"
      >
        {/* 9:16 Video / Image Surface */}
        <div
          onClick={togglePlay}
          className="relative aspect-[9/16] w-full max-h-[54dvh] overflow-hidden rounded-[24px] border border-white/12 bg-[#1a1a21] shadow-2xl cursor-pointer"
        >
          {mediaKind === 'image' && (src || poster) ? (
            <img
              src={src ?? poster ?? ''}
              alt={badge}
              className="h-full w-full object-cover"
            />
          ) : src ? (
            <video
              ref={videoRef}
              src={src}
              poster={poster ?? undefined}
              loop
              playsInline
              muted={muted}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setTotalDuration(d);
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              className="h-full w-full object-cover"
            />
          ) : poster ? (
            <img src={poster} alt={badge} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-xs text-white/50">
              Sin vista previa
            </div>
          )}

          {/* Top-left Metadata Pill (Page 08 & 40 exact) */}
          <div className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/55 px-3 py-1 text-[12px] font-semibold text-white backdrop-blur-md">
            {badge}
          </div>

          {/* Top-right Sound Toggle in Peek Mode (Page 08 exact) */}
          {mode === 'peek' && mediaKind === 'video' ? (
            <button
              type="button"
              aria-label={muted ? 'Activar sonido' : 'Silenciar'}
              onClick={toggleMute}
              className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.9] cursor-pointer"
            >
              {muted ? <SpeakerSlash className="size-4" /> : <SpeakerHigh className="size-4" />}
            </button>
          ) : null}

          {/* Pause indicator */}
          {paused ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
              <span className="rounded-full bg-black/65 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-md">
                Pausado
              </span>
            </div>
          ) : null}

          {/* Thin Bottom Progress Bar in Peek Mode (Page 08 exact) */}
          {mode === 'peek' && mediaKind === 'video' ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
              <div
                className="h-full bg-white transition-[width] duration-100"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          ) : null}
        </div>

        {/* Interactive Scrubber + Time + Sound Row in Viewer Mode (Page 40 exact) */}
        {mode === 'viewer' && mediaKind === 'video' ? (
          <div className="flex w-full flex-col gap-1.5 px-0.5">
            <input
              type="range"
              aria-label="Posición del video"
              min={0}
              max={effectiveDuration || 1}
              step={0.05}
              value={Math.min(currentTime, effectiveDuration || 1)}
              onChange={(e) => handleScrub(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/25 accent-white"
            />
            <div className="flex items-center justify-between text-[12px] tabular-nums">
              <span className="font-medium text-white">
                {formatSec(currentTime)}{' '}
                <span className="text-white/55">/ {formatSec(effectiveDuration)}</span>
              </span>
              <button
                type="button"
                aria-label={muted ? 'Activar sonido' : 'Silenciar'}
                onClick={toggleMute}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-white/90 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.9] cursor-pointer"
              >
                {muted ? <SpeakerSlash className="size-4" /> : <SpeakerHigh className="size-4" />}
              </button>
            </div>
          </div>
        ) : null}

        {/* Floating Action Menu below preview (Page 08 & 40 exact) */}
        {actions.length > 0 ? (
          <div
            role="menu"
            className="flex w-full flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-popover/96 shadow-2xl backdrop-blur-xl"
          >
            {actions.map((action) => (
              <button
                key={action.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  action.onSelect();
                  onClose();
                }}
                className={cn(
                  'flex h-12 items-center justify-between px-4 text-[15px] font-medium transition-colors cursor-pointer',
                  action.destructive
                    ? 'text-destructive hover:bg-destructive/10 active:bg-destructive/15'
                    : 'text-foreground hover:bg-secondary/60 active:bg-secondary',
                )}
              >
                <span>{action.label}</span>
                <span className={cn(action.destructive ? 'text-destructive' : 'text-foreground/85')}>
                  {action.icon}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
