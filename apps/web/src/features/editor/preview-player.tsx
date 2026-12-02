import { Play } from '@phosphor-icons/react';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import type { ActivePlaybackFrame } from './document-parser';

export interface DraftHookPreview {
  text: string;
  styleId: string;
  layer: 'front' | 'behind';
}

export interface PreviewPlayerProps {
  frame: ActivePlaybackFrame;
  playing: boolean;
  muted: boolean;
  hasClips: boolean;
  draftHook?: DraftHookPreview | null;
  onTogglePlay: () => void;
}

function hookStyleClass(styleId: string): string {
  switch (styleId) {
    case 'editorial':
      return 'font-serif italic text-2xl text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]';
    case 'pop':
      return 'rounded-2xl bg-[#ff7833] px-4 py-2 text-lg font-black leading-tight text-[#0b0b0e] -rotate-2 shadow-lg border-2 border-[#fce588]';
    case 'outline':
      return 'text-2xl font-black tracking-wide text-transparent [-webkit-text-stroke:1.5px_#ffffff] drop-shadow-[0_2px_8px_rgba(0,0,0,0.5)]';
    case 'caps':
      return 'text-xl font-extrabold uppercase tracking-widest text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]';
    case 'bold':
    default:
      return 'text-2xl font-black leading-tight tracking-tight text-[#fce588] drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]';
  }
}

function useSyncedMedia(
  ref: React.RefObject<HTMLMediaElement | null>,
  src: string | null,
  sourceTimeSec: number,
  playing: boolean,
  muted: boolean,
  volume = 1,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !src) return;
    el.muted = muted;
    el.volume = Math.min(1, Math.max(0, volume));

    if (Number.isFinite(sourceTimeSec)) {
      const drift = Math.abs(el.currentTime - sourceTimeSec);
      if (!playing || drift > 0.28) {
        try {
          el.currentTime = Math.max(0, sourceTimeSec);
        } catch {
          // media metadata may still be loading
        }
      }
    }

    if (playing) {
      if (el.paused) {
        void el.play().catch(() => {
          el.muted = true;
          void el.play().catch(() => undefined);
        });
      }
    } else if (!el.paused) {
      el.pause();
    }
  }, [ref, src, sourceTimeSec, playing, muted, volume]);
}

