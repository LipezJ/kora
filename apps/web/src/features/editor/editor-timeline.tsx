import type { ManualEditorCommand } from '@kora/shared';
import {
  ArrowClockwise as Redo2,
  ArrowCounterClockwise as Undo2,
  Eye,
  EyeSlash,
  Microphone as Mic,
  Pause,
  Play,
  Plus,
  SpeakerHigh as Volume2,
  SpeakerSlash,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlaybackClock } from '@/hooks/use-playback-clock';
import { formatTimecode, triggerHaptic } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ParsedTimeline, ParsedTrackLane } from './document-parser';
import { getCachedFilmstripFrames, getFilmstripFrames } from './filmstrip-cache';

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
  hasClips: boolean;
  canUndo: boolean;
  canRedo: boolean;
  assetThumbnails: Record<string, string>;
  selectedClip: SelectedClipRef | null;
  onSelectClip: (clip: SelectedClipRef | null) => void;
  onTogglePlay: () => void;
  onUndo: () => void;
  onRedo: () => void;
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

interface ClipDragState {
  clip: SelectedClipRef;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  currentStartSec: number;
  targetTrackId: string;
  snappedAnchorSec: number | null;
  active: boolean;
}

const WAVEFORM_BARS = [45, 75, 55, 90, 65, 80, 40, 85, 70, 50, 95, 60, 75, 45, 88, 62];
const SNAP_THRESHOLD_PX = 12;
const MIN_PX_PER_SEC = 24;
const MAX_PX_PER_SEC = 180;
const LONG_PRESS_DRAG_MS = 220;

function formatRulerMark(sec: number): string {
  if (sec === 0) return '0s';
  if (Number.isInteger(sec)) return `${sec}s`;
  return `${sec.toFixed(1)}s`;
}

function getRulerStepSec(pxPerSec: number): number {
  if (pxPerSec >= 110) return 0.5;
  if (pxPerSec >= 52) return 1;
  if (pxPerSec >= 30) return 2;
  return 5;
}

