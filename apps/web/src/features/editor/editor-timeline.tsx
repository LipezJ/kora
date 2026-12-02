import type { ManualEditorCommand } from '@kora/shared';
import {
  Eye,
  EyeSlash,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Microphone as Mic,
  PencilSimple,
  Plus,
  Scissors,
  SpeakerHigh as Volume2,
  SpeakerSlash,
  Trash,
  X,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import type { PlaybackClock } from '@/hooks/use-playback-clock';
import { formatTimecode } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ParsedTimeline } from './document-parser';

export type SelectedClipKind = 'narrative' | 'media' | 'graphic' | 'caption' | 'audio';

export interface SelectedClipRef {
  id: string;
  kind: SelectedClipKind;
  trackId: string;
  label: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  sourceInSec?: number;
  sourceOutSec?: number;
}

export interface EditorTimelineProps {
  timeline: ParsedTimeline;
  clock: PlaybackClock;
  selectedClip: SelectedClipRef | null;
  onSelectClip: (clip: SelectedClipRef | null) => void;
  onEditSelectedClip: (clip: SelectedClipRef) => void;
  onDispatchCommand: (cmd: ManualEditorCommand) => Promise<void>;
  onAddClip: () => void;
}

interface TrimDragState {
  clipId: string;
  edge: 'left' | 'right';
  startX: number;
  origStartSec: number;
  origDurSec: number;
  origSourceInSec: number;
  origSourceOutSec: number;
  deltaSec: number;
}

