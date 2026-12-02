import type { ManualEditorCommand } from '@kora/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackClock } from '@/hooks/use-playback-clock';
import { cn } from '@/lib/utils';
import { evaluatePlaybackFrame, type ParsedTimeline } from './document-parser';
import type { SelectedClipRef } from './editor-timeline';
import {
  type CanvasElementBound,
  computeCanvasElementBounds,
  type DraftHookPreview,
  type LiveCanvasTransform,
  PREVIEW_HEIGHT,
  PREVIEW_WIDTH,
  WebCodecsPreviewEngine,
} from './webcodecs-engine';

export type { DraftHookPreview };

export interface PreviewPlayerProps {
  timeline: ParsedTimeline;
  clock: PlaybackClock;
  hasClips: boolean;
  selectedClip: SelectedClipRef | null;
  onSelectClip: (clip: SelectedClipRef | null) => void;
  onOpenClipEdit?: (kind: 'graphic' | 'caption') => void;
  onDispatchCommand: (cmd: ManualEditorCommand) => Promise<void>;
  draftHook?: DraftHookPreview | null;
  engineRef?: React.MutableRefObject<WebCodecsPreviewEngine | null>;
  onTogglePlay: () => void;
}

interface GestureSession {
  mode: 'pending' | 'drag' | 'pinch';
  pointerId: number;
  startX: number;
  startY: number;
  target: CanvasElementBound;
  /** Initial persisted values before gesture */
  baseX: number;
  baseY: number;
  baseScale: number;
  baseW: number;
  baseH: number;
  baseRot: number;
  /** Pinch baseline */
  pinchStartDist: number;
  pinchStartAngle: number;
  pinchStartMidX: number;
  pinchStartMidY: number;
  /** Latest computed live transform */
  latest: LiveCanvasTransform | null;
  wasAlreadySelected: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function snapAngle(deg: number): { value: number; snapped: boolean } {
  const targets = [0, 90, -90, 180, -180];
  for (const t of targets) {
    if (Math.abs(deg - t) <= 3.5) {
      return { value: t, snapped: true };
    }
  }
  return { value: Math.round(deg), snapped: false };
}

function toSelectedClipRef(target: CanvasElementBound): SelectedClipRef {
  const labels: Record<CanvasElementBound['kind'], string> = {
    narrative: 'Clip',
    media: 'Overlay',
    graphic: 'Texto',
    caption: 'Subtítulo',
  };
  return {
    id: target.clipId,
    kind: target.kind,
    trackId: target.trackId,
    label: labels[target.kind],
    startSec: target.startSec,
    endSec: target.endSec,
    durationSec: Math.max(0.1, target.endSec - target.startSec),
    muted: target.muted,
  };
}

function hitTestCanvasElement(
  bounds: CanvasElementBound[],
  nx: number,
  ny: number,
): CanvasElementBound | null {
  // Check top-most first (caption -> graphic -> media -> narrative)
  for (let i = bounds.length - 1; i >= 0; i--) {
    const b = bounds[i]!;
    const dx = nx - b.cx;
    const dy = ny - b.cy;
    const rad = (-b.rotation * Math.PI) / 180;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    const pad = b.kind === 'narrative' ? 0 : 0.035;
    if (Math.abs(lx) <= b.w / 2 + pad && Math.abs(ly) <= b.h / 2 + pad) {
      return b;
    }
  }
  return null;
}

export function PreviewPlayer({
  timeline,
  clock,
  hasClips,
  selectedClip,
  onSelectClip,
  onOpenClipEdit,
  onDispatchCommand,
  draftHook,
  engineRef: externalEngineRef,
  onTogglePlay,
}: PreviewPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const selectionBoxRef = useRef<HTMLDivElement | null>(null);
  const internalEngineRef = useRef<WebCodecsPreviewEngine | null>(null);

  const latestTimelineRef = useRef(timeline);
  latestTimelineRef.current = timeline;
  const latestSelectedRef = useRef(selectedClip);
  latestSelectedRef.current = selectedClip;
  const liveOverrideRef = useRef<LiveCanvasTransform | null>(null);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<GestureSession | null>(null);
  const prevSnapRef = useRef<{ x: boolean; y: boolean; rot: boolean }>({
    x: false,
    y: false,
    rot: false,
  });

  const [hudState, setHudState] = useState<{
    active: boolean;
    rotation: number;
    scale: number;
    snapX: boolean;
    snapY: boolean;
  }>({ active: false, rotation: 0, scale: 1, snapX: false, snapY: false });

  const { subscribe } = clock;

  const syncSelectionBoxDOM = useCallback((sec: number) => {
    const boxEl = selectionBoxRef.current;
    if (!boxEl) return;
    const sel = latestSelectedRef.current;
    if (!sel || sel.kind === 'audio') {
      boxEl.style.opacity = '0';
      return;
    }
    const frame = evaluatePlaybackFrame(latestTimelineRef.current, sec);
    const bounds = computeCanvasElementBounds(frame, liveOverrideRef.current);
    const match = bounds.find((b) => b.kind === sel.kind && b.clipId === sel.id);
    if (!match) {
      boxEl.style.opacity = '0';
      return;
    }

    const clampedW = clamp(match.w, 0.12, 1);
    const clampedH = clamp(match.h, 0.06, 1);
    const leftPct = (match.cx - clampedW / 2) * 100;
    const topPct = (match.cy - clampedH / 2) * 100;
    boxEl.style.opacity = '1';
    boxEl.style.left = `${leftPct}%`;
    boxEl.style.top = `${topPct}%`;
    boxEl.style.width = `${clampedW * 100}%`;
    boxEl.style.height = `${clampedH * 100}%`;
    boxEl.style.transform = match.rotation ? `rotate(${match.rotation}deg)` : 'none';
    boxEl.style.borderRadius = match.kind === 'graphic' || match.kind === 'caption' ? '8px' : '2px';
  }, []);

  // Create WebCodecs + Canvas engine ONCE on mount and subscribe directly to imperative clock
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new WebCodecsPreviewEngine(canvas, latestTimelineRef.current);
    internalEngineRef.current = engine;
    if (externalEngineRef) {
      externalEngineRef.current = engine;
    }

    const unsubscribe = subscribe((sec) => {
      engine.renderAt(sec);
      syncSelectionBoxDOM(sec);
    });

    return () => {
      unsubscribe();
      engine.dispose();
      internalEngineRef.current = null;
      if (externalEngineRef) {
        externalEngineRef.current = null;
      }
    };
  }, [subscribe, externalEngineRef, syncSelectionBoxDOM]);

  // Keep engine synced with document updates without remounting
  useEffect(() => {
    internalEngineRef.current?.setTimeline(timeline);
    syncSelectionBoxDOM(clock.getCurrentSec());
  }, [timeline, clock, syncSelectionBoxDOM]);

  useEffect(() => {
    syncSelectionBoxDOM(clock.getCurrentSec());
  }, [selectedClip, clock, syncSelectionBoxDOM]);

  useEffect(() => {
    internalEngineRef.current?.setPlaying(clock.playing);
  }, [clock.playing]);

  useEffect(() => {
    internalEngineRef.current?.setMuted(clock.muted);
  }, [clock.muted]);

  useEffect(() => {
    internalEngineRef.current?.setDraftHook(draftHook ?? null);
  }, [draftHook]);

  const buildBaseSession = (
    target: CanvasElementBound,
    pointerId: number,
    startX: number,
    startY: number,
    wasAlreadySelected: boolean,
  ): GestureSession => {
    const tl = latestTimelineRef.current;
    let baseX = 0;
    let baseY = 0;
    let baseScale = 1;
    let baseW = target.w;
    let baseH = target.h;
    let baseRot = target.rotation;

    if (target.kind === 'narrative') {
      const clip = tl.narrativeClips.find((c) => c.id === target.clipId);
      baseX = clip?.offsetX ?? 0;
      baseY = clip?.offsetY ?? 0;
      baseScale = clip?.zoom ?? 1;
      baseRot = clip?.rotation ?? 0;
    } else if (target.kind === 'media') {
      const clip = tl.mediaOverlayClips.find((c) => c.id === target.clipId);
      baseX = clip?.pipLayout?.x ?? 0.62;
      baseY = clip?.pipLayout?.y ?? 0.62;
      baseW = clip?.pipLayout?.width ?? 0.32;
      baseH = clip?.pipLayout?.height ?? 0.28;
      baseScale = baseW / 0.32;
      baseRot = clip?.pipLayout?.rotation ?? 0;
    } else if (target.kind === 'graphic') {
      const clip = tl.graphicClips.find((c) => c.id === target.clipId);
      baseX = clip?.x ?? 0;
      baseY = clip?.y ?? 0;
      baseScale = clip?.scale ?? 1;
      baseRot = clip?.rotation ?? 0;
    } else if (target.kind === 'caption') {
      baseX = tl.captionTransform.x ?? 0;
      baseY = tl.captionTransform.y ?? 0;
      baseScale = tl.captionTransform.scale ?? 1;
      baseRot = tl.captionTransform.rotation ?? 0;
    }

    return {
      mode: 'pending',
      pointerId,
      startX,
      startY,
      target,
      baseX,
      baseY,
      baseScale,
      baseW,
      baseH,
      baseRot,
      pinchStartDist: 1,
      pinchStartAngle: 0,
      pinchStartMidX: startX,
      pinchStartMidY: startY,
      latest: null,
      wasAlreadySelected,
    };
  };

  const commitLiveTransform = useCallback(
    async (live: LiveCanvasTransform) => {
      try {
        if (live.kind === 'narrative') {
          await onDispatchCommand({
            type: 'set_clip_framing',
            clipId: live.clipId,
            x: live.x !== undefined ? Number(live.x.toFixed(1)) : undefined,
            y: live.y !== undefined ? Number(live.y.toFixed(1)) : undefined,
            zoom: live.scale !== undefined ? Number(live.scale.toFixed(2)) : undefined,
            rotation: live.rotation !== undefined ? Math.round(live.rotation) : undefined,
          });
        } else if (live.kind === 'media') {
          await onDispatchCommand({
            type: 'update_overlay_transform',
            clipId: live.clipId,
            box: {
              x: Number((live.x ?? 0.62).toFixed(3)),
              y: Number((live.y ?? 0.62).toFixed(3)),
              w: Number((live.w ?? 0.32).toFixed(3)),
              h: Number((live.h ?? 0.28).toFixed(3)),
              rotation: live.rotation !== undefined ? Math.round(live.rotation) : undefined,
            },
          });
        } else if (live.kind === 'graphic') {
          await onDispatchCommand({
            type: 'update_text_block',
            clipId: live.clipId,
            x: live.x !== undefined ? Number(live.x.toFixed(1)) : undefined,
            y: live.y !== undefined ? Number(live.y.toFixed(1)) : undefined,
            scale: live.scale !== undefined ? Number(live.scale.toFixed(2)) : undefined,
            rotation: live.rotation !== undefined ? Math.round(live.rotation) : undefined,
          });
        } else if (live.kind === 'caption') {
          await onDispatchCommand({
            type: 'set_caption_style',
            x: live.x !== undefined ? Number(live.x.toFixed(1)) : undefined,
            y: live.y !== undefined ? Number(live.y.toFixed(1)) : undefined,
            scale: live.scale !== undefined ? Number(live.scale.toFixed(2)) : undefined,
            rotation: live.rotation !== undefined ? Math.round(live.rotation) : undefined,
          });
        }
      } finally {
        liveOverrideRef.current = null;
        internalEngineRef.current?.setLiveTransformOverride(null);
      }
    },
    [onDispatchCommand],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasClips) return;
    internalEngineRef.current?.unlockAudio();
    const container = containerRef.current;
    if (!container) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const rect = container.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;

    const frame = evaluatePlaybackFrame(latestTimelineRef.current, clock.getCurrentSec());
    const bounds = computeCanvasElementBounds(frame, liveOverrideRef.current);

    // Second finger down -> upgrade to 2-finger pinch & rotate!
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const p1 = pts[0]!;
      const p2 = pts[1]!;
      const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const angle = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;

      const sel = latestSelectedRef.current;
      const target =
        (sel ? bounds.find((b) => b.kind === sel.kind && b.clipId === sel.id) : null) ??
        gestureRef.current?.target ??
        bounds[bounds.length - 1] ??
        null;

      if (!target) return;
      const session = buildBaseSession(target, e.pointerId, midX, midY, true);
      session.mode = 'pinch';
      session.pinchStartDist = dist;
      session.pinchStartAngle = angle;
      session.pinchStartMidX = midX;
      session.pinchStartMidY = midY;
      gestureRef.current = session;

      if (!sel || sel.id !== target.clipId) {
        onSelectClip(toSelectedClipRef(target));
      }
      setHudState({
        active: true,
        rotation: Math.round(session.baseRot),
        scale: session.baseScale,
        snapX: false,
        snapY: false,
      });
      return;
    }

    // Single finger down -> hit-test element
    const hit = hitTestCanvasElement(bounds, nx, ny);
    if (!hit) {
      gestureRef.current = null;
      return;
    }

    const sel = latestSelectedRef.current;
    const wasAlreadySelected = Boolean(sel && sel.id === hit.clipId && sel.kind === hit.kind);
    gestureRef.current = buildBaseSession(hit, e.pointerId, e.clientX, e.clientY, wasAlreadySelected);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const session = gestureRef.current;
    const container = containerRef.current;
    if (!session || !container) return;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (session.mode === 'pinch' && pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const p1 = pts[0]!;
      const p2 = pts[1]!;
      const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const angle = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;

      const ratio = dist / session.pinchStartDist;
      const rawRot = session.baseRot + (angle - session.pinchStartAngle);
      const { value: rot, snapped: rotSnapped } = snapAngle(rawRot);
      const dmx = (midX - session.pinchStartMidX) / rect.width;
      const dmy = (midY - session.pinchStartMidY) / rect.height;

      let live: LiveCanvasTransform;
      let snapX = false;
      let snapY = false;
      let displayScale = 1;

      if (session.target.kind === 'media') {
        const nextW = clamp(session.baseW * ratio, 0.14, 1);
        const nextH = clamp(session.baseH * ratio, 0.1, 1);
        let nextCx = session.baseX + session.baseW / 2 + dmx;
        let nextCy = session.baseY + session.baseH / 2 + dmy;
        if (Math.abs(nextCx - 0.5) < 0.024) {
          nextCx = 0.5;
          snapX = true;
        }
        if (Math.abs(nextCy - 0.5) < 0.024) {
          nextCy = 0.5;
          snapY = true;
        }
        displayScale = nextW / 0.32;
        live = {
          kind: 'media',
          clipId: session.target.clipId,
          x: clamp(nextCx - nextW / 2, -0.5, 1),
          y: clamp(nextCy - nextH / 2, -0.5, 1),
          w: nextW,
          h: nextH,
          rotation: rot,
        };
      } else {
        const minScale = session.target.kind === 'caption' ? 0.5 : 0.4;
        const maxScale = session.target.kind === 'caption' ? 2.5 : 3;
        const nextScale = clamp(session.baseScale * ratio, minScale, maxScale);
        let nextX = clamp(session.baseX + dmx * 100, -100, 100);
        let nextY = clamp(session.baseY + dmy * 100, -100, 100);
        if (Math.abs(nextX) < 2.5) {
          nextX = 0;
          snapX = true;
        }
        if (Math.abs(nextY) < 2.5) {
          nextY = 0;
          snapY = true;
        }
        displayScale = nextScale;
        live = {
          kind: session.target.kind,
          clipId: session.target.clipId,
          x: nextX,
          y: nextY,
          scale: nextScale,
          rotation: rot,
        };
      }

      if (
        (snapX && !prevSnapRef.current.x) ||
        (snapY && !prevSnapRef.current.y) ||
        (rotSnapped && !prevSnapRef.current.rot)
      ) {
        navigator.vibrate?.(6);
      }
      prevSnapRef.current = { x: snapX, y: snapY, rot: rotSnapped };

      session.latest = live;
      liveOverrideRef.current = live;
      internalEngineRef.current?.setLiveTransformOverride(live);
      syncSelectionBoxDOM(clock.getCurrentSec());
      setHudState({ active: true, rotation: rot, scale: displayScale, snapX, snapY });
      return;
    }

    // 1-finger drag
    if (e.pointerId !== session.pointerId) return;
    const dxPx = e.clientX - session.startX;
    const dyPx = e.clientY - session.startY;
    if (session.mode === 'pending') {
      if (Math.hypot(dxPx, dyPx) < 6) return;
      session.mode = 'drag';
      if (!session.wasAlreadySelected) {
        onSelectClip(toSelectedClipRef(session.target));
      }
    }

    const dxNorm = dxPx / rect.width;
    const dyNorm = dyPx / rect.height;
    let snapX = false;
    let snapY = false;
    let live: LiveCanvasTransform;

    if (session.target.kind === 'media') {
      let nextCx = session.baseX + session.baseW / 2 + dxNorm;
      let nextCy = session.baseY + session.baseH / 2 + dyNorm;
      if (Math.abs(nextCx - 0.5) < 0.024) {
        nextCx = 0.5;
        snapX = true;
      }
      if (Math.abs(nextCy - 0.5) < 0.024) {
        nextCy = 0.5;
        snapY = true;
      }
      live = {
        kind: 'media',
        clipId: session.target.clipId,
        x: clamp(nextCx - session.baseW / 2, -0.5, 1),
        y: clamp(nextCy - session.baseH / 2, -0.5, 1),
        w: session.baseW,
        h: session.baseH,
        rotation: session.baseRot,
      };
    } else {
      let nextX = clamp(session.baseX + dxNorm * 100, -100, 100);
      let nextY = clamp(session.baseY + dyNorm * 100, -100, 100);
      if (Math.abs(nextX) < 2.5) {
        nextX = 0;
        snapX = true;
      }
      if (Math.abs(nextY) < 2.5) {
        nextY = 0;
        snapY = true;
      }
      live = {
        kind: session.target.kind,
        clipId: session.target.clipId,
        x: nextX,
        y: nextY,
        scale: session.baseScale,
        rotation: session.baseRot,
      };
    }

    if ((snapX && !prevSnapRef.current.x) || (snapY && !prevSnapRef.current.y)) {
      navigator.vibrate?.(6);
    }
    prevSnapRef.current = { x: snapX, y: snapY, rot: false };

    session.latest = live;
    liveOverrideRef.current = live;
    internalEngineRef.current?.setLiveTransformOverride(live);
    syncSelectionBoxDOM(clock.getCurrentSec());
    setHudState({
      active: true,
      rotation: Math.round(session.baseRot),
      scale: session.baseScale,
      snapX,
      snapY,
    });
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size > 0) return;

    const session = gestureRef.current;
    gestureRef.current = null;
    prevSnapRef.current = { x: false, y: false, rot: false };
    setHudState((prev) => (prev.active ? { ...prev, active: false, snapX: false, snapY: false } : prev));

    if (!session) {
      // Tapped empty canvas: deselect if selected, else toggle playback
      if (latestSelectedRef.current) {
        onSelectClip(null);
      } else {
        onTogglePlay();
      }
      return;
    }

    if (session.mode === 'pending') {
      // Pure tap on an element
      const t = session.target;
      if (session.wasAlreadySelected) {
        if (t.kind === 'graphic' || t.kind === 'caption') {
          onOpenClipEdit?.(t.kind);
        } else {
          onTogglePlay();
        }
      } else {
        onSelectClip(toSelectedClipRef(t));
      }
      return;
    }

    if (session.latest) {
      void commitLiveTransform(session.latest);
    }
  };

  // Desktop trackpad pinch (ctrl+wheel) to zoom selected element
  const wheelCommitTimerRef = useRef<number | null>(null);
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey || !hasClips) return;
    e.preventDefault();
    const frame = evaluatePlaybackFrame(latestTimelineRef.current, clock.getCurrentSec());
    const bounds = computeCanvasElementBounds(frame, liveOverrideRef.current);
    const sel = latestSelectedRef.current;
    const target =
      (sel ? bounds.find((b) => b.kind === sel.kind && b.clipId === sel.id) : null) ??
      bounds.find((b) => b.kind === 'narrative') ??
      null;
    if (!target) return;

    const factor = Math.exp(-e.deltaY * 0.008);
    let live: LiveCanvasTransform;
    let displayScale = 1;

    if (target.kind === 'media') {
      const nextW = clamp(target.w * factor, 0.14, 1);
      const nextH = clamp(target.h * factor, 0.1, 1);
      displayScale = nextW / 0.32;
      live = {
        kind: 'media',
        clipId: target.clipId,
        x: target.cx - nextW / 2,
        y: target.cy - nextH / 2,
        w: nextW,
        h: nextH,
        rotation: target.rotation,
      };
    } else {
      const minScale = target.kind === 'caption' ? 0.5 : 0.4;
      const maxScale = target.kind === 'caption' ? 2.5 : 3;
      const nextScale = clamp(target.scale * factor, minScale, maxScale);
      displayScale = nextScale;
      live = {
        kind: target.kind,
        clipId: target.clipId,
        x: (target.cx - 0.5) * 100,
        y:
          target.kind === 'caption'
            ? (target.cy - 0.87) * 100
            : target.kind === 'graphic'
              ? (target.cy - 0.18) * 100
              : (target.cy - 0.5) * 100,
        scale: nextScale,
        rotation: target.rotation,
      };
    }

    liveOverrideRef.current = live;
    internalEngineRef.current?.setLiveTransformOverride(live);
    syncSelectionBoxDOM(clock.getCurrentSec());
    setHudState({
      active: true,
      rotation: Math.round(target.rotation),
      scale: displayScale,
      snapX: false,
      snapY: false,
    });

    if (wheelCommitTimerRef.current) window.clearTimeout(wheelCommitTimerRef.current);
    wheelCommitTimerRef.current = window.setTimeout(() => {
      setHudState((prev) => ({ ...prev, active: false }));
      if (liveOverrideRef.current) {
        void commitLiveTransform(liveOverrideRef.current);
      }
    }, 240);
  };

  return (
    <div className="flex min-h-0 w-full flex-1 items-center justify-center px-6 py-2">
      <div
        ref={containerRef}
        role="application"
        aria-label="Canvas interactivo de preview"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishGesture}
        onPointerCancel={finishGesture}
        onWheel={handleWheel}
        className="relative flex aspect-[9/16] h-full max-h-[46dvh] touch-none items-center justify-center overflow-hidden border border-border bg-card shadow-sm select-none cursor-grab active:cursor-grabbing"
      >
        <canvas
          ref={canvasRef}
          width={PREVIEW_WIDTH}
          height={PREVIEW_HEIGHT}
          className={hasClips ? 'pointer-events-none h-full w-full object-cover' : 'hidden'}
        />

        {/* Yellow Selection Bounding Box (Edits-grade direct manipulation) */}
        <div
          ref={selectionBoxRef}
          aria-hidden="true"
          className="pointer-events-none absolute border-[1.5px] border-[#fce588] shadow-[0_0_0_1px_rgba(0,0,0,0.35)] transition-opacity duration-150 ease-[var(--ease-out)]"
          style={{ opacity: 0 }}
        />

        {/* Magnetic Center Alignment Crosshairs */}
        {hudState.snapX ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-1/2 z-20 w-[1.5px] -translate-x-1/2 bg-[#fce588]/95 shadow-[0_0_6px_rgba(252,229,136,0.5)]"
          />
        ) : null}
        {hudState.snapY ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-1/2 z-20 h-[1.5px] -translate-y-1/2 bg-[#fce588]/95 shadow-[0_0_6px_rgba(252,229,136,0.5)]"
          />
        ) : null}

        {/* Live Transform Pill: 0° 0.72x (matches Instagram Edits) */}
        <div
          aria-hidden={!hudState.active}
          className={cn(
            'pointer-events-none absolute bottom-2.5 left-1/2 z-30 -translate-x-1/2 rounded-lg bg-[#141418]/88 px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-white backdrop-blur-md transition-[opacity,transform] duration-150 ease-[var(--ease-out)]',
            hudState.active ? 'scale-100 opacity-100' : 'scale-95 opacity-0',
          )}
        >
          {hudState.rotation}° {hudState.scale.toFixed(2)}x
        </div>

        {!hasClips ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-5 text-center">
            <span className="text-xs font-semibold text-muted-foreground">9:16</span>
            <span className="text-[11px] leading-snug text-muted-foreground/75">
              Graba tomas y genera el borrador para previsualizar aquí
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