export function EditorTimeline({
  timeline,
  clock,
  hasClips,
  canUndo,
  canRedo,
  assetThumbnails,
  selectedClip,
  onSelectClip,
  onTogglePlay,
  onUndo,
  onRedo,
  onDispatchCommand,
  onAddClip,
}: EditorTimelineProps) {
  const [pxPerSec, setPxPerSec] = useState(56);
  const [trimDrag, setTrimDrag] = useState<TrimDragState | null>(null);
  const [clipDrag, setClipDrag] = useState<ClipDragState | null>(null);
  const [filmstrips, setFilmstrips] = useState<Record<string, string[]>>({});

  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const rulerTrackRef = useRef<HTMLDivElement | null>(null);
  const snapGuideRef = useRef<HTMLDivElement | null>(null);
  const laneTrackRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const laneRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const newLaneZoneRef = useRef<HTMLDivElement | null>(null);

  const scrubRef = useRef<{ startX: number; startSec: number; moved: boolean } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ initialDist: number; initialPxPerSec: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{
    clip: SelectedClipRef;
    pointerId: number;
    targetEl: HTMLElement;
    startX: number;
    startY: number;
  } | null>(null);

  // Extract real video filmstrip frames via WebCodecs (mediabunny) for every video asset
  useEffect(() => {
    let cancelled = false;
    const videoAssets = Object.values(timeline.assets).filter(
      (a) => a.kind === 'video' && Boolean(a.url),
    );
    for (const asset of videoAssets) {
      if (!asset.url) continue;
      const cached = getCachedFilmstripFrames(asset.url);
      if (cached) {
        setFilmstrips((prev) => (prev[asset.id] ? prev : { ...prev, [asset.id]: cached }));
        continue;
      }
      void getFilmstripFrames(asset.url, asset.durationSec).then((frames) => {
        if (!cancelled && frames.length > 0) {
          setFilmstrips((prev) => ({ ...prev, [asset.id]: frames }));
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [timeline.assets]);

  // Visible lanes: always show at least graphics, captions, audio, narrative + any extra tracks created
  const visibleLanes = useMemo(() => {
    const lanes = [...timeline.tracks];
    const hasRole = (role: ParsedTrackLane['role']) => lanes.some((l) => l.role === role);
    if (!hasRole('graphics')) {
      lanes.unshift({ id: '__placeholder_graphics', name: 'Hooks', role: 'graphics', hidden: false, muted: false, clipIds: [] });
    }
    if (!hasRole('captions')) {
      lanes.push({ id: '__placeholder_captions', name: 'Subtítulos', role: 'captions', hidden: false, muted: false, clipIds: [] });
    }
    if (!hasRole('audio')) {
      lanes.push({ id: '__placeholder_audio', name: 'Audio', role: 'audio', hidden: false, muted: false, clipIds: [] });
    }
    if (!hasRole('narrative')) {
      lanes.push({ id: '__placeholder_narrative', name: 'Video', role: 'narrative', hidden: false, muted: false, clipIds: [] });
    }
    // Hide empty broll track unless user is dragging a clip
    const filtered = lanes.filter(
      (l) => l.role !== 'broll' || l.clipIds.length > 0 || clipDrag?.active,
    );
    const order: Record<ParsedTrackLane['role'], number> = {
      graphics: 0,
      captions: 1,
      broll: 2,
      audio: 3,
      narrative: 4,
    };
    return filtered.sort((a, b) => order[a.role] - order[b.role]);
  }, [timeline.tracks, clipDrag?.active]);

  // All magnetic anchor points (0s + every clip start/end)
  const allAnchors = useMemo(() => {
    const pts = new Set<number>([0]);
    for (const c of timeline.narrativeClips) {
      pts.add(c.startSec);
      pts.add(c.endSec);
    }
    for (const c of timeline.mediaOverlayClips) {
      pts.add(c.startSec);
      pts.add(c.endSec);
    }
    for (const c of timeline.graphicClips) {
      pts.add(c.startSec);
      pts.add(c.endSec);
    }
    for (const c of timeline.captionClips) {
      pts.add(c.startSec);
      pts.add(c.endSec);
    }
    for (const c of timeline.audioClips) {
      pts.add(c.startSec);
      pts.add(c.endSec);
    }
    return Array.from(pts);
  }, [timeline]);

  // Imperatively sync ruler, timecode, snap guide, and ALL dynamic track lanes at 60/120Hz (0 React re-renders)
  useEffect(() => {
    return clock.subscribe((sec) => {
      if (timecodeRef.current) {
        timecodeRef.current.textContent = formatTimecode(sec);
      }
      const shift = `translate3d(${(-sec * pxPerSec).toFixed(2)}px, 0, 0)`;
      if (rulerTrackRef.current) rulerTrackRef.current.style.transform = shift;
      if (snapGuideRef.current) snapGuideRef.current.style.transform = shift;
      for (const el of laneTrackRefs.current.values()) {
        el.style.transform = shift;
      }
    });
  }, [clock, pxPerSec, visibleLanes.length]);

  const getLaneClips = (trackId: string): Array<{ id: string; startSec: number; endSec: number }> => {
    const all = [
      ...timeline.narrativeClips,
      ...timeline.mediaOverlayClips,
      ...timeline.graphicClips,
      ...timeline.captionClips,
      ...timeline.audioClips,
    ];
    return all
      .filter((c) => c.trackId === trackId)
      .map((c) => ({ id: c.id, startSec: c.startSec, endSec: c.endSec }))
      .sort((a, b) => a.startSec - b.startSec);
  };

  // Prevent overlap on non-narrative tracks while dragging
  const resolveNonOverlap = (
    rawStartSec: number,
    durationSec: number,
    trackId: string,
    movingClipId: string,
  ): number => {
    if (trackId === '__new_track__' || trackId === '__new_overlay__') {
      return Math.max(0, rawStartSec);
    }
    const others = getLaneClips(trackId).filter((c) => c.id !== movingClipId);
    let candidate = Math.max(0, rawStartSec);
    for (const other of others) {
      if (candidate < other.endSec && candidate + durationSec > other.startSec) {
        const snapBefore = other.startSec - durationSec;
        const snapAfter = other.endSec;
        const distBefore = snapBefore >= 0 ? Math.abs(rawStartSec - snapBefore) : Infinity;
        const distAfter = Math.abs(rawStartSec - snapAfter);
        candidate = distBefore < distAfter ? snapBefore : snapAfter;
      }
    }
    return Math.max(0, candidate);
  };

  const snapToAnchor = (
    rawStartSec: number,
    durationSec: number,
    excludeStartSec: number,
    excludeEndSec: number,
  ): { startSec: number; anchorSec: number | null } => {
    const thresholdSec = SNAP_THRESHOLD_PX / pxPerSec;
    const candidates = [...allAnchors, clock.getCurrentSec()];

    let bestStart = Math.max(0, rawStartSec);
    let bestAnchor: number | null = null;
    let bestDist = thresholdSec;

    for (const anchor of candidates) {
      if (Math.abs(anchor - excludeStartSec) < 0.001 || Math.abs(anchor - excludeEndSec) < 0.001) {
        continue;
      }
      const distStart = Math.abs(rawStartSec - anchor);
      if (distStart < bestDist) {
        bestDist = distStart;
        bestStart = Math.max(0, anchor);
        bestAnchor = anchor;
      }
      const distEnd = Math.abs(rawStartSec + durationSec - anchor);
      if (distEnd < bestDist) {
        bestDist = distEnd;
        bestStart = Math.max(0, anchor - durationSec);
        bestAnchor = anchor;
      }
    }
    return { startSec: bestStart, anchorSec: bestAnchor };
  };

  // Hit-test vertical Y coordinate against lane rows + "+ Nueva línea" zone
  const resolveTargetTrackAtY = (clientY: number, clip: SelectedClipRef): string => {
    const newZone = newLaneZoneRef.current?.getBoundingClientRect();
    if (newZone && clientY >= newZone.top - 8 && clientY <= newZone.bottom + 8) {
      return clip.kind === 'narrative' ? '__new_overlay__' : '__new_track__';
    }

    const compatibleRoles = new Set<ParsedTrackLane['role']>(
      clip.kind === 'narrative'
        ? ['narrative', 'broll']
        : clip.kind === 'media'
          ? ['broll']
          : clip.kind === 'graphic'
            ? ['graphics']
            : clip.kind === 'caption'
              ? ['captions']
              : ['audio'],
    );

    for (const lane of visibleLanes) {
      if (!compatibleRoles.has(lane.role) || lane.id.startsWith('__placeholder_')) continue;
      const rect = laneRowRefs.current.get(lane.id)?.getBoundingClientRect();
      if (rect && clientY >= rect.top && clientY <= rect.bottom) {
        return lane.id;
      }
    }
    return clip.trackId;
  };

  // Timeline scrubbing + 2-finger pinch-to-zoom
  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      scrubRef.current = null;
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      pinchRef.current = { initialDist: Math.max(20, dist), initialPxPerSec: pxPerSec };
      return;
    }

    if (timeline.totalDurationSec <= 0) return;
    clock.pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = { startX: e.clientX, startSec: clock.getCurrentSec(), moved: false };
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      const scale = dist / pinchRef.current.initialDist;
      const next = Math.min(
        MAX_PX_PER_SEC,
        Math.max(MIN_PX_PER_SEC, pinchRef.current.initialPxPerSec * scale),
      );
      setPxPerSec(next);
      return;
    }

    if (!scrubRef.current) return;
    const dx = e.clientX - scrubRef.current.startX;
    if (Math.abs(dx) > 4) scrubRef.current.moved = true;
    clock.seek(scrubRef.current.startSec - dx / pxPerSec);
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    const wasTap = scrubRef.current && !scrubRef.current.moved;
    scrubRef.current = null;
    if (wasTap && selectedClip) {
      onSelectClip(null);
    }
  };

  // Trackpad / Ctrl+Wheel pinch zoom on desktop
  const handleTimelineWheel = (e: React.WheelEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setPxPerSec((prev) => Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, prev * factor)));
    }
  };

  // Long-press to drag clips freely across X (snap + non-overlap) and Y (lanes / + Nueva línea)
  const cancelPendingDrag = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pendingDragRef.current = null;
  };

  const handleClipPointerDown = (e: React.PointerEvent<HTMLElement>, clip: SelectedClipRef) => {
    e.stopPropagation();
    clock.pause();
    const targetEl = e.currentTarget;
    targetEl.setPointerCapture(e.pointerId);

    cancelPendingDrag();
    pendingDragRef.current = {
      clip,
      pointerId: e.pointerId,
      targetEl,
      startX: e.clientX,
      startY: e.clientY,
    };

    longPressTimerRef.current = window.setTimeout(() => {
      const pending = pendingDragRef.current;
      if (!pending) return;
      triggerHaptic(12);
      onSelectClip(pending.clip);
      setClipDrag({
        clip: pending.clip,
        startX: pending.startX,
        startY: pending.startY,
        currentX: pending.startX,
        currentY: pending.startY,
        currentStartSec: pending.clip.startSec,
        targetTrackId: pending.clip.trackId,
        snappedAnchorSec: null,
        active: true,
      });
    }, LONG_PRESS_DRAG_MS);
  };

  const handleClipPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (pendingDragRef.current && !clipDrag?.active) {
      const dist = Math.hypot(
        e.clientX - pendingDragRef.current.startX,
        e.clientY - pendingDragRef.current.startY,
      );
      if (dist > 10) {
        cancelPendingDrag();
      }
      return;
    }

    if (!clipDrag?.active) return;
    e.stopPropagation();

    const dx = e.clientX - clipDrag.startX;
    const rawStart = Math.max(0, clipDrag.clip.startSec + dx / pxPerSec);
    const targetTrackId = resolveTargetTrackAtY(e.clientY, clipDrag.clip);

    let finalStart = rawStart;
    let snappedAnchorSec: number | null = null;

    if (clipDrag.clip.kind === 'narrative' && targetTrackId === clipDrag.clip.trackId) {
      // Reordering inside primaryNarrative: snap to clip cut points
      finalStart = rawStart;
    } else {
      const snapped = snapToAnchor(
        rawStart,
        clipDrag.clip.durationSec,
        clipDrag.clip.startSec,
        clipDrag.clip.endSec,
      );
      snappedAnchorSec = snapped.anchorSec;
      finalStart = resolveNonOverlap(
        snapped.startSec,
        clipDrag.clip.durationSec,
        targetTrackId,
        clipDrag.clip.id,
      );
    }

    if (snappedAnchorSec !== null && snappedAnchorSec !== clipDrag.snappedAnchorSec) {
      triggerHaptic(6);
    }

    setClipDrag((prev) =>
      prev
        ? {
            ...prev,
            currentX: e.clientX,
            currentY: e.clientY,
            currentStartSec: finalStart,
            targetTrackId,
            snappedAnchorSec,
          }
        : null,
    );
  };

  const handleClipPointerUp = (e: React.PointerEvent<HTMLElement>, clip: SelectedClipRef) => {
    e.stopPropagation();
    const wasDragging = Boolean(clipDrag?.active);
    const finalDrag = clipDrag;
    cancelPendingDrag();
    setClipDrag(null);

    if (!wasDragging || !finalDrag) {
      // Short tap: toggle selection
      onSelectClip(selectedClip?.id === clip.id ? null : clip);
      return;
    }

    const trackChanged = finalDrag.targetTrackId !== clip.trackId;
    const posChanged = Math.abs(finalDrag.currentStartSec - clip.startSec) >= 0.04;
    if (trackChanged || posChanged) {
      void onDispatchCommand({
        type: 'move_clip',
        clipId: clip.id,
        startSec: Number(finalDrag.currentStartSec.toFixed(2)),
        trackId: finalDrag.targetTrackId,
      });
    }
  };

  // Trim handle drag
  const handleTrimStart = (
    e: React.PointerEvent,
    clip: SelectedClipRef,
    edge: 'left' | 'right',
  ) => {
    e.stopPropagation();
    cancelPendingDrag();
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

  // Ruler ticks computed from totalDuration + zoom level
  const rulerStepSec = getRulerStepSec(pxPerSec);
  const rulerEndSec = Math.max(12, Math.ceil(timeline.totalDurationSec + 8));
  const rulerTicks = useMemo(() => {
    const ticks: Array<{ sec: number; major: boolean }> = [];
    const halfStep = rulerStepSec / 2;
    for (let s = 0; s <= rulerEndSec; s = Number((s + halfStep).toFixed(3))) {
      const isMajor = Math.abs(s % rulerStepSec) < 0.001 || Math.abs((s % rulerStepSec) - rulerStepSec) < 0.001;
      ticks.push({ sec: s, major: isMajor });
    }
    return ticks;
  }, [rulerStepSec, rulerEndSec]);

  const setLaneTrackRef = (laneId: string) => (el: HTMLDivElement | null) => {
    if (el) laneTrackRefs.current.set(laneId, el);
    else laneTrackRefs.current.delete(laneId);
  };

  const setLaneRowRef = (laneId: string) => (el: HTMLDivElement | null) => {
    if (el) laneRowRefs.current.set(laneId, el);
    else laneRowRefs.current.delete(laneId);
  };

  return (
    <div
      onWheel={handleTimelineWheel}
      className="relative flex w-full shrink-0 flex-col select-none"
    >
      {/* Row 1: Play | Scrollable Time Ruler (with centered 00:00 / 00:30) | Undo Redo */}
      <div className="relative flex h-12 w-full shrink-0 items-center bg-background">
        {/* Scrollable Time Ruler spanning full width behind left/right buttons */}
        <div
          onPointerDown={handleTimelinePointerDown}
          onPointerMove={handleTimelinePointerMove}
          onPointerUp={handleTimelinePointerUp}
          onPointerCancel={handleTimelinePointerUp}
          className="absolute inset-0 touch-none overflow-hidden"
        >
          <div
            ref={rulerTrackRef}
            className="absolute inset-y-0 left-1/2 flex items-center will-change-transform"
          >
            {rulerTicks.map((tick) => (
              <div
                key={tick.sec}
                className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center"
                style={{ left: `${tick.sec * pxPerSec}px` }}
              >
                {tick.major ? (
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground/85">
                    {formatRulerMark(tick.sec)}
                  </span>
                ) : (
                  <span className="h-3.5 w-px bg-border" />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Left Play button with clean opaque backdrop */}
        <div className="relative z-10 flex h-full items-center bg-gradient-to-r from-background via-background to-transparent pl-4 pr-6">
          <button
            type="button"
            aria-label={clock.playing ? 'Pausar' : 'Reproducir'}
            disabled={!hasClips}
            onClick={onTogglePlay}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            {clock.playing ? (
              <Pause className="size-5" weight="fill" />
            ) : (
              <Play className="size-5" weight="fill" />
            )}
          </button>
        </div>

        {/* Center Fixed Timecode Pill floating right above the Playhead */}
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-xl bg-background/92 px-3 py-0.5 leading-tight backdrop-blur-sm">
          <span ref={timecodeRef} className="font-mono text-[13px] font-semibold tabular-nums text-foreground">
            {formatTimecode(0)}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {formatTimecode(timeline.totalDurationSec)}
          </span>
        </div>

        {/* Right Undo / Redo buttons with clean opaque backdrop */}
        <div className="relative z-10 ml-auto flex h-full items-center gap-1.5 bg-gradient-to-l from-background via-background to-transparent pl-6 pr-4">
          <button
            type="button"
            aria-label="Deshacer"
            disabled={!canUndo}
            onClick={onUndo}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Undo2 className="size-4.5" />
          </button>
          <button
            type="button"
            aria-label="Rehacer"
            disabled={!canRedo}
            onClick={onRedo}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Redo2 className="size-4.5" />
          </button>
        </div>
      </div>

      {/* "+ Nueva línea" Drop Zone (appears smoothly when long-press dragging a clip) */}
      {clipDrag?.active ? (
        <div
          ref={newLaneZoneRef}
          className={cn(
            'mx-4 mb-1.5 flex h-8 items-center justify-center gap-1.5 rounded-xl border border-dashed text-xs font-semibold transition-colors',
            clipDrag.targetTrackId === '__new_track__' || clipDrag.targetTrackId === '__new_overlay__'
              ? 'border-[#fce588] bg-[#fce588]/15 text-foreground'
              : 'border-border bg-secondary/40 text-muted-foreground',
          )}
        >
          <Plus className="size-3.5" weight="bold" />
          <span>Soltar aquí para crear nueva línea</span>
        </div>
      ) : null}

      {/* Dynamic Multi-Track Timeline Area */}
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
          className="pointer-events-none absolute -bottom-3 left-1/2 -top-2.5 z-30 w-[2px] -translate-x-1/2 rounded-full bg-foreground"
        />

        {/* Magnetic Snap Guide Line */}
        <div aria-hidden className="pointer-events-none absolute inset-0 z-25 overflow-hidden">
          <div ref={snapGuideRef} className="absolute inset-y-0 left-1/2 will-change-transform">
            {clipDrag?.active && clipDrag.snappedAnchorSec !== null ? (
              <div
                className="absolute inset-y-0 w-[1.5px] bg-[#fce588]"
                style={{ left: `${clipDrag.snappedAnchorSec * pxPerSec}px` }}
              />
            ) : null}
          </div>
        </div>

        <div className="flex max-h-[240px] flex-col divide-y divide-border overflow-y-auto overflow-x-hidden">
          {visibleLanes.map((lane) => {
            const isDropTarget =
              clipDrag?.active && clipDrag.targetTrackId === lane.id && clipDrag.clip.trackId !== lane.id;

            if (lane.role === 'narrative') {
              const clips = timeline.narrativeClips.filter((c) => c.trackId === lane.id);
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn('relative h-16 w-full shrink-0', isDropTarget && 'bg-ai-surface/40')}
                >
                  <button
                    type="button"
                    aria-label={lane.muted ? 'Activar voz original' : 'Silenciar voz original'}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() =>
                      !lane.id.startsWith('__placeholder_') &&
                      void onDispatchCommand({
                        type: 'toggle_track_mute',
                        trackId: lane.id,
                        muted: !lane.muted,
                      })
                    }
                    className="absolute inset-y-0 left-0 z-20 flex w-20 items-center justify-center gap-2.5 bg-card text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {lane.muted ? (
                      <SpeakerSlash className="size-4 opacity-50" />
                    ) : (
                      <Volume2 className="size-4" />
                    )}
                    <Mic className={cn('size-4', lane.muted && 'opacity-40')} />
                  </button>

                  <div className="relative h-full w-full overflow-hidden">
                    <div
                      ref={setLaneTrackRef(lane.id)}
                      className="absolute left-1/2 top-1.5 flex h-[52px] items-center will-change-transform"
                    >
                      {clips.map((clip, idx) => {
                        const asset = timeline.assets[clip.assetId];
                        const frames = filmstrips[clip.assetId];
                        const fallbackThumb = assetThumbnails[clip.assetId] ?? null;
                        const label = asset?.label ?? `Clip ${idx + 1}`;
                        const isSelected = selectedClip?.id === clip.id;
                        const isDraggingThis = clipDrag?.active && clipDrag.clip.id === clip.id;
                        const isTrimmingThis = trimDrag?.clipId === clip.id;

                        const visualStartSec = isDraggingThis
                          ? clipDrag.currentStartSec
                          : isTrimmingThis && trimDrag.edge === 'left'
                            ? clip.startSec + trimDrag.deltaSec
                            : clip.startSec;
                        const visualDurSec = isTrimmingThis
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
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => handleClipPointerDown(e, clipRef)}
                            onPointerMove={handleClipPointerMove}
                            onPointerUp={(e) => handleClipPointerUp(e, clipRef)}
                            onPointerCancel={(e) => handleClipPointerUp(e, clipRef)}
                            className={cn(
                              'absolute top-0 flex h-[52px] overflow-hidden rounded-md bg-secondary cursor-pointer transition-opacity',
                              isSelected
                                ? 'z-10 ring-2 ring-[#fce588]'
                                : 'border border-border/80',
                              isDraggingThis && 'z-20 scale-[1.03] opacity-90 shadow-xl',
                            )}
                            style={{
                              left: `${visualStartSec * pxPerSec}px`,
                              width: `${widthPx}px`,
                            }}
                          >
                            {frames && frames.length > 0 ? (
                              <div className="pointer-events-none flex h-full w-full divide-x divide-black/25">
                                {Array.from({ length: tileCount }).map((_, tIdx) => {
                                  const frameSrc =
                                    frames[Math.floor((tIdx / tileCount) * frames.length)] ?? frames[0]!;
                                  return (
                                    <img
                                      key={tIdx}
                                      src={frameSrc}
                                      alt=""
                                      draggable={false}
                                      className="h-full min-w-0 flex-1 object-cover select-none"
                                    />
                                  );
                                })}
                              </div>
                            ) : fallbackThumb ? (
                              <div className="pointer-events-none flex h-full w-full divide-x divide-black/25">
                                {Array.from({ length: tileCount }).map((_, tIdx) => (
                                  <img
                                    key={tIdx}
                                    src={fallbackThumb}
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

                            {isSelected && !isDraggingThis ? (
                              <>
                                <div
                                  onPointerDown={(e) => handleTrimStart(e, clipRef, 'left')}
                                  onPointerMove={handleTrimMove}
                                  onPointerUp={handleTrimEnd}
                                  onPointerCancel={handleTrimEnd}
                                  className="absolute bottom-0 left-0 top-0 z-20 flex w-3.5 cursor-ew-resize items-center justify-center bg-[#fce588]"
                                >
                                  <span className="h-5 w-0.5 rounded-full bg-[#0b0b0e]" />
                                </div>
                                <div
                                  onPointerDown={(e) => handleTrimStart(e, clipRef, 'right')}
                                  onPointerMove={handleTrimMove}
                                  onPointerUp={handleTrimEnd}
                                  onPointerCancel={handleTrimEnd}
                                  className="absolute bottom-0 right-0 top-0 z-20 flex w-3.5 cursor-ew-resize items-center justify-center bg-[#fce588]"
                                >
                                  <span className="h-5 w-0.5 rounded-full bg-[#0b0b0e]" />
                                </div>
                              </>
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
              );
            }

            if (lane.role === 'audio') {
              const clips = timeline.audioClips.filter((c) => c.trackId === lane.id);
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn('relative h-10 w-full shrink-0', isDropTarget && 'bg-ai-surface/40')}
                >
                  <button
                    type="button"
                    aria-label={lane.muted ? 'Activar audio' : 'Silenciar audio'}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() =>
                      !lane.id.startsWith('__placeholder_') &&
                      void onDispatchCommand({
                        type: 'toggle_track_mute',
                        trackId: lane.id,
                        muted: !lane.muted,
                      })
                    }
                    className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {lane.muted ? (
                      <SpeakerSlash className="size-4 opacity-50" />
                    ) : (
                      <Volume2 className="size-4" />
                    )}
                  </button>
                  <div className={cn('relative h-full w-full overflow-hidden', lane.muted && 'opacity-35')}>
                    <div
                      ref={setLaneTrackRef(lane.id)}
                      className="absolute left-1/2 top-1 h-8 will-change-transform"
                    >
                      {clips.map((clip) => {
                        const isSelected = selectedClip?.id === clip.id;
                        const isDraggingThis = clipDrag?.active && clipDrag.clip.id === clip.id;
                        const visualStart = isDraggingThis ? clipDrag.currentStartSec : clip.startSec;
                        const widthPx = Math.max(48, clip.durationSec * pxPerSec - 2);
                        const barCount = Math.max(6, Math.floor(widthPx / 6));
                        const clipRef: SelectedClipRef = {
                          id: clip.id,
                          kind: 'audio',
                          trackId: clip.trackId,
                          label: clip.label,
                          startSec: clip.startSec,
                          endSec: clip.endSec,
                          durationSec: clip.durationSec,
                          sourceInSec: clip.sourceInSec,
                        };
                        return (
                          <div
                            key={clip.id}
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => handleClipPointerDown(e, clipRef)}
                            onPointerMove={handleClipPointerMove}
                            onPointerUp={(e) => handleClipPointerUp(e, clipRef)}
                            onPointerCancel={(e) => handleClipPointerUp(e, clipRef)}
                            className={cn(
                              'absolute top-0 flex h-8 flex-col justify-between overflow-hidden rounded-md bg-[var(--track-audio)] px-2 pt-0.5 text-left text-white cursor-pointer',
                              isSelected && 'z-10 ring-2 ring-[#fce588]',
                              isDraggingThis && 'z-20 scale-[1.03] opacity-90 shadow-xl',
                            )}
                            style={{
                              left: `${visualStart * pxPerSec}px`,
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
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            if (lane.role === 'broll') {
              const clips = timeline.mediaOverlayClips.filter((c) => c.trackId === lane.id);
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn('relative h-10 w-full shrink-0', isDropTarget && 'bg-ai-surface/40')}
                >
                  <button
                    type="button"
                    aria-label={lane.hidden ? 'Mostrar overlay' : 'Ocultar overlay'}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() =>
                      !lane.id.startsWith('__placeholder_') &&
                      void onDispatchCommand({
                        type: 'toggle_track_visibility',
                        trackId: lane.id,
                        hidden: !lane.hidden,
                      })
                    }
                    className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {lane.hidden ? <EyeSlash className="size-4 opacity-50" /> : <Eye className="size-4" />}
                  </button>
                  <div className={cn('relative h-full w-full overflow-hidden', lane.hidden && 'opacity-35')}>
                    <div
                      ref={setLaneTrackRef(lane.id)}
                      className="absolute left-1/2 top-1.5 h-7 will-change-transform"
                    >
                      {clips.map((clip, idx) => {
                        const asset = timeline.assets[clip.assetId];
                        const label = asset?.label ?? `Overlay ${idx + 1}`;
                        const isSelected = selectedClip?.id === clip.id;
                        const isDraggingThis = clipDrag?.active && clipDrag.clip.id === clip.id;
                        const visualStart = isDraggingThis ? clipDrag.currentStartSec : clip.startSec;
                        const clipRef: SelectedClipRef = {
                          id: clip.id,
                          kind: 'media',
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
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => handleClipPointerDown(e, clipRef)}
                            onPointerMove={handleClipPointerMove}
                            onPointerUp={(e) => handleClipPointerUp(e, clipRef)}
                            onPointerCancel={(e) => handleClipPointerUp(e, clipRef)}
                            className={cn(
                              'absolute top-0 flex h-7 items-center overflow-hidden rounded-md border border-[var(--ai-border)] bg-ai-surface px-2.5 text-[11px] font-semibold text-ai cursor-pointer',
                              isSelected && 'z-10 ring-2 ring-[#fce588]',
                              isDraggingThis && 'z-20 scale-[1.03] opacity-90 shadow-xl',
                            )}
                            style={{
                              left: `${visualStart * pxPerSec}px`,
                              width: `${Math.max(40, clip.durationSec * pxPerSec - 2)}px`,
                            }}
                          >
                            <span className="truncate">{label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            if (lane.role === 'captions') {
              const clips = timeline.captionClips.filter((c) => c.trackId === lane.id);
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn('relative h-10 w-full shrink-0', isDropTarget && 'bg-ai-surface/40')}
                >
                  <button
                    type="button"
                    aria-label={lane.hidden ? 'Mostrar subtítulos' : 'Ocultar subtítulos'}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() =>
                      !lane.id.startsWith('__placeholder_') &&
                      void onDispatchCommand({
                        type: 'toggle_track_visibility',
                        trackId: lane.id,
                        hidden: !lane.hidden,
                      })
                    }
                    className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {lane.hidden ? <EyeSlash className="size-4 opacity-50" /> : <Eye className="size-4" />}
                  </button>
                  <div className={cn('relative h-full w-full overflow-hidden', lane.hidden && 'opacity-35')}>
                    <div
                      ref={setLaneTrackRef(lane.id)}
                      className="absolute left-1/2 top-1.5 h-7 will-change-transform"
                    >
                      {clips.map((clip) => {
                        const isSelected = selectedClip?.id === clip.id;
                        const isDraggingThis = clipDrag?.active && clipDrag.clip.id === clip.id;
                        const visualStart = isDraggingThis ? clipDrag.currentStartSec : clip.startSec;
                        const clipRef: SelectedClipRef = {
                          id: clip.id,
                          kind: 'caption',
                          trackId: clip.trackId,
                          label: clip.text,
                          startSec: clip.startSec,
                          endSec: clip.endSec,
                          durationSec: clip.durationSec,
                        };
                        return (
                          <div
                            key={clip.id}
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => handleClipPointerDown(e, clipRef)}
                            onPointerMove={handleClipPointerMove}
                            onPointerUp={(e) => handleClipPointerUp(e, clipRef)}
                            onPointerCancel={(e) => handleClipPointerUp(e, clipRef)}
                            className={cn(
                              'absolute top-0 flex h-7 items-center overflow-hidden rounded-md bg-[var(--track-caption)] px-2.5 text-[11px] font-semibold text-white cursor-pointer',
                              isSelected && 'z-10 ring-2 ring-[#fce588]',
                              isDraggingThis && 'z-20 scale-[1.03] opacity-90 shadow-xl',
                            )}
                            style={{
                              left: `${visualStart * pxPerSec}px`,
                              width: `${Math.max(32, clip.durationSec * pxPerSec - 2)}px`,
                            }}
                          >
                            <span className="truncate">{clip.text}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            // Default: graphics / hooks lane
            const clips = timeline.graphicClips.filter((c) => c.trackId === lane.id);
            return (
              <div
                key={lane.id}
                ref={setLaneRowRef(lane.id)}
                className={cn('relative h-10 w-full shrink-0', isDropTarget && 'bg-ai-surface/40')}
              >
                <button
                  type="button"
                  aria-label={lane.hidden ? 'Mostrar hooks' : 'Ocultar hooks'}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() =>
                    !lane.id.startsWith('__placeholder_') &&
                    void onDispatchCommand({
                      type: 'toggle_track_visibility',
                      trackId: lane.id,
                      hidden: !lane.hidden,
                    })
                  }
                  className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {lane.hidden ? <EyeSlash className="size-4 opacity-50" /> : <Eye className="size-4" />}
                </button>
                <div className={cn('relative h-full w-full overflow-hidden', lane.hidden && 'opacity-35')}>
                  <div
                    ref={setLaneTrackRef(lane.id)}
                    className="absolute left-1/2 top-1.5 h-7 will-change-transform"
                  >
                    {clips.map((clip) => {
                      const isSelected = selectedClip?.id === clip.id;
                      const isDraggingThis = clipDrag?.active && clipDrag.clip.id === clip.id;
                      const visualStart = isDraggingThis ? clipDrag.currentStartSec : clip.startSec;
                      const clipRef: SelectedClipRef = {
                        id: clip.id,
                        kind: 'graphic',
                        trackId: clip.trackId,
                        label: clip.text || 'Hook',
                        startSec: clip.startSec,
                        endSec: clip.endSec,
                        durationSec: clip.durationSec,
                      };
                      return (
                        <div
                          key={clip.id}
                          role="button"
                          tabIndex={0}
                          onPointerDown={(e) => handleClipPointerDown(e, clipRef)}
                          onPointerMove={handleClipPointerMove}
                          onPointerUp={(e) => handleClipPointerUp(e, clipRef)}
                          onPointerCancel={(e) => handleClipPointerUp(e, clipRef)}
                          className={cn(
                            'absolute top-0 flex h-7 items-center overflow-hidden rounded-md bg-[var(--track-hook)] px-2.5 text-[11px] font-bold text-[#0b0b0e] cursor-pointer',
                            isSelected && 'z-10 ring-2 ring-[#fce588]',
                            isDraggingThis && 'z-20 scale-[1.03] opacity-90 shadow-xl',
                          )}
                          style={{
                            left: `${visualStart * pxPerSec}px`,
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
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