export function PreviewPlayer({
  frame,
  playing,
  muted,
  hasClips,
  draftHook,
  onTogglePlay,
}: PreviewPlayerProps) {
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const overlayVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const mainUrl = frame.narrative?.asset.url ?? null;
  const mainIsVideo = frame.narrative?.asset.kind === 'video';
  const mainSourceTime = frame.narrative?.sourceTimeSec ?? 0;
  const mainMuted = muted || Boolean(frame.narrative?.clip.muted);
  const mainVolume = frame.narrative?.clip.volume ?? 1;

  const overlayUrl = frame.mediaOverlay?.asset.url ?? null;
  const overlayIsVideo = frame.mediaOverlay?.asset.kind === 'video';
  const overlaySourceTime = frame.mediaOverlay?.sourceTimeSec ?? 0;

  const activeAudio = frame.audio[0] ?? null;

  useSyncedMedia(
    mainVideoRef,
    mainIsVideo ? mainUrl : null,
    mainSourceTime,
    playing,
    mainMuted,
    mainVolume,
  );
  useSyncedMedia(
    overlayVideoRef,
    overlayIsVideo ? overlayUrl : null,
    overlaySourceTime,
    playing,
    true,
    0,
  );
  useSyncedMedia(
    audioRef,
    activeAudio?.asset.url ?? null,
    activeAudio?.sourceTimeSec ?? 0,
    playing,
    muted || Boolean(activeAudio?.clip.muted),
    activeAudio?.clip.volume ?? 0.8,
  );

  // Framing / punch-in zoom transform
  const zoom = frame.narrative?.clip.zoom ?? 1;
  const offsetX = frame.narrative?.clip.offsetX ?? 0;
  const offsetY = frame.narrative?.clip.offsetY ?? 0;

  // Transition visual modulation
  const tr = frame.transition;
  const trDip = tr ? 1 - Math.sin(tr.progress * Math.PI) : 1;
  const transitionOpacity = tr?.effect === 'dissolve' ? Math.max(0.25, trDip) : 1;
  const transitionZoom =
    tr?.effect === 'zoom' ? 1 + Math.sin(tr.progress * Math.PI) * 0.14 : 1;
  const transitionShiftX =
    tr?.effect === 'whip_pan' ? Math.sin(tr.progress * Math.PI) * -18 : 0;

  const pip = frame.mediaOverlay?.clip.pipLayout;
  const activeGraphics =
    draftHook && draftHook.text.trim()
      ? [
          {
            id: '__draft_hook__',
            text: draftHook.text,
            styleId: draftHook.styleId,
            personLayer: draftHook.layer,
          },
        ]
      : frame.graphics;

  return (
    <div className="flex min-h-0 w-full flex-1 items-center justify-center px-6 py-2">
      <div
        role="button"
        tabIndex={0}
        aria-label={playing ? 'Pausar preview' : 'Reproducir preview'}
        onClick={onTogglePlay}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            onTogglePlay();
          }
        }}
        className="relative flex aspect-[9/16] h-full max-h-[46dvh] items-center justify-center overflow-hidden rounded-[22px] border border-border bg-card shadow-sm select-none cursor-pointer"
      >
        {/* Primary Narrative Layer */}
        {frame.narrative && mainUrl ? (
          mainIsVideo ? (
            <video
              ref={mainVideoRef}
              key={mainUrl}
              src={mainUrl}
              playsInline
              preload="auto"
              muted={mainMuted}
              onLoadedData={(e) => {
                try {
                  e.currentTarget.currentTime = mainSourceTime;
                } catch {
                  // ignore
                }
              }}
              className="h-full w-full object-cover transition-opacity duration-75"
              style={{
                opacity: transitionOpacity,
                transform: `scale(${zoom * transitionZoom}) translate(${offsetX + transitionShiftX}%, ${offsetY}%)`,
              }}
            />
          ) : (
            <img
              src={mainUrl}
              alt={frame.narrative.asset.label}
              className="h-full w-full object-cover"
              style={{
                opacity: transitionOpacity,
                transform: `scale(${zoom * transitionZoom}) translate(${offsetX + transitionShiftX}%, ${offsetY}%)`,
              }}
            />
          )
        ) : (
          <div className="flex flex-col items-center justify-center gap-1.5 px-5 text-center">
            <span className="text-xs font-semibold text-muted-foreground">9:16</span>
            {!hasClips ? (
              <span className="text-[11px] leading-snug text-muted-foreground/75">
                Graba tomas y genera el borrador para previsualizar aquí
              </span>
            ) : null}
          </div>
        )}

        {/* Composite Media Overlay Layer (B-roll / Split-screen / PiP bubble) */}
        {frame.mediaOverlay && overlayUrl ? (
          <div
            className="pointer-events-none absolute overflow-hidden border border-white/15 bg-black/40 shadow-lg"
            style={{
              left: `${(pip?.x ?? 0.62) * 100}%`,
              top: `${(pip?.y ?? 0.62) * 100}%`,
              width: `${(pip?.width ?? 0.32) * 100}%`,
              height: `${(pip?.height ?? 0.28) * 100}%`,
              borderRadius: pip?.borderRadius ?? 16,
            }}
          >
            {overlayIsVideo ? (
              <video
                ref={overlayVideoRef}
                key={overlayUrl}
                src={overlayUrl}
                playsInline
                muted
                preload="auto"
                className="h-full w-full object-cover"
              />
            ) : (
              <img
                src={overlayUrl}
                alt={frame.mediaOverlay.asset.label}
                className="h-full w-full object-cover"
              />
            )}
          </div>
        ) : null}

        {/* Flash transition overlay */}
        {tr?.effect === 'flash' ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-white"
            style={{ opacity: Math.sin(tr.progress * Math.PI) * 0.75 }}
          />
        ) : null}

        {/* Hook / Graphic Overlays */}
        {activeGraphics.length > 0 ? (
          <div className="pointer-events-none absolute inset-x-3 top-6 z-10 flex flex-col items-center gap-2 text-center">
            {activeGraphics.map((g) => (
              <div key={g.id} className={cn('max-w-full break-words', hookStyleClass(g.styleId))}>
                {g.text}
              </div>
            ))}
          </div>
        ) : null}

        {/* Managed Captions Overlay */}
        {frame.caption ? (
          <div className="pointer-events-none absolute inset-x-3 bottom-6 z-10 flex justify-center">
            <span className="rounded-xl bg-black/70 px-3 py-1.5 text-center text-[13px] font-bold leading-snug text-white backdrop-blur-sm">
              {frame.caption.text}
            </span>
          </div>
        ) : null}

        {/* Subtle Play Indicator when paused with video */}
        {!playing && hasClips ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md">
              <Play className="ml-0.5 size-5" weight="fill" />
            </span>
          </div>
        ) : null}

        {/* Hidden Synced Audio Track Element */}
        {activeAudio?.asset.url ? (
          <audio ref={audioRef} src={activeAudio.asset.url} preload="auto" />
        ) : null}
      </div>
    </div>
  );
}