export function EditorTimeline({
  timeline,
  clock,
  selectedClip,
  onSelectClip,
  onEditSelectedClip,
  onDispatchCommand,
  onAddClip,
}: EditorTimelineProps) {
  const [pxPerSec, setPxPerSec] = useState(48);
  const [trimDrag, setTrimDrag] = useState<TrimDragState | null>(null);

  const scrubRef = useRef<{ startX: number; startSec: number; moved: boolean } | null>(null);
  const trackHooksRef = useRef<HTMLDivElement | null>(null);
  const trackCaptionsRef = useRef<HTMLDivElement | null>(null);
  const trackAudioRef = useRef<HTMLDivElement | null>(null);
  const trackNarrativeRef = useRef<HTMLDivElement | null>(null);
  const trackOverlayRef = useRef<HTMLDivElement | null>(null);

  // Imperatively drive GPU-composited timeline tracks at 60/120Hz (0 React re-renders)
  useEffect(() => {
    return clock.subscribe((sec) => {
      const shift = `translate3d(${(-sec * pxPerSec).toFixed(2)}px, 0, 0)`;
      if (trackHooksRef.current) trackHooksRef.current.style.transform = shift;
      if (trackCaptionsRef.current) trackCaptionsRef.current.style.transform = shift;
      if (trackAudioRef.current) trackAudioRef.current.style.transform = shift;
      if (trackNarrativeRef.current) trackNarrativeRef.current.style.transform = shift;
      if (trackOverlayRef.current) trackOverlayRef.current.style.transform = shift;
    });
  }, [clock, pxPerSec]);

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (timeline.totalDurationSec <= 0) return;
    clock.pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = { startX: e.clientX, startSec: clock.getCurrentSec(), moved: false };
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!scrubRef.current) return;
    const dx = e.clientX - scrubRef.current.startX;
    if (Math.abs(dx) > 4) scrubRef.current.moved = true;
    clock.seek(scrubRef.current.startSec - dx / pxPerSec);
  };

  const handleTimelinePointerUp = () => {
    const wasTap = scrubRef.current && !scrubRef.current.moved;
    scrubRef.current = null;
    if (wasTap && selectedClip) {
      onSelectClip(null);
    }
  };

  const handleTrimStart = (
    e: React.PointerEvent,
    clip: SelectedClipRef,
    edge: 'left' | 'right',
  ) => {
    e.stopPropagation();
    clock.pause();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setTrimDrag({
      clipId: clip.id,
      edge,
      startX: e.clientX,
      origStartSec: clip.startSec,
      origDurSec: clip.durationSec,
      origSourceInSec: clip.sourceInSec ?? 0,
      origSourceOutSec: clip.sourceOutSec ?? clip.durationSec,
      deltaSec: 0,
    });
  };

  const handleTrimMove = (e: React.PointerEvent) => {
    if (!trimDrag) return;
    e.stopPropagation();
    const dx = e.clientX - trimDrag.startX;
    const rawDelta = dx / pxPerSec;

    let clampedDelta = rawDelta;
    if (trimDrag.edge === 'left') {
      const minDelta = -trimDrag.origSourceInSec;
      const maxDelta = trimDrag.origDurSec - 0.3;
      clampedDelta = Math.min(maxDelta, Math.max(minDelta, rawDelta));
    } else {
      const minDelta = -(trimDrag.origDurSec - 0.3);
      clampedDelta = Math.max(minDelta, rawDelta);
    }

    setTrimDrag((prev) => (prev ? { ...prev, deltaSec: clampedDelta } : null));
  };

  const handleTrimEnd = (e: React.PointerEvent) => {
    if (!trimDrag) return;
    e.stopPropagation();
    const finalDrag = trimDrag;
    setTrimDrag(null);

    if (Math.abs(finalDrag.deltaSec) < 0.05) return;

    const nextSourceIn =
      finalDrag.edge === 'left'
        ? Math.max(0, Number((finalDrag.origSourceInSec + finalDrag.deltaSec).toFixed(2)))
        : finalDrag.origSourceInSec;
    const nextSourceOut =
      finalDrag.edge === 'right'
        ? Math.max(
            nextSourceIn + 0.3,
            Number((finalDrag.origSourceOutSec + finalDrag.deltaSec).toFixed(2)),
          )
        : finalDrag.origSourceOutSec;

    void onDispatchCommand({
      type: 'trim_clip',
      clipId: finalDrag.clipId,
      sourceInSec: nextSourceIn,
      sourceOutSec: nextSourceOut,
    });
  };

  const handleSplit = () => {
    if (!selectedClip) return;
    const atSec = clock.getCurrentSec();
    if (atSec <= selectedClip.startSec + 0.15 || atSec >= selectedClip.endSec - 0.15) return;
    void onDispatchCommand({
      type: 'split_clip',
      clipId: selectedClip.id,
      atSec: Number(atSec.toFixed(2)),
    });
    onSelectClip(null);
  };

  const handleDelete = () => {
    if (!selectedClip) return;
    void onDispatchCommand({
      type: 'delete_clip',
      clipId: selectedClip.id,
      ripple: selectedClip.kind === 'narrative',
    });
    onSelectClip(null);
  };

  const toggleTrackHidden = (trackId: string | undefined, currentlyHidden: boolean) => {
    if (!trackId) return;
    void onDispatchCommand({
      type: 'toggle_track_visibility',
      trackId,
      hidden: !currentlyHidden,
    });
  };

  const toggleTrackMuted = (trackId: string | undefined, currentlyMuted: boolean) => {
    if (!trackId) return;
    void onDispatchCommand({
      type: 'toggle_track_mute',
      trackId,
      muted: !currentlyMuted,
    });
  };

  const graphicsHidden = Boolean(timeline.trackMeta.graphics?.hidden);
  const captionsHidden = Boolean(timeline.trackMeta.captions?.hidden);
  const audioMuted = Boolean(timeline.trackMeta.audio?.muted);
  const narrativeMuted = Boolean(timeline.trackMeta.narrative?.muted);

  const canSplit =
    selectedClip &&
    (selectedClip.kind === 'narrative' || selectedClip.kind === 'media') &&
    selectedClip.durationSec >= 0.4;

  return (
    <div className="w-full shrink-0">
      {/* Contextual Selection Action Bar */}
      {selectedClip ? (
        <div className="flex h-10 items-center justify-between gap-2 border-t border-border bg-secondary/70 px-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label="Deseleccionar clip"
              onClick={() => onSelectClip(null)}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-background/80 text-foreground cursor-pointer active:scale-[0.92]"
            >
              <X className="size-3.5" />
            </button>
            <span className="truncate text-xs font-semibold text-foreground">
              {selectedClip.label}
            </span>
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {formatTimecode(selectedClip.durationSec)}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {canSplit ? (
              <button
                type="button"
                onClick={handleSplit}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-[11px] font-semibold text-foreground active:scale-[0.95] cursor-pointer"
              >
                <Scissors className="size-3.5" />
                Dividir
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onEditSelectedClip(selectedClip)}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-[11px] font-semibold text-foreground active:scale-[0.95] cursor-pointer"
            >
              <PencilSimple className="size-3.5" />
              Editar
            </button>
            <button
              type="button"
              aria-label="Eliminar clip"
              onClick={handleDelete}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-destructive/30 bg-destructive/10 text-destructive active:scale-[0.92] cursor-pointer"
            >
              <Trash className="size-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Scrubbable Multi-Track Timeline */}
      <section
        onPointerDown={handleTimelinePointerDown}
        onPointerMove={handleTimelinePointerMove}
        onPointerUp={handleTimelinePointerUp}
        onPointerCancel={handleTimelinePointerUp}
        className="relative w-full shrink-0 touch-none select-none overflow-hidden border-y border-border bg-card py-2"
      >
        {/* Center Playhead aligned to the flex-1 track area (offset by w-14 left icon gutter) */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-14 right-0 z-20"
        >
          <div className="absolute bottom-0 left-1/2 top-0 w-[2px] -translate-x-1/2 bg-foreground" />
        </div>

        {/* Floating Zoom Controls (top-right inside timeline) */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute right-2 top-1.5 z-30 flex items-center gap-1 rounded-full border border-border bg-popover/90 p-0.5 backdrop-blur-md"
        >
          <button
            type="button"
            aria-label="Alejar timeline"
            onClick={() => setPxPerSec((p) => Math.max(28, p - 12))}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground cursor-pointer active:scale-[0.92]"
          >
            <MagnifyingGlassMinus className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="Acercar timeline"
            onClick={() => setPxPerSec((p) => Math.min(96, p + 12))}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground cursor-pointer active:scale-[0.92]"
          >
            <MagnifyingGlassPlus className="size-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          {/* Track 1: Graphics / Hooks */}
          <div className="relative flex h-8 items-center">
            <button
              type="button"
              aria-label={graphicsHidden ? 'Mostrar hooks' : 'Ocultar hooks'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => toggleTrackHidden(timeline.trackIds.graphics, graphicsHidden)}
              className="z-10 flex h-8 w-14 shrink-0 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {graphicsHidden ? <EyeSlash className="size-3.5 opacity-50" /> : <Eye className="size-3.5" />}
            </button>
            <div className={cn('relative h-7 flex-1 overflow-hidden', graphicsHidden && 'opacity-35')}>
              <div
                ref={trackHooksRef}
                className="absolute left-1/2 top-0 h-full will-change-transform"
              >
                {timeline.graphicClips.map((clip) => {
                  const isSelected = selectedClip?.id === clip.id;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() =>
                        onSelectClip({
                          id: clip.id,
                          kind: 'graphic',
                          trackId: clip.trackId,
                          label: clip.text || 'Hook',
                          startSec: clip.startSec,
                          endSec: clip.endSec,
                          durationSec: clip.durationSec,
                        })
                      }
                      className={cn(
                        'absolute top-0 flex h-7 items-center overflow-hidden rounded-lg bg-[var(--track-hook)] px-2 text-[11px] font-bold text-[#0b0b0e] cursor-pointer',
                        isSelected && 'ring-2 ring-foreground',
                      )}
                      style={{
                        left: `${clip.startSec * pxPerSec}px`,
                        width: `${Math.max(28, clip.durationSec * pxPerSec - 2)}px`,
                      }}
                    >
                      <span className="truncate">{clip.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Track 2: Captions */}
          <div className="relative flex h-8 items-center">
            <button
              type="button"
              aria-label={captionsHidden ? 'Mostrar subtítulos' : 'Ocultar subtítulos'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => toggleTrackHidden(timeline.trackIds.captions, captionsHidden)}
              className="z-10 flex h-8 w-14 shrink-0 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {captionsHidden ? <EyeSlash className="size-3.5 opacity-50" /> : <Eye className="size-3.5" />}
            </button>
            <div className={cn('relative h-7 flex-1 overflow-hidden', captionsHidden && 'opacity-35')}>
              <div
                ref={trackCaptionsRef}
                className="absolute left-1/2 top-0 h-full will-change-transform"
              >
                {timeline.captionClips.map((clip) => {
                  const isSelected = selectedClip?.id === clip.id;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() =>
                        onSelectClip({
                          id: clip.id,
                          kind: 'caption',
                          trackId: clip.trackId,
                          label: clip.text,
                          startSec: clip.startSec,
                          endSec: clip.endSec,
                          durationSec: clip.durationSec,
                        })
                      }
                      className={cn(
                        'absolute top-0 flex h-7 items-center overflow-hidden rounded-lg bg-[var(--track-caption)] px-2 text-[11px] font-semibold text-white cursor-pointer',
                        isSelected && 'ring-2 ring-foreground',
                      )}
                      style={{
                        left: `${clip.startSec * pxPerSec}px`,
                        width: `${Math.max(24, clip.durationSec * pxPerSec - 2)}px`,
                      }}
                    >
                      <span className="truncate">{clip.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Track 3 (Optional): B-roll / Media Overlays (only shown when present) */}
          {timeline.mediaOverlayClips.length > 0 ? (
            <div className="relative flex h-8 items-center">
              <div className="z-10 flex h-8 w-14 shrink-0 items-center justify-center bg-card text-muted-foreground">
                <span className="text-[10px] font-semibold uppercase">PiP</span>
              </div>
              <div className="relative h-7 flex-1 overflow-hidden">
                <div
                  ref={trackOverlayRef}
                  className="absolute left-1/2 top-0 h-full will-change-transform"
                >
                  {timeline.mediaOverlayClips.map((clip, idx) => {
                    const asset = timeline.assets[clip.assetId];
                    const isSelected = selectedClip?.id === clip.id;
                    const label = asset?.label ?? `Overlay ${idx + 1}`;
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() =>
                          onSelectClip({
                            id: clip.id,
                            kind: 'media',
                            trackId: clip.trackId,
                            label,
                            startSec: clip.startSec,
                            endSec: clip.endSec,
                            durationSec: clip.durationSec,
                            sourceInSec: clip.sourceInSec,
                            sourceOutSec: clip.sourceOutSec,
                          })
                        }
                        className={cn(
                          'absolute top-0 flex h-7 items-center overflow-hidden rounded-lg border border-border bg-ai-surface px-2 text-[11px] font-semibold text-ai cursor-pointer',
                          isSelected && 'ring-2 ring-foreground',
                        )}
                        style={{
                          left: `${clip.startSec * pxPerSec}px`,
                          width: `${Math.max(28, clip.durationSec * pxPerSec - 2)}px`,
                        }}
                      >
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {/* Track 4: Audio / Music */}
          <div className="relative flex h-8 items-center">
            <button
              type="button"
              aria-label={audioMuted ? 'Activar música' : 'Silenciar música'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => toggleTrackMuted(timeline.trackIds.audio, audioMuted)}
              className="z-10 flex h-8 w-14 shrink-0 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {audioMuted ? <SpeakerSlash className="size-3.5 opacity-50" /> : <Volume2 className="size-3.5" />}
            </button>
            <div className={cn('relative h-7 flex-1 overflow-hidden', audioMuted && 'opacity-35')}>
              <div
                ref={trackAudioRef}
                className="absolute left-1/2 top-0 h-full will-change-transform"
              >
                {timeline.audioClips.map((clip) => {
                  const isSelected = selectedClip?.id === clip.id;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() =>
                        onSelectClip({
                          id: clip.id,
                          kind: 'audio',
                          trackId: clip.trackId,
                          label: clip.label,
                          startSec: clip.startSec,
                          endSec: clip.endSec,
                          durationSec: clip.durationSec,
                          sourceInSec: clip.sourceInSec,
                        })
                      }
                      className={cn(
                        'absolute top-0 flex h-7 items-center overflow-hidden rounded-lg bg-[var(--track-audio)] px-2 text-[11px] font-semibold text-white cursor-pointer',
                        isSelected && 'ring-2 ring-foreground',
                      )}
                      style={{
                        left: `${clip.startSec * pxPerSec}px`,
                        width: `${Math.max(32, clip.durationSec * pxPerSec - 2)}px`,
                      }}
                    >
                      <span className="truncate">{clip.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Track 5: Primary Narrative Video Clips (with draggable trim handles) */}
          <div className="relative flex h-11 items-center">
            <button
              type="button"
              aria-label={narrativeMuted ? 'Activar voz original' : 'Silenciar voz original'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => toggleTrackMuted(timeline.trackIds.narrative, narrativeMuted)}
              className="z-10 flex h-11 w-14 shrink-0 items-center justify-center gap-1.5 bg-card text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {narrativeMuted ? (
                <SpeakerSlash className="size-3.5 opacity-50" />
              ) : (
                <Volume2 className="size-3.5" />
              )}
              <Mic className={cn('size-3.5', narrativeMuted && 'opacity-40')} />
            </button>
            <div className="relative h-10 flex-1 overflow-hidden">
              <div
                ref={trackNarrativeRef}
                className="absolute left-1/2 top-0 flex h-full items-center will-change-transform"
              >
                {timeline.narrativeClips.map((clip, idx) => {
                  const asset = timeline.assets[clip.assetId];
                  const label = asset?.label ?? `Clip ${idx + 1}`;
                  const isSelected = selectedClip?.id === clip.id;
                  const isDraggingThis = trimDrag?.clipId === clip.id;
                  const visualStartSec =
                    isDraggingThis && trimDrag.edge === 'left'
                      ? clip.startSec + trimDrag.deltaSec
                      : clip.startSec;
                  const visualDurSec = isDraggingThis
                    ? trimDrag.edge === 'left'
                      ? clip.durationSec - trimDrag.deltaSec
                      : clip.durationSec + trimDrag.deltaSec
                    : clip.durationSec;

                  const clipRef: SelectedClipRef = {
                    id: clip.id,
                    kind: 'narrative',
                    trackId: clip.trackId,
                    label,
                    startSec: clip.startSec,
                    endSec: clip.endSec,
                    durationSec: clip.durationSec,
                    sourceInSec: clip.sourceInSec,
                    sourceOutSec: clip.sourceOutSec,
                  };

                  return (
                    <div
                      key={clip.id}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onSelectClip(clipRef)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectClip(clipRef);
                        }
                      }}
                      className={cn(
                        'absolute top-0 flex h-10 items-center overflow-hidden rounded-lg border bg-secondary px-2 text-[11px] font-semibold text-foreground cursor-pointer',
                        isSelected ? 'z-10 border-foreground ring-2 ring-foreground' : 'border-border',
                      )}
                      style={{
                        left: `${visualStartSec * pxPerSec}px`,
                        width: `${Math.max(32, visualDurSec * pxPerSec - 2)}px`,
                      }}
                    >
                      {isSelected ? (
                        <div
                          onPointerDown={(e) => handleTrimStart(e, clipRef, 'left')}
                          onPointerMove={handleTrimMove}
                          onPointerUp={handleTrimEnd}
                          onPointerCancel={handleTrimEnd}
                          className="absolute bottom-0 left-0 top-0 z-20 flex w-3.5 cursor-ew-resize items-center justify-center bg-foreground text-background"
                        >
                          <span className="h-4 w-0.5 rounded-full bg-background" />
                        </div>
                      ) : null}

                      <span className={cn('truncate', isSelected && 'px-2.5')}>{label}</span>

                      {isSelected ? (
                        <div
                          onPointerDown={(e) => handleTrimStart(e, clipRef, 'right')}
                          onPointerMove={handleTrimMove}
                          onPointerUp={handleTrimEnd}
                          onPointerCancel={handleTrimEnd}
                          className="absolute bottom-0 right-0 top-0 z-20 flex w-3.5 cursor-ew-resize items-center justify-center bg-foreground text-background"
                        >
                          <span className="h-4 w-0.5 rounded-full bg-background" />
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                <button
                  type="button"
                  aria-label="Añadir clip"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={onAddClip}
                  style={{ left: `${timeline.totalDurationSec * pxPerSec + 8}px` }}
                  className="absolute inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
                >
                  <Plus className="size-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
