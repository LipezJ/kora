import type { ManualEditorCommand } from '@kora/shared';
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  Eye,
  EyeSlash,
  LockSimple,
  Microphone as Mic,
  Pause,
  Play,
  Plus,
  Sparkle,
  SpeakerHigh as Volume2,
  SpeakerSlash,
  Sticker,
  WarningCircle,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlaybackClock } from '@/hooks/use-playback-clock';
import { formatTimecodeMs, triggerHaptic } from '@/lib/format';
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
  assetDurationSec?: number;
  speed?: number;
  muted?: boolean;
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
  onSelectTransition: (atSec: number) => void;
  onTogglePlay: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDispatchCommand: (cmd: ManualEditorCommand) => Promise<void>;
  onAddClip: () => void;
}

interface TrimDragState {
  clip: SelectedClipRef;
  edge: 'left' | 'right';
  startX: number;
  deltaSec: number;
}

interface ClipDragState {
  clip: SelectedClipRef;
  assetId?: string;
  startX: number;
  startY: number;
  initialClockSec: number;
  pointerX: number;
  pointerY: number;
  offsetX: number;
  offsetY: number;
  widthPx: number;
  heightPx: number;
  currentStartSec: number;
  targetTrackId: string;
  snappedAnchorSec: number | null;
  active: boolean;
}

const WAVEFORM_BARS = [38, 72, 52, 88, 60, 78, 36, 84, 68, 48, 92, 58, 74, 42, 86, 62];
const SNAP_THRESHOLD_PX = 12;

