import { Play } from '@phosphor-icons/react';
import { useEffect, useRef } from 'react';
import type { PlaybackClock } from '@/hooks/use-playback-clock';
import type { ParsedTimeline } from './document-parser';
import {
  type DraftHookPreview,
  PREVIEW_HEIGHT,
  PREVIEW_WIDTH,
  WebCodecsPreviewEngine,
} from './webcodecs-engine';

export type { DraftHookPreview };

export interface PreviewPlayerProps {
  timeline: ParsedTimeline;
  clock: PlaybackClock;
  hasClips: boolean;
  draftHook?: DraftHookPreview | null;
  engineRef?: React.MutableRefObject<WebCodecsPreviewEngine | null>;
  onTogglePlay: () => void;
}

export function PreviewPlayer({
  timeline,
  clock,
  hasClips,
  draftHook,
  engineRef: externalEngineRef,
  onTogglePlay,
}: PreviewPlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const internalEngineRef = useRef<WebCodecsPreviewEngine | null>(null);
  const initialTimelineRef = useRef(timeline);

  // Create WebCodecs + Canvas engine once on mount and subscribe directly to imperative clock
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new WebCodecsPreviewEngine(canvas, initialTimelineRef.current);
    internalEngineRef.current = engine;
    if (externalEngineRef) {
      externalEngineRef.current = engine;
    }

    const unsubscribe = clock.subscribe((sec) => {
      engine.renderAt(sec);
    });

    return () => {
      unsubscribe();
      engine.dispose();
      internalEngineRef.current = null;
      if (externalEngineRef) {
        externalEngineRef.current = null;
      }
    };
  }, [clock, externalEngineRef]);

  // Keep engine synced with document updates without remounting
  useEffect(() => {
    internalEngineRef.current?.setTimeline(timeline);
  }, [timeline]);

  // Sync play/pause & mute booleans
  useEffect(() => {
    internalEngineRef.current?.setPlaying(clock.playing);
  }, [clock.playing]);

  useEffect(() => {
    internalEngineRef.current?.setMuted(clock.muted);
  }, [clock.muted]);

  // Sync live draft hook overlay while editing in the Hook drawer
  useEffect(() => {
    internalEngineRef.current?.setDraftHook(draftHook ?? null);
  }, [draftHook]);

  const handleToggle = () => {
    internalEngineRef.current?.unlockAudio();
    onTogglePlay();
  };

  return (
    <div className="flex min-h-0 w-full flex-1 items-center justify-center px-6 py-2">
      <div
        role="button"
        tabIndex={0}
        aria-label={clock.playing ? 'Pausar preview' : 'Reproducir preview'}
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            handleToggle();
          }
        }}
        className="relative flex aspect-[9/16] h-full max-h-[46dvh] items-center justify-center overflow-hidden rounded-[22px] border border-border bg-card shadow-sm select-none cursor-pointer"
      >
        <canvas
          ref={canvasRef}
          width={PREVIEW_WIDTH}
          height={PREVIEW_HEIGHT}
          className={hasClips ? 'h-full w-full object-cover' : 'hidden'}
        />

        {!hasClips ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-5 text-center">
            <span className="text-xs font-semibold text-muted-foreground">9:16</span>
            <span className="text-[11px] leading-snug text-muted-foreground/75">
              Graba tomas y genera el borrador para previsualizar aquí
            </span>
          </div>
        ) : null}

        {!clock.playing && hasClips ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md">
              <Play className="ml-0.5 size-5" weight="fill" />
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
