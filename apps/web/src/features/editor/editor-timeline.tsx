import type { ManualEditorCommand } from '@kora/shared';
import {
  Eye,
  EyeSlash,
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
  pxPerSec: number;
  assetThumbnails: Record<string, string>;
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

const WAVEFORM_BARS = [45, 75, 55, 90, 65, 80, 40, 85, 70, 50, 95, 60, 75, 45, 88, 62];

export function EditorTimeline({
  timeline,
  clock,
  pxPerSec,
  assetThumbnails,
  selectedClip,
  onSelectClip,
  onEditSelectedClip,
  onDispatchCommand,
  onAddClip,
}: EditorTimelineProps) {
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
    <div className="relative w-full shrink-0 py-3">
      {/* Contextual Selection Action Bar (compact floating pill above timeline when a clip is selected) */}
      {selectedClip ? (
        <div className="mb-2 flex h-9 items-center justify-between gap-2 border-y border-border bg-secondary/75 px-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label="Deseleccionar clip"
              onClick={() => onSelectClip(null)}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-background/80 text-foreground cursor-pointer active:scale-[0.92]"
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

      {/* Scrubbable Multi-Track Timeline matching 5 · Editor@2x.png */}
      <section
        onPointerDown={handleTimelinePointerDown}
        onPointerMove={handleTimelinePointerMove}
        onPointerUp={handleTimelinePointerUp}
        onPointerCancel={handleTimelinePointerUp}
        className="relative w-full shrink-0 touch-none select-none border-y border-border bg-card"
      >
        {/* Full-height Center Playhead extending cleanly above and below the tracks */}
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-3.5 left-1/2 -top-3.5 z-30 w-[2px] -translate-x-1/2 rounded-full bg-foreground"
        />

        <div className="flex flex-col divide-y divide-border overflow-hidden">
          {/* Track 1: Hooks / Graphics */}
          <div className="relative h-10 w-full">
            <button
              type="button"
              aria-label={graphicsHidden ? 'Mostrar hooks' : 'Ocultar hooks'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => toggleTrackHidden(timeline.trackIds.graphics, graphicsHidden)}
              className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {graphicsHidden ? (
                <EyeSlash className="size-4 opacity-50" />
              ) : (
                <Eye className="size-4" />
              )}
            </button>
            <div className={cn('relative h-full w-full overflow-hidden', graphicsHidden && 'opacity-35')}>
              <div
                ref={trackHooksRef}
                className="absolute left-1/2 top-1.5 h-7 will-change-transform"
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
                        'absolute top-0 flex h-7 items-center overflow-hidden rounded-md bg-[var(--track-hook)] px-2.5 text-[11px] font-bold text-[#0b0b0e] cursor-pointer',
                        isSelected && 'ring-2 ring-[#fce588]',
                      )}
                      style={{
                        left: `${clip.startSec * pxPerSec}px`,
                        width: `${Math.max(44, clip.durationSec * pxPerSec - 2)}px`,
                      }}
                    >
                      {isSelected ? (
                        <span className="absolute inset-y-0 left-0 flex w-2.5 items-center justify-center bg-[#fce588]">
                          <span className="h-3 w-0.5 rounded-full bg-[#0b0b0e]" />
                        </span>
                      ) : null}
                      <span className={cn('truncate', isSelected && 'px-2')}>{clip.text}</span>
                      {isSelected ? (
                        <span className="absolute inset-y-0 right-0 flex w-2.5 items-center justify-center bg-[#fce588]">
                          <span className="h-3 w-0.5 rounded-full bg-[#0b0b0e]" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Track 2: Captions */}
          <div className="relative h-10 w-full">
            <button
              type="button"
              aria-label={captionsHidden ? 'Mostrar subtítulos' : 'Ocultar subtítulos'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => toggleTrackHidden(timeline.trackIds.captions, captionsHidden)}
              className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {captionsHidden ? (
                <EyeSlash className="size-4 opacity-50" />
              ) : (
                <Eye className="size-4" />
              )}
            </button>
            <div className={cn('relative h-full w-full overflow-hidden', captionsHidden && 'opacity-35')}>
              <div
                ref={trackCaptionsRef}
                className="absolute left-1/2 top-1.5 h-7 will-change-transform"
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
                        'absolute top-0 flex h-7 items-center overflow-hidden rounded-md bg-[var(--track-caption)] px-2.5 text-[11px] font-semibold text-white cursor-pointer',
                        isSelected && 'ring-2 ring-[#fce588]',
                      )}
                      style={{
                        left: `${clip.startSec * pxPerSec}px`,
                        width: `${Math.max(32, clip.durationSec * pxPerSec - 2)}px`,
                      }}
                    >
                      <span className="truncate">{clip.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Optional Overlay / B-roll Track (only shown when overlays exist) */}
          {timeline.mediaOverlayClips.length > 0 ? (
            <div className="relative h-9 w-full">
              <div className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-[10px] font-semibold uppercase text-muted-foreground">
                PiP
              </div>
              <div className="relative h-full w-full overflow-hidden">
                <div
                  ref={trackOverlayRef}
                  className="absolute left-1/2 top-1 h-7 will-change-transform"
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
                          'absolute top-0 flex h-7 items-center overflow-hidden rounded-md border border-[var(--ai-border)] bg-ai-surface px-2.5 text-[11px] font-semibold text-ai cursor-pointer',
                          isSelected && 'ring-2 ring-[#fce588]',
                        )}
                        style={{
                          left: `${clip.startSec * pxPerSec}px`,
                          width: `${Math.max(36, clip.durationSec * pxPerSec - 2)}px`,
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

          {/* Track 3: Audio / Music with Waveform Bars */}
          <div className="relative h-10 w-full">
            <button
              type="button"
              aria-label={audioMuted ? 'Activar música' : 'Silenciar música'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => toggleTrackMuted(timeline.trackIds.audio, audioMuted)}
              className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {audioMuted ? (
                <SpeakerSlash className="size-4 opacity-50" />
              ) : (
                <Volume2 className="size-4" />
              )}
            </button>
            <div className={cn('relative h-full w-full overflow-hidden', audioMuted && 'opacity-35')}>
              <div
                ref={trackAudioRef}
                className="absolute left-1/2 top-1 h-8 will-change-transform"
              >
                {timeline.audioClips.map((clip) => {
                  const isSelected = selectedClip?.id === clip.id;
                  const widthPx = Math.max(48, clip.durationSec * pxPerSec - 2);
                  const barCount = Math.max(6, Math.floor(widthPx / 6));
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
                        'absolute top-0 flex h-8 flex-col justify-between overflow-hidden rounded-md bg-[var(--track-audio)] px-2 pt-0.5 text-left text-white cursor-pointer',
                        isSelected && 'ring-2 ring-[#fce588]',
                      )}
                      style={{
                        left: `${clip.startSec * pxPerSec}px`,
                        width: `${widthPx}px`,
                      }}
                    >
                      <span className="truncate text-[10px] font-semibold leading-tight">
                        {clip.label}
                      </span>
                      <div className="flex h-3 w-full items-end gap-[2px] opacity-75">
                        {Array.from({ length: barCount }).map((_, i) => (
                          <span
                            key={i}
                            className="w-[3px] shrink-0 rounded-t-[1px] bg-white/80"
                            style={{ height: `${WAVEFORM_BARS[i % WAVEFORM_BARS.length]}%` }}
                          />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Track 4: Primary Narrative Video Filmstrip */}
          <div className="relative h-16 w-full">
            <button
              type="button"
              aria-label={narrativeMuted ? 'Activar voz original' : 'Silenciar voz original'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => toggleTrackMuted(timeline.trackIds.narrative, narrativeMuted)}
              className="absolute inset-y-0 left-0 z-20 flex w-20 items-center justify-center gap-2.5 bg-card text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {narrativeMuted ? (
                <SpeakerSlash className="size-4 opacity-50" />
              ) : (
                <Volume2 className="size-4" />
              )}
              <Mic className={cn('size-4', narrativeMuted && 'opacity-40')} />
            </button>
            <div className="relative h-full w-full overflow-hidden">
              <div
                ref={trackNarrativeRef}
                className="absolute left-1/2 top-1.5 flex h-[52px] items-center will-change-transform"
              >
                {timeline.narrativeClips.map((clip, idx) => {
                  const asset = timeline.assets[clip.assetId];
                  const thumbUrl = assetThumbnails[clip.assetId] ?? null;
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

                  const widthPx = Math.max(40, visualDurSec * pxPerSec - 2);
                  const tileCount = Math.max(1, Math.ceil(widthPx / 38));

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
                        'absolute top-0 flex h-[52px] overflow-hidden rounded-md bg-secondary cursor-pointer',
                        isSelected
                          ? 'z-10 ring-2 ring-[#fce588]'
                          : 'border border-border/80',
                      )}
                      style={{
                        left: `${visualStartSec * pxPerSec}px`,
                        width: `${widthPx}px`,
                      }}
                    >
                      {/* Filmstrip frames */}
                      {thumbUrl ? (
                        <div className="pointer-events-none flex h-full w-full divide-x divide-black/25">
                          {Array.from({ length: tileCount }).map((_, tIdx) => (
                            <img
                              key={tIdx}
                              src={thumbUrl}
                              alt=""
                              draggable={false}
                              className="h-full min-w-0 flex-1 object-cover select-none"
                            />
                          ))}
                        </div>
                      ) : (
                        <div className="flex h-full w-full items-center justify-center px-2 text-[11px] font-semibold text-foreground/80">
                          <span className="truncate">{label}</span>
                        </div>
                      )}

                      {/* Left Yellow Trim Handle */}
                      {isSelected ? (
                        <div
                          onPointerDown={(e) => handleTrimStart(e, clipRef, 'left')}
                          onPointerMove={handleTrimMove}
                          onPointerUp={handleTrimEnd}
                          onPointerCancel={handleTrimEnd}
                          className="absolute bottom-0 left-0 top-0 z-20 flex w-3.5 cursor-ew-resize items-center justify-center bg-[#fce588]"
                        >
                          <span className="h-5 w-0.5 rounded-full bg-[#0b0b0e]" />
                        </div>
                      ) : null}

                      {/* Right Yellow Trim Handle */}
                      {isSelected ? (
                        <div
                          onPointerDown={(e) => handleTrimStart(e, clipRef, 'right')}
                          onPointerMove={handleTrimMove}
                          onPointerUp={handleTrimEnd}
                          onPointerCancel={handleTrimEnd}
                          className="absolute bottom-0 right-0 top-0 z-20 flex w-3.5 cursor-ew-resize items-center justify-center bg-[#fce588]"
                        >
                          <span className="h-5 w-0.5 rounded-full bg-[#0b0b0e]" />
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
                  style={{ left: `${timeline.totalDurationSec * pxPerSec + 10}px` }}
                  className="absolute inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
                >
                  <Plus className="size-4" weight="bold" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