function isLayoutBoundOverlay(trackId: string, pipLayout?: { layout?: string }): boolean {
  if (trackId.startsWith('track_broll_cell_')) return true;
  const layout = pipLayout?.layout ?? '';
  return layout === 'split' || layout === 'split-bottom' || layout === 'presenter';
}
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
  onSelectTransition,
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

  const scrubRef = useRef<{ startX: number; startSec: number; moved: boolean } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ initialDist: number; initialPxPerSec: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{
    clip: SelectedClipRef;
    assetId?: string;
    startX: number;
    startY: number;
    rect: DOMRect;
  } | null>(null);

  // Extract real video filmstrip frames ONLY for assets actually on the timeline,
  // deferred slightly so the live preview canvas gets 100% of network & VideoDecoder bandwidth first.
  useEffect(() => {
    let cancelled = false;
    const activeVideoAssets = timeline.referencedAssetIds
      .map((id) => timeline.assets[id])
      .filter((a): a is NonNullable<typeof a> => Boolean(a && a.kind === 'video' && a.url));

    // Hydrate already-cached filmstrips synchronously (0ms)
    const cachedUpdates: Record<string, string[]> = {};
    let hasCachedUpdates = false;
    for (const asset of activeVideoAssets) {
      if (!asset.url) continue;
      const cached = getCachedFilmstripFrames(asset.url);
      if (cached) {
        cachedUpdates[asset.id] = cached;
        hasCachedUpdates = true;
      }
      if (asset.matteUrl) {
        const cachedMatte = getCachedFilmstripFrames(asset.url, asset.matteUrl);
        if (cachedMatte) {
          cachedUpdates[`${asset.id}::matte`] = cachedMatte;
          hasCachedUpdates = true;
        }
      }
    }
    if (hasCachedUpdates) {
      setFilmstrips((prev) => ({ ...prev, ...cachedUpdates }));
    }

    // Queue uncached extractions after preview frame-0 wins the decoder slot
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      for (const asset of activeVideoAssets) {
        if (!asset.url) continue;
        if (!getCachedFilmstripFrames(asset.url)) {
          void getFilmstripFrames(asset.url, asset.durationSec).then((frames) => {
            if (!cancelled && frames.length > 0) {
              setFilmstrips((prev) => ({ ...prev, [asset.id]: frames }));
            }
          });
        }
        if (asset.matteUrl && !getCachedFilmstripFrames(asset.url, asset.matteUrl)) {
          const matteKey = `${asset.id}::matte`;
          void getFilmstripFrames(asset.url, asset.durationSec, asset.matteUrl).then((frames) => {
            if (!cancelled && frames.length > 0) {
              setFilmstrips((prev) => ({ ...prev, [matteKey]: frames }));
            }
          });
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [timeline.assets, timeline.referencedAssetIds]);

  // Dynamic lanes (like Instagram Edits): always keep primary video track, and only render
  // secondary lanes (hooks, captions, overlays, audio) that actually have clips.
  const visibleLanes = useMemo(() => {
    const lanes = timeline.tracks.filter(
      (l) => l.role === 'narrative' || l.clipIds.length > 0,
    );
    if (!lanes.some((l) => l.role === 'narrative')) {
      lanes.push({
        id: '__placeholder_narrative',
        name: 'Video',
        role: 'narrative',
        hidden: false,
        muted: false,
        clipIds: [],
      });
    }
    // Custom HTML elements live on graphic clips but are NOT text: they get
    // their own lane (Elementos) instead of sharing the Hooks/text lane.
    const elementClipIds = timeline.graphicClips.filter((c) => Boolean(c.html)).map((c) => c.id);
    if (elementClipIds.length > 0) {
      lanes.push({
        id: '__elements',
        name: 'Elementos',
        role: 'elements',
        hidden: false,
        muted: false,
        clipIds: elementClipIds,
      });
    }
    const order: Record<ParsedTrackLane['role'], number> = {
      graphics: 0,
      elements: 1,
      captions: 2,
      broll: 3,
      audio: 4,
      narrative: 5,
    };
    return [...lanes].sort((a, b) => order[a.role] - order[b.role]);
  }, [timeline.tracks, timeline.graphicClips]);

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
  const { subscribe: subscribeClock } = clock;
  useEffect(() => {
    return subscribeClock((sec) => {
      if (timecodeRef.current) {
        timecodeRef.current.textContent = formatTimecodeMs(sec);
      }
      const shift = `translate3d(${(-sec * pxPerSec).toFixed(2)}px, 0, 0)`;
      if (rulerTrackRef.current) rulerTrackRef.current.style.transform = shift;
      if (snapGuideRef.current) snapGuideRef.current.style.transform = shift;
      for (const el of laneTrackRefs.current.values()) {
        el.style.transform = shift;
      }
    });
  }, [subscribeClock, pxPerSec, visibleLanes.length]);

  const cancelPendingDrag = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pendingDragRef.current = null;
  };

  // CAPTURE-PHASE 2-finger pinch-to-zoom works everywhere on the timeline, INCLUDING over clips!
  const handleRootPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointersRef.current.size === 2) {
      cancelPendingDrag();
      setClipDrag(null);
      setTrimDrag(null);
      scrubRef.current = null;
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      pinchRef.current = { initialDist: Math.max(20, dist), initialPxPerSec: pxPerSec };
    }
  };

  const handleRootPointerMoveCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      const scale = dist / pinchRef.current.initialDist;
      const next = Math.min(
        MAX_PX_PER_SEC,
        Math.max(MIN_PX_PER_SEC, pinchRef.current.initialPxPerSec * scale),
      );
      setPxPerSec(next);
    }
  };

  const handleRootPointerUpCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
  };

  const handleTimelineWheel = (e: React.WheelEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setPxPerSec((prev) => Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, prev * factor)));
    }
  };

  const getLaneClips = (trackId: string): Array<{ id: string; startSec: number; endSec: number }> => {
    if (trackId === '__elements') {
      // Synthetic lane: custom HTML elements only (never plain text).
      return timeline.graphicClips
        .filter((c) => Boolean(c.html))
        .map((c) => ({ id: c.id, startSec: c.startSec, endSec: c.endSec }))
        .sort((a, b) => a.startSec - b.startSec);
    }
    const all = [
      ...timeline.narrativeClips,
      ...timeline.mediaOverlayClips,
      ...timeline.graphicClips.filter((c) => !c.html),
      ...timeline.captionClips,
      ...timeline.audioClips,
    ];
    return all
      .filter((c) => c.trackId === trackId)
      .map((c) => ({ id: c.id, startSec: c.startSec, endSec: c.endSec }))
      .sort((a, b) => a.startSec - b.startSec);
  };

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

  const resolveTargetTrackAtY = (clientY: number, clip: SelectedClipRef): string => {
    // Primary narrative clips stay locked on the bottom primary magnetic spine (reorder only, like Edits)
    if (clip.kind === 'narrative') {
      return clip.trackId;
    }

    const compatibleRoles = new Set<ParsedTrackLane['role']>(
      clip.kind === 'media'
        ? ['broll']
        : clip.kind === 'graphic'
          ? ['graphics', 'elements']
          : clip.kind === 'caption'
            ? ['captions']
            : ['audio'],
    );

    // 1. Check if pointer is inside an existing compatible secondary lane
    for (const lane of visibleLanes) {
      if (!compatibleRoles.has(lane.role) || lane.id.startsWith('__placeholder_')) continue;
      const rect = laneRowRefs.current.get(lane.id)?.getBoundingClientRect();
      if (rect && clientY >= rect.top && clientY <= rect.bottom) {
        return lane.id;
      }
    }

    // 2. Only create a new secondary lane when dragged deliberately (>28px) outside any compatible existing lane
    const ownRect = laneRowRefs.current.get(clip.trackId)?.getBoundingClientRect();
    if (ownRect && (clientY < ownRect.top - 28 || clientY > ownRect.bottom + 28)) {
      return clip.kind === 'media' ? '__new_overlay__' : '__new_track__';
    }

    return clip.trackId;
  };

  // Timeline single-finger scrubbing
  const handleScrubPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (activePointersRef.current.size >= 2 || timeline.totalDurationSec <= 0) return;
    clock.pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = { startX: e.clientX, startSec: clock.getCurrentSec(), moved: false };
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (activePointersRef.current.size >= 2 || !scrubRef.current) return;
    const dx = e.clientX - scrubRef.current.startX;
    if (Math.abs(dx) > 4) scrubRef.current.moved = true;
    clock.seek(scrubRef.current.startSec - dx / pxPerSec);
  };

  const handleScrubPointerUp = () => {
    const wasTap = scrubRef.current && !scrubRef.current.moved;
    scrubRef.current = null;
    if (wasTap && selectedClip) {
      onSelectClip(null);
    }
  };

  // Long-press drag for any clip (uses a unified fixed DragOverlay so it never clips under lanes)
  // Layout-bound overlays (split / presenter / collage cells) are locked: tap selects, never drags.
  const handleClipPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    clip: SelectedClipRef,
    assetId?: string,
  ) => {
    if (activePointersRef.current.size >= 2) return;
    e.stopPropagation();
    clock.pause();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();

    cancelPendingDrag();
    if (clip.kind === 'media') {
      const overlayMeta = timeline.mediaOverlayClips.find((c) => c.id === clip.id);
      if (overlayMeta && isLayoutBoundOverlay(overlayMeta.trackId, overlayMeta.pipLayout)) {
        pendingDragRef.current = { clip, assetId, startX: e.clientX, startY: e.clientY, rect };
        return;
      }
    }
    pendingDragRef.current = { clip, assetId, startX: e.clientX, startY: e.clientY, rect };

    longPressTimerRef.current = window.setTimeout(() => {
      const pending = pendingDragRef.current;
      if (!pending || activePointersRef.current.size >= 2) return;
      triggerHaptic(12);
      onSelectClip(pending.clip);
      setClipDrag({
        clip: pending.clip,
        assetId: pending.assetId,
        startX: pending.startX,
        startY: pending.startY,
        initialClockSec: clock.getCurrentSec(),
        pointerX: pending.startX,
        pointerY: pending.startY,
        offsetX: pending.startX - pending.rect.left,
        offsetY: pending.startY - pending.rect.top,
        widthPx: pending.rect.width,
        heightPx: pending.rect.height,
        currentStartSec: pending.clip.startSec,
        targetTrackId: pending.clip.trackId,
        snappedAnchorSec: null,
        active: true,
      });
    }, LONG_PRESS_DRAG_MS);
  };

  const handleClipPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (activePointersRef.current.size >= 2) return;

    if (pendingDragRef.current && !clipDrag?.active) {
      const dist = Math.hypot(
        e.clientX - pendingDragRef.current.startX,
        e.clientY - pendingDragRef.current.startY,
      );
      if (dist > 10) cancelPendingDrag();
      return;
    }

    if (!clipDrag?.active) return;
    e.stopPropagation();

    const computeDragPosition = (
      pointerX: number,
      pointerY: number,
      drag: ClipDragState,
    ) => {
      const dx = pointerX - drag.startX;
      const clockDeltaSec = clock.getCurrentSec() - drag.initialClockSec;
      const rawStart = Math.max(0, drag.clip.startSec + dx / pxPerSec + clockDeltaSec);
      const targetTrackId = resolveTargetTrackAtY(pointerY, drag.clip);
      const targetLane = visibleLanes.find((l) => l.id === targetTrackId);

      let finalStart = rawStart;
      let snappedAnchorSec: number | null = null;

      if (targetLane?.role === 'narrative') {
        const navClips = timeline.narrativeClips.filter((c) => c.id !== drag.clip.id);
        const cutPoints = [0, ...navClips.map((c) => c.endSec)];
        let bestCut = 0;
        let bestDist = Infinity;
        for (const cut of cutPoints) {
          const d = Math.abs(rawStart - cut);
          if (d < bestDist) {
            bestDist = d;
            bestCut = cut;
          }
        }
        finalStart = bestCut;
        snappedAnchorSec = bestCut;
      } else {
        const snapped = snapToAnchor(
          rawStart,
          drag.clip.durationSec,
          drag.clip.startSec,
          drag.clip.endSec,
        );
        snappedAnchorSec = snapped.anchorSec;
        finalStart = resolveNonOverlap(
          snapped.startSec,
          drag.clip.durationSec,
          targetTrackId,
          drag.clip.id,
        );
      }
      return { finalStart, targetTrackId, snappedAnchorSec };
    };

    const { finalStart, targetTrackId, snappedAnchorSec } = computeDragPosition(
      e.clientX,
      e.clientY,
      clipDrag,
    );

    if (snappedAnchorSec !== null && snappedAnchorSec !== clipDrag.snappedAnchorSec) {
      triggerHaptic(6);
    }

    setClipDrag((prev) =>
      prev
        ? {
            ...prev,
            pointerX: e.clientX,
            pointerY: e.clientY,
            currentStartSec: finalStart,
            targetTrackId,
            snappedAnchorSec,
          }
        : null,
    );
  };

  // Edge auto-scroll while dragging a clip near the left or right edge of the viewport
  const clipDragRef = useRef<ClipDragState | null>(null);
  clipDragRef.current = clipDrag;

  useEffect(() => {
    if (!clipDrag?.active) return;
    let rafId = 0;
    let lastTs = performance.now();
    const EDGE_ZONE_PX = 56;
    const MAX_SCROLL_SEC_PER_SEC = 5.5;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const drag = clipDragRef.current;
      if (!drag?.active) return;

      const vw = window.innerWidth;
      let velocity = 0;
      if (drag.pointerX < EDGE_ZONE_PX) {
        velocity = -((EDGE_ZONE_PX - drag.pointerX) / EDGE_ZONE_PX) * MAX_SCROLL_SEC_PER_SEC;
      } else if (drag.pointerX > vw - EDGE_ZONE_PX) {
        velocity =
          ((drag.pointerX - (vw - EDGE_ZONE_PX)) / EDGE_ZONE_PX) * MAX_SCROLL_SEC_PER_SEC;
      }

      if (velocity !== 0) {
        const cur = clock.getCurrentSec();
        const maxSec = Math.max(timeline.totalDurationSec + 1.5, 4);
        const nextSec = Math.min(maxSec, Math.max(0, cur + velocity * dt));
        if (Math.abs(nextSec - cur) > 0.0005) {
          clock.seek(nextSec);
          const dx = drag.pointerX - drag.startX;
          const rawStart = Math.max(
            0,
            drag.clip.startSec + dx / pxPerSec + (nextSec - drag.initialClockSec),
          );
          const targetLane = visibleLanes.find((l) => l.id === drag.targetTrackId);
          let nextStart = rawStart;
          if (targetLane?.role === 'narrative') {
            const navClips = timeline.narrativeClips.filter((c) => c.id !== drag.clip.id);
            const cutPoints = [0, ...navClips.map((c) => c.endSec)];
            let bestCut = 0;
            let bestDist = Infinity;
            for (const cut of cutPoints) {
              const d = Math.abs(rawStart - cut);
              if (d < bestDist) {
                bestDist = d;
                bestCut = cut;
              }
            }
            nextStart = bestCut;
          } else {
            nextStart = resolveNonOverlap(
              rawStart,
              drag.clip.durationSec,
              drag.targetTrackId,
              drag.clip.id,
            );
          }
          setClipDrag((prev) => (prev ? { ...prev, currentStartSec: nextStart } : null));
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [clipDrag?.active, clock, pxPerSec, timeline.totalDurationSec, timeline.narrativeClips, visibleLanes]);

  const handleClipPointerUp = (e: React.PointerEvent<HTMLElement>, clip: SelectedClipRef) => {
    e.stopPropagation();
    if (activePointersRef.current.size >= 2) return;

    const wasDragging = Boolean(clipDrag?.active);
    const finalDrag = clipDrag;
    cancelPendingDrag();
    setClipDrag(null);

    if (!wasDragging || !finalDrag) {
      onSelectClip(selectedClip?.id === clip.id ? null : clip);
      return;
    }

    // '__elements' is a synthetic view over graphic clips: it never becomes a
    // real track id — the clip keeps its underlying graphics track.
    const resolvedTrackId =
      finalDrag.targetTrackId === '__elements' ? clip.trackId : finalDrag.targetTrackId;
    const trackChanged = resolvedTrackId !== clip.trackId;
    const posChanged = Math.abs(finalDrag.currentStartSec - clip.startSec) >= 0.04;
    if (trackChanged || posChanged) {
      void onDispatchCommand({
        type: 'move_clip',
        clipId: clip.id,
        startSec: Number(finalDrag.currentStartSec.toFixed(2)),
        trackId: resolvedTrackId,
      });
    }
  };

  // Universal trim handles for ALL clip kinds (narrative, media, graphic, caption, audio)
  const handleTrimStart = (
    e: React.PointerEvent,
    clip: SelectedClipRef,
    edge: 'left' | 'right',
  ) => {
    if (activePointersRef.current.size >= 2) return;
    e.stopPropagation();
    cancelPendingDrag();
    clock.pause();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setTrimDrag({ clip, edge, startX: e.clientX, deltaSec: 0 });
  };

  const handleTrimMove = (e: React.PointerEvent) => {
    if (!trimDrag || activePointersRef.current.size >= 2) return;
    e.stopPropagation();
    const dx = e.clientX - trimDrag.startX;
    const rawDelta = dx / pxPerSec;

    let clampedDelta = rawDelta;
    if (trimDrag.edge === 'left') {
      const minDelta =
        trimDrag.clip.kind === 'narrative' || trimDrag.clip.kind === 'media'
          ? -(trimDrag.clip.sourceInSec ?? 0)
          : -trimDrag.clip.startSec;
      const maxDelta = trimDrag.clip.durationSec - 0.25;
      clampedDelta = Math.min(maxDelta, Math.max(minDelta, rawDelta));
    } else {
      const minDelta = -(trimDrag.clip.durationSec - 0.25);
      const isMediaBound =
        trimDrag.clip.kind === 'narrative' ||
        trimDrag.clip.kind === 'media' ||
        trimDrag.clip.kind === 'audio';
      const assetMax = trimDrag.clip.assetDurationSec ?? 0;
      const origOut =
        trimDrag.clip.sourceOutSec ?? (trimDrag.clip.sourceInSec ?? 0) + trimDrag.clip.durationSec;
      const speed = trimDrag.clip.speed ?? 1;
      const maxDelta =
        isMediaBound && assetMax > 0
          ? Math.max(0, (assetMax - origOut) / speed)
          : Infinity;
      clampedDelta = Math.min(maxDelta, Math.max(minDelta, rawDelta));
    }

    setTrimDrag((prev) => (prev ? { ...prev, deltaSec: clampedDelta } : null));
  };

  const handleTrimEnd = (e: React.PointerEvent) => {
    if (!trimDrag) return;
    e.stopPropagation();
    const finalDrag = trimDrag;
    setTrimDrag(null);
    if (Math.abs(finalDrag.deltaSec) < 0.04) return;

    const { clip, edge, deltaSec } = finalDrag;
    if (clip.kind === 'narrative' || clip.kind === 'media') {
      const origIn = clip.sourceInSec ?? 0;
      const origOut = clip.sourceOutSec ?? clip.durationSec;
      const nextSourceIn =
        edge === 'left' ? Math.max(0, Number((origIn + deltaSec).toFixed(2))) : origIn;
      const nextSourceOut =
        edge === 'right'
          ? Math.max(nextSourceIn + 0.25, Number((origOut + deltaSec).toFixed(2)))
          : origOut;
      const nextStartSec =
        clip.kind === 'media' && edge === 'left'
          ? Math.max(0, Number((clip.startSec + deltaSec).toFixed(2)))
          : undefined;

      void onDispatchCommand({
        type: 'trim_clip',
        clipId: clip.id,
        sourceInSec: nextSourceIn,
        sourceOutSec: nextSourceOut,
        startSec: nextStartSec,
      });
    } else {
      const nextStartSec =
        edge === 'left' ? Math.max(0, Number((clip.startSec + deltaSec).toFixed(2))) : clip.startSec;
      const nextDurationSec = Math.max(
        0.25,
        Number((edge === 'left' ? clip.durationSec - deltaSec : clip.durationSec + deltaSec).toFixed(2)),
      );
      void onDispatchCommand({
        type: 'trim_clip',
        clipId: clip.id,
        startSec: nextStartSec,
        durationSec: nextDurationSec,
      });
    }
  };

  const getVisualGeometry = (clip: SelectedClipRef) => {
    const isDragging = Boolean(clipDrag?.active && clipDrag.clip.id === clip.id);
    const isTrimming = Boolean(trimDrag?.clip.id === clip.id);

    let startSec = clip.startSec;
    let durationSec = clip.durationSec;

    if (isTrimming && trimDrag) {
      if (trimDrag.edge === 'left') {
        startSec = Math.max(0, clip.startSec + trimDrag.deltaSec);
        durationSec = Math.max(0.25, clip.durationSec - trimDrag.deltaSec);
      } else {
        durationSec = Math.max(0.25, clip.durationSec + trimDrag.deltaSec);
      }
    }
    return { startSec, durationSec, isDragging, isTrimming };
  };

  // Unified drop preview ghost across ALL lanes (primary narrative + secondary lanes)
  const renderDropGhost = (lane: ParsedTrackLane, heightClass: string, radiusClass: string) => {
    if (!clipDrag?.active || clipDrag.targetTrackId !== lane.id) return null;

    const ghostWidth = Math.max(36, clipDrag.clip.durationSec * pxPerSec - 3);
    return (
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute top-0 z-20 border-2 border-dashed border-[#fce588] bg-[#fce588]/20 transition-[left,width,opacity,transform] duration-150 ease-[var(--ease-out)] [@starting-style]:scale-[0.96] [@starting-style]:opacity-0',
          heightClass,
          radiusClass,
        )}
        style={{
          left: `${clipDrag.currentStartSec * pxPerSec}px`,
          width: `${ghostWidth}px`,
        }}
      />
    );
  };

  // Unified Floating DragOverlay (position: fixed, z-50) so dragged clips glide above EVERY lane cleanly
  const renderFloatingDragOverlay = () => {
    if (!clipDrag?.active) return null;
    const { clip, assetId, pointerX, pointerY, offsetX, offsetY, widthPx, heightPx } = clipDrag;
    const frames = assetId ? filmstrips[assetId] : undefined;
    const fallbackThumb = assetId ? assetThumbnails[assetId] : undefined;
    const tileCount = Math.max(1, Math.ceil(widthPx / 38));

    const kindStyles =
      clip.kind === 'graphic'
        ? 'rounded-[5px] bg-[var(--track-hook)] text-[#0b0b0e] font-bold px-2.5'
        : clip.kind === 'caption'
          ? 'rounded-[5px] bg-[var(--track-caption)] text-white font-bold px-2.5'
          : clip.kind === 'audio'
            ? 'rounded-[5px] bg-[var(--track-audio)] text-white font-bold px-2.5'
            : 'rounded-[3px] bg-secondary text-foreground';

    const willCreateLane =
      clipDrag.targetTrackId === '__new_track__' || clipDrag.targetTrackId === '__new_overlay__';

    return (
      <div
        aria-hidden
        className="pointer-events-none fixed left-0 top-0 z-50 transition-opacity duration-150 ease-[var(--ease-out)] [@starting-style]:opacity-0"
        style={{
          transform: `translate3d(${(pointerX - offsetX).toFixed(1)}px, ${(pointerY - offsetY).toFixed(1)}px, 0) scale(1.04)`,
          opacity: 0.94,
        }}
      >
        {willCreateLane ? (
          <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-[#fce588] px-2 py-0.5 text-[10px] font-bold text-[#0b0b0e] shadow-md transition-[opacity,transform] duration-150 ease-[var(--ease-out)] [@starting-style]:scale-95 [@starting-style]:opacity-0">
            <Plus className="size-2.5" weight="bold" />
            <span>Nueva línea</span>
          </div>
        ) : null}
        <div
          className={cn(
            'flex items-center overflow-hidden shadow-2xl ring-2 ring-[#fce588]',
            kindStyles,
          )}
          style={{
            width: `${widthPx}px`,
            height: `${heightPx}px`,
          }}
        >
          {(clip.kind === 'narrative' || clip.kind === 'media') && frames && frames.length > 0 ? (
            <div className="flex h-full w-full divide-x divide-black/25">
              {Array.from({ length: tileCount }).map((_, tIdx) => {
                const src = frames[Math.floor((tIdx / tileCount) * frames.length)] ?? frames[0]!;
                return (
                  <img key={tIdx} src={src} alt="" className="h-full min-w-0 flex-1 object-cover" />
                );
              })}
            </div>
          ) : (clip.kind === 'narrative' || clip.kind === 'media') && fallbackThumb ? (
            <div className="flex h-full w-full divide-x divide-black/25">
              {Array.from({ length: tileCount }).map((_, tIdx) => (
                <img
                  key={tIdx}
                  src={fallbackThumb}
                  alt=""
                  className="h-full min-w-0 flex-1 object-cover"
                />
              ))}
            </div>
          ) : (
            <span className="truncate text-[11px]">{clip.label}</span>
          )}
        </div>
      </div>
    );
  };

  const renderTrimHandles = (clipRef: SelectedClipRef, isSelected: boolean, isDragging: boolean) => {
    if (!isSelected || isDragging) return null;
    if (clipRef.kind === 'media') {
      const overlayMeta = timeline.mediaOverlayClips.find((c) => c.id === clipRef.id);
      if (overlayMeta && isLayoutBoundOverlay(overlayMeta.trackId, overlayMeta.pipLayout)) return null;
    }
    return (
      <>
        <div
          onPointerDown={(e) => handleTrimStart(e, clipRef, 'left')}
          onPointerMove={handleTrimMove}
          onPointerUp={handleTrimEnd}
          onPointerCancel={handleTrimEnd}
          className="absolute bottom-0 left-0 top-0 z-20 flex w-3.5 origin-left cursor-ew-resize items-center justify-center bg-[#fce588] transition-[transform,opacity] duration-150 ease-[var(--ease-out)] [@starting-style]:scale-x-75 [@starting-style]:opacity-0"
        >
          <span className="h-3.5 w-[2px] rounded-full bg-[#0b0b0e]" />
        </div>
        <div
          onPointerDown={(e) => handleTrimStart(e, clipRef, 'right')}
          onPointerMove={handleTrimMove}
          onPointerUp={handleTrimEnd}
          onPointerCancel={handleTrimEnd}
          className="absolute bottom-0 right-0 top-0 z-20 flex w-3.5 origin-right cursor-ew-resize items-center justify-center bg-[#fce588] transition-[transform,opacity] duration-150 ease-[var(--ease-out)] [@starting-style]:scale-x-75 [@starting-style]:opacity-0"
        >
          <span className="h-3.5 w-[2px] rounded-full bg-[#0b0b0e]" />
        </div>
      </>
    );
  };

  // Ruler ticks computed from totalDuration + zoom level
  const rulerStepSec = getRulerStepSec(pxPerSec);
  const rulerEndSec = Math.max(12, Math.ceil(timeline.totalDurationSec + 8));
  const rulerTicks = useMemo(() => {
    const ticks: Array<{ sec: number; major: boolean }> = [];
    const halfStep = rulerStepSec / 2;
    for (let s = 0; s <= rulerEndSec; s = Number((s + halfStep).toFixed(3))) {
      const isMajor =
        Math.abs(s % rulerStepSec) < 0.001 || Math.abs((s % rulerStepSec) - rulerStepSec) < 0.001;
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
      onPointerDownCapture={handleRootPointerDownCapture}
      onPointerMoveCapture={handleRootPointerMoveCapture}
      onPointerUpCapture={handleRootPointerUpCapture}
      onPointerCancelCapture={handleRootPointerUpCapture}
      onWheel={handleTimelineWheel}
      className="relative flex w-full shrink-0 flex-col touch-none select-none"
    >
      {/* Row 1: Play | Scrollable Time Ruler (with centered 00:00 / 00:30) | Undo Redo */}
      <div className="relative flex h-12 w-full shrink-0 items-center bg-background">
        <div
          onPointerDown={handleScrubPointerDown}
          onPointerMove={handleScrubPointerMove}
          onPointerUp={handleScrubPointerUp}
          onPointerCancel={handleScrubPointerUp}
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

        {/* Left Play button */}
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
          <span
            ref={timecodeRef}
            className="font-mono text-[12px] font-semibold tabular-nums text-foreground"
          >
            {formatTimecodeMs(0)}
          </span>
          <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
            {formatTimecodeMs(timeline.totalDurationSec)}
          </span>
        </div>

        {/* Right Undo / Redo buttons with proper U-turn icons */}
        <div className="relative z-10 ml-auto flex h-full items-center gap-1.5 bg-gradient-to-l from-background via-background to-transparent pl-6 pr-4">
          <button
            type="button"
            aria-label="Deshacer"
            disabled={!canUndo}
            onClick={onUndo}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <ArrowUUpLeft className="size-4.5" weight="bold" />
          </button>
          <button
            type="button"
            aria-label="Rehacer"
            disabled={!canRedo}
            onClick={onRedo}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <ArrowUUpRight className="size-4.5" weight="bold" />
          </button>
        </div>
      </div>

      {/* Dynamic Multi-Track Timeline Area */}
      <section
        onPointerDown={handleScrubPointerDown}
        onPointerMove={handleScrubPointerMove}
        onPointerUp={handleScrubPointerUp}
        onPointerCancel={handleScrubPointerUp}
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

        <div className="flex max-h-[252px] flex-col gap-[2px] overflow-y-auto overflow-x-hidden bg-background">
          {visibleLanes.map((lane) => {
            const isDropTarget =
              clipDrag?.active &&
              clipDrag.targetTrackId === lane.id &&
              clipDrag.clip.trackId !== lane.id;

            // --- PRIMARY VIDEO FILMSTRIP LANE ---
            if (lane.role === 'narrative') {
              const clips = timeline.narrativeClips.filter((c) => c.trackId === lane.id);
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn(
                    'relative h-[62px] w-full shrink-0 bg-card',
                    isDropTarget && 'bg-ai-surface/40',
                  )}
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
                      className="absolute left-1/2 top-[3px] flex h-[56px] items-center will-change-transform"
                    >
                      {renderDropGhost(lane, 'h-[56px]', 'rounded-[2px]')}
                      {clips.map((clip, idx) => {
                        const asset = timeline.assets[clip.assetId];
                        const isCutout = Boolean(clip.personMatte && asset?.matteUrl);
                        const frames = isCutout
                          ? (filmstrips[`${clip.assetId}::matte`] ?? filmstrips[clip.assetId])
                          : filmstrips[clip.assetId];
                        const fallbackThumb = assetThumbnails[clip.assetId] ?? null;
                        const label = asset?.label ?? `Clip ${idx + 1}`;
                        const isSelected = selectedClip?.id === clip.id;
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
                          assetDurationSec: asset?.durationSec,
                          speed: clip.speed,
                          muted: clip.muted,
                        };
                        const { startSec, durationSec, isDragging, isTrimming } =
                          getVisualGeometry(clipRef);
                        const widthPx = Math.max(40, durationSec * pxPerSec - 3);
                        const tileCount = Math.max(1, Math.ceil(widthPx / 42));

                        // Smoothly shift clips right to open space for the drop ghost when reordering/inserting into narrative
                        const shiftRightPx =
                          clipDrag?.active &&
                          clipDrag.targetTrackId === lane.id &&
                          clipDrag.clip.id !== clip.id &&
                          clip.startSec >= clipDrag.currentStartSec - 0.01
                            ? Math.max(36, clipDrag.clip.durationSec * pxPerSec)
                            : 0;

                        // Check if there's a next clip to render a transition node between them
                        const hasNext = idx < clips.length - 1;
                        const activeTransition = hasNext
                          ? timeline.transitions.find((t) => Math.abs(t.atSec - clip.endSec) < 0.15)
                          : undefined;

                        return (
                          <div key={clip.id}>
                            <div
                              role="button"
                              tabIndex={0}
                              onPointerDown={(e) => handleClipPointerDown(e, clipRef, clip.assetId)}
                              onPointerMove={handleClipPointerMove}
                              onPointerUp={(e) => handleClipPointerUp(e, clipRef)}
                              onPointerCancel={(e) => handleClipPointerUp(e, clipRef)}
                              className={cn(
                                'absolute top-0 flex h-[56px] overflow-hidden rounded-[2px] bg-secondary cursor-pointer',
                                !isTrimming &&
                                  'transition-[left,width,opacity,transform] duration-200 ease-[var(--ease-out)]',
                                isSelected && !isDragging ? 'z-10 ring-2 ring-[#fce588]' : '',
                                isDragging && 'opacity-25',
                              )}
                              style={{
                                left: `${startSec * pxPerSec}px`,
                                width: `${widthPx}px`,
                                transform:
                                  shiftRightPx > 0
                                    ? `translate3d(${shiftRightPx}px, 0, 0)`
                                    : undefined,
                                ...(isCutout
                                  ? {
                                      backgroundImage:
                                        'conic-gradient(#34343c 90deg, #1f1f25 90deg 180deg, #34343c 180deg 270deg, #1f1f25 270deg)',
                                      backgroundSize: '12px 12px',
                                    }
                                  : {}),
                              }}
                            >
                              {frames && frames.length > 0 ? (
                                <div className="pointer-events-none flex h-full w-full divide-x divide-black/25">
                                  {Array.from({ length: tileCount }).map((_, tIdx) => {
                                    const frameSrc =
                                      frames[Math.floor((tIdx / tileCount) * frames.length)] ??
                                      frames[0]!;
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

                              {clip.speed !== 1 ? (
                                <span className="pointer-events-none absolute bottom-1 left-1.5 rounded bg-black/70 px-1 py-0.5 text-[9px] font-bold text-white">
                                  {clip.speed}x
                                </span>
                              ) : null}

                              {renderTrimHandles(clipRef, isSelected, isDragging)}
                            </div>

                            {/* Transition Node between consecutive clips */}
                            {hasNext && !isDragging ? (
                              <button
                                type="button"
                                aria-label="Editar transición"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={() => onSelectTransition(clip.endSec)}
                                style={{ left: `${clip.endSec * pxPerSec}px` }}
                                className={cn(
                                  'absolute top-1/2 z-20 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[4px] border shadow-sm transition-transform active:scale-[0.9] cursor-pointer',
                                  activeTransition
                                    ? 'border-ai bg-ai text-white'
                                    : 'border-border bg-popover/95 text-foreground/80',
                                )}
                              >
                                <Sparkle
                                  className="size-3"
                                  weight={activeTransition ? 'fill' : 'bold'}
                                />
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Fixed "+" Button pinned to the bottom-right corner of the video track (5 · Editor@2x.png) */}
                  <button
                    type="button"
                    aria-label="Añadir clip"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={onAddClip}
                    className="absolute right-3 top-1/2 z-25 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-[10px] bg-primary text-primary-foreground shadow-lg transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
                  >
                    <Plus className="size-4.5" weight="bold" />
                  </button>
                </div>
              );
            }

            // --- AUDIO / MUSIC LANE ---
            if (lane.role === 'audio') {
              const clips = timeline.audioClips.filter((c) => c.trackId === lane.id);
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn(
                    'relative h-[40px] w-full shrink-0 bg-card',
                    isDropTarget && 'bg-ai-surface/40',
                  )}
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
                  <div
                    className={cn('relative h-full w-full overflow-hidden', lane.muted && 'opacity-35')}
                  >
                    <div
                      ref={setLaneTrackRef(lane.id)}
                      className="absolute left-1/2 top-1 h-8 will-change-transform"
                    >
                      {renderDropGhost(lane, 'h-8', 'rounded-[5px]')}
                      {clips.map((clip) => {
                        const isSelected = selectedClip?.id === clip.id;
                        const clipRef: SelectedClipRef = {
                          id: clip.id,
                          kind: 'audio',
                          trackId: clip.trackId,
                          label: clip.label,
                          startSec: clip.startSec,
                          endSec: clip.endSec,
                          durationSec: clip.durationSec,
                          sourceInSec: clip.sourceInSec,
                          assetDurationSec: timeline.assets[clip.assetId]?.durationSec,
                          muted: clip.muted,
                        };
                        const { startSec, durationSec, isDragging, isTrimming } =
                          getVisualGeometry(clipRef);
                        const widthPx = Math.max(52, durationSec * pxPerSec - 3);
                        const barCount = Math.max(8, Math.floor(widthPx / 5));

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
                              'absolute top-0 flex h-8 flex-col justify-between overflow-hidden rounded-[5px] bg-[var(--track-audio)] px-2 pt-0.5 text-left text-white cursor-pointer',
                              !isTrimming &&
                                'transition-[left,width,opacity] duration-200 ease-[var(--ease-out)]',
                              isSelected && !isDragging && 'z-10 ring-2 ring-[#fce588]',
                              isDragging && 'opacity-25',
                            )}
                            style={{
                              left: `${startSec * pxPerSec}px`,
                              width: `${widthPx}px`,
                            }}
                          >
                            <div className={cn('flex items-center gap-1 truncate', isSelected && 'px-2')}>
                              <span className="truncate text-[11px] font-bold leading-tight">
                                {clip.label}
                              </span>
                            </div>
                            <div className="flex h-3 w-full items-end gap-[2px] opacity-75">
                              {Array.from({ length: barCount }).map((_, i) => (
                                <span
                                  key={i}
                                  className="w-[2.5px] shrink-0 rounded-t-[1px] bg-white/85"
                                  style={{ height: `${WAVEFORM_BARS[i % WAVEFORM_BARS.length]}%` }}
                                />
                              ))}
                            </div>
                            {renderTrimHandles(clipRef, isSelected, isDragging)}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            // --- OVERLAY / B-ROLL VIDEO LANE (Real Filmstrip + Mute & Visibility controls) ---
            if (lane.role === 'broll') {
              const clips = timeline.mediaOverlayClips.filter((c) => c.trackId === lane.id);
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn(
                    'relative h-[50px] w-full shrink-0 origin-bottom bg-card transition-[opacity,transform,background-color] duration-200 ease-[var(--ease-out)] [@starting-style]:scale-y-95 [@starting-style]:opacity-0',
                    isDropTarget && 'bg-ai-surface/40',
                  )}
                >
                  <div className="absolute inset-y-0 left-0 z-20 flex w-20 items-center justify-center gap-2.5 bg-card text-muted-foreground">
                    <button
                      type="button"
                      aria-label={lane.muted ? 'Activar audio overlay' : 'Silenciar overlay'}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() =>
                        !lane.id.startsWith('__placeholder_') &&
                        void onDispatchCommand({
                          type: 'toggle_track_mute',
                          trackId: lane.id,
                          muted: !lane.muted,
                        })
                      }
                      className="hover:text-foreground cursor-pointer"
                    >
                      {lane.muted ? (
                        <SpeakerSlash className="size-4 opacity-50" />
                      ) : (
                        <Volume2 className="size-4" />
                      )}
                    </button>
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
                      className="hover:text-foreground cursor-pointer"
                    >
                      {lane.hidden ? (
                        <EyeSlash className="size-4 opacity-50" />
                      ) : (
                        <Eye className="size-4" />
                      )}
                    </button>
                  </div>
                  <div
                    className={cn('relative h-full w-full overflow-hidden', lane.hidden && 'opacity-35')}
                  >
                    <div
                      ref={setLaneTrackRef(lane.id)}
                      className="absolute left-1/2 top-[3px] h-[44px] will-change-transform"
                    >
                      {renderDropGhost(lane, 'h-[44px]', 'rounded-[3px]')}
                      {clips.map((clip, idx) => {
                        const asset = timeline.assets[clip.assetId];
                        const isCutout = Boolean(clip.personMatte && asset?.matteUrl);
                        const frames = isCutout
                          ? (filmstrips[`${clip.assetId}::matte`] ?? filmstrips[clip.assetId])
                          : filmstrips[clip.assetId];
                        const fallbackThumb = assetThumbnails[clip.assetId] ?? null;
                        const label = clip.slot?.empty
                          ? `Falta: ${clip.slot.label}`
                          : (asset?.label ?? `Overlay ${idx + 1}`);
                        const isSelected = selectedClip?.id === clip.id;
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
                          assetDurationSec: asset?.durationSec,
                          muted: clip.muted,
                        };
                        const { startSec, durationSec, isDragging, isTrimming } =
                          getVisualGeometry(clipRef);
                        const widthPx = Math.max(44, durationSec * pxPerSec - 3);
                        const tileCount = Math.max(1, Math.ceil(widthPx / 34));
                        const isLocked = isLayoutBoundOverlay(clip.trackId, clip.pipLayout);

                        return (
                          <div
                            key={clip.id}
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => handleClipPointerDown(e, clipRef, clip.assetId)}
                            onPointerMove={handleClipPointerMove}
                            onPointerUp={(e) => handleClipPointerUp(e, clipRef)}
                            onPointerCancel={(e) => handleClipPointerUp(e, clipRef)}
                            className={cn(
                              'absolute top-0 flex h-[44px] items-center overflow-hidden rounded-[3px] bg-secondary cursor-pointer',
                              !isTrimming &&
                                'transition-[left,width,opacity] duration-200 ease-[var(--ease-out)]',
                              isSelected && !isDragging ? 'z-10 ring-2 ring-[#fce588]' : '',
                              isDragging && 'opacity-25',
                            )}
                            style={{
                              left: `${startSec * pxPerSec}px`,
                              width: `${widthPx}px`,
                              ...(isCutout
                                ? {
                                    backgroundImage:
                                      'conic-gradient(#34343c 90deg, #1f1f25 90deg 180deg, #34343c 180deg 270deg, #1f1f25 270deg)',
                                    backgroundSize: '12px 12px',
                                  }
                                : {}),
                            }}
                          >
                            {frames && frames.length > 0 ? (
                              <div className="pointer-events-none flex h-full w-full divide-x divide-black/25">
                                {Array.from({ length: tileCount }).map((_, tIdx) => {
                                  const frameSrc =
                                    frames[Math.floor((tIdx / tileCount) * frames.length)] ??
                                    frames[0]!;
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
                              <span className="truncate px-2 text-[11px] font-semibold text-foreground/80">
                                {label}
                              </span>
                            )}
                            {isLocked ? (
                              <span
                                aria-label="Clip bloqueado por el layout"
                                className="pointer-events-none absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-white ring-1 ring-white/25"
                              >
                                <LockSimple className="size-2.5" weight="bold" />
                              </span>
                            ) : null}
                            {clip.slot?.empty ||
                            timeline.mediaOverlayClips.some(
                              (s) => s.slot?.empty && s.slot?.parentClipId === clip.id,
                            ) ? (
                              <span
                                aria-label={
                                  clip.slot?.empty
                                    ? `Falta recurso: ${clip.slot.label}`
                                    : 'Este clip tiene recursos por añadir'
                                }
                                className="pointer-events-none absolute top-1 left-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#FFE45C] text-black ring-1 ring-black/30"
                              >
                                <WarningCircle className="size-3" weight="fill" />
                              </span>
                            ) : null}
                            {renderTrimHandles(clipRef, isSelected, isDragging)}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            // --- CAPTIONS LANE ---
            if (lane.role === 'captions') {
              const clips = timeline.captionClips.filter((c) => c.trackId === lane.id);
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn(
                    'relative h-[38px] w-full shrink-0 bg-card',
                    isDropTarget && 'bg-ai-surface/40',
                  )}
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
                    {lane.hidden ? (
                      <EyeSlash className="size-4 opacity-50" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                  <div
                    className={cn('relative h-full w-full overflow-hidden', lane.hidden && 'opacity-35')}
                  >
                    <div
                      ref={setLaneTrackRef(lane.id)}
                      className="absolute left-1/2 top-1 h-[30px] will-change-transform"
                    >
                      {renderDropGhost(lane, 'h-[30px]', 'rounded-[5px]')}
                      {clips.map((clip) => {
                        const isSelected = selectedClip?.id === clip.id;
                        const clipRef: SelectedClipRef = {
                          id: clip.id,
                          kind: 'caption',
                          trackId: clip.trackId,
                          label: clip.text,
                          startSec: clip.startSec,
                          endSec: clip.endSec,
                          durationSec: clip.durationSec,
                        };
                        const { startSec, durationSec, isDragging, isTrimming } =
                          getVisualGeometry(clipRef);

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
                              'absolute top-0 flex h-[30px] items-center overflow-hidden rounded-[5px] bg-[var(--track-caption)] px-2.5 text-[11px] font-bold text-white cursor-pointer',
                              !isTrimming &&
                                'transition-[left,width,opacity] duration-200 ease-[var(--ease-out)]',
                              isSelected && !isDragging && 'z-10 ring-2 ring-[#fce588]',
                              isDragging && 'opacity-25',
                            )}
                            style={{
                              left: `${startSec * pxPerSec}px`,
                              width: `${Math.max(36, durationSec * pxPerSec - 3)}px`,
                            }}
                          >
                            <span className={cn('truncate', isSelected && 'px-2.5')}>{clip.text}</span>
                            {renderTrimHandles(clipRef, isSelected, isDragging)}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            // --- ELEMENTOS LANE (custom HTML elements: stickers, bubbles, arrows) ---
            // Synthetic lane: never text. Visibility follows the graphics tracks.
            if (lane.role === 'elements') {
              const elementClips = timeline.graphicClips.filter((c) => Boolean(c.html));
              return (
                <div
                  key={lane.id}
                  ref={setLaneRowRef(lane.id)}
                  className={cn(
                    'relative h-[38px] w-full shrink-0 bg-card',
                    isDropTarget && 'bg-ai-surface/40',
                  )}
                >
                  <div className="absolute inset-y-0 left-0 z-20 flex w-14 items-center justify-center bg-card text-muted-foreground">
                    <Sticker className="size-4" weight="bold" aria-label="Elementos" />
                  </div>
                  <div className="relative h-full w-full overflow-hidden">
                    <div
                      ref={setLaneTrackRef(lane.id)}
                      className="absolute left-1/2 top-1 h-[30px] will-change-transform"
                    >
                      {renderDropGhost(lane, 'h-[30px]', 'rounded-[5px]')}
                      {elementClips.map((clip) => {
                        const isSelected = selectedClip?.id === clip.id;
                        const clipRef: SelectedClipRef = {
                          id: clip.id,
                          kind: 'graphic',
                          trackId: clip.trackId,
                          label: 'Elemento',
                          startSec: clip.startSec,
                          endSec: clip.endSec,
                          durationSec: clip.durationSec,
                        };
                        const { startSec, durationSec, isDragging, isTrimming } =
                          getVisualGeometry(clipRef);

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
                              'absolute top-0 flex h-[30px] items-center overflow-hidden rounded-[5px] border border-dashed border-ai bg-ai-surface px-2.5 text-[11px] font-bold text-ai cursor-pointer',
                              !isTrimming &&
                                'transition-[left,width,opacity] duration-200 ease-[var(--ease-out)]',
                              isSelected && !isDragging && 'z-10 ring-2 ring-[#fce588]',
                              isDragging && 'opacity-25',
                            )}
                            style={{
                              left: `${startSec * pxPerSec}px`,
                              width: `${Math.max(44, durationSec * pxPerSec - 3)}px`,
                            }}
                          >
                            <span className={cn('truncate', isSelected && 'px-2.5')}>Elemento</span>
                            {renderTrimHandles(clipRef, isSelected, isDragging)}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            // --- HOOKS / GRAPHICS LANE (plain text only; html lives in Elementos) ---
            const clips = timeline.graphicClips.filter((c) => c.trackId === lane.id && !c.html);
            return (
              <div
                key={lane.id}
                ref={setLaneRowRef(lane.id)}
                className={cn(
                  'relative h-[38px] w-full shrink-0 bg-card',
                  isDropTarget && 'bg-ai-surface/40',
                )}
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
                  {lane.hidden ? (
                    <EyeSlash className="size-4 opacity-50" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
                <div
                  className={cn('relative h-full w-full overflow-hidden', lane.hidden && 'opacity-35')}
                >
                  <div
                    ref={setLaneTrackRef(lane.id)}
                    className="absolute left-1/2 top-1 h-[30px] will-change-transform"
                  >
                    {renderDropGhost(lane, 'h-[30px]', 'rounded-[5px]')}
                    {clips.map((clip) => {
                      const isSelected = selectedClip?.id === clip.id;
                      const clipRef: SelectedClipRef = {
                        id: clip.id,
                        kind: 'graphic',
                        trackId: clip.trackId,
                        label: clip.text || 'Hook',
                        startSec: clip.startSec,
                        endSec: clip.endSec,
                        durationSec: clip.durationSec,
                      };
                      const { startSec, durationSec, isDragging, isTrimming } =
                        getVisualGeometry(clipRef);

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
                            'absolute top-0 flex h-[30px] items-center overflow-hidden rounded-[5px] bg-[var(--track-hook)] px-2.5 text-[11px] font-bold text-[#0b0b0e] cursor-pointer',
                            !isTrimming &&
                              'transition-[left,width,opacity] duration-200 ease-[var(--ease-out)]',
                            isSelected && !isDragging && 'z-10 ring-2 ring-[#fce588]',
                            isDragging && 'opacity-25',
                          )}
                          style={{
                            left: `${startSec * pxPerSec}px`,
                            width: `${Math.max(44, durationSec * pxPerSec - 3)}px`,
                          }}
                        >
                          <span className={cn('truncate', isSelected && 'px-2.5')}>{clip.text}</span>
                          {renderTrimHandles(clipRef, isSelected, isDragging)}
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

      {/* Unified Floating DragOverlay rendered above all timeline tracks */}
      {renderFloatingDragOverlay()}
    </div>
  );
}
