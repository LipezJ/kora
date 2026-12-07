import { SCENE_LAYOUT_SPECS, type ManualEditorCommand } from '@kora/shared';
import gsap from 'gsap';
import lottie from 'lottie-web';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackClock } from '@/hooks/use-playback-clock';
import { cn } from '@/lib/utils';
import { evaluatePlaybackFrame, type ParsedTimeline } from './document-parser';
import type { SelectedClipRef } from './editor-timeline';
import { HtmlCaptionOverlay } from './html-caption-overlay';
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
  layoutSheetOpen?: boolean;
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
  /** Media content framing base (overlay cells) */
  baseZoom: number;
  baseFX: number;
  baseFY: number;
  /** True while dragging a collage cell to swap it with another cell */
  swapDrag: boolean;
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
    graphic: target.html ? 'Elemento' : 'Texto',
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

function isLayoutLockedOverlay(trackId: string, layout?: string): boolean {
  if (trackId.startsWith('track_broll_cell_')) return true;
  return layout === 'split' || layout === 'split-bottom' || layout === 'presenter';
}

/**
 * Matches active overlay clips against the known collage grid specs.
 * Returns the spec + per-clip cell index + unfilled cells, or null when the
 * active overlays don't form a collage grid (split / PiP / free overlays).
 */
function detectCollageCells(frame: {
  mediaOverlays: Array<{ clip: { id: string; pipLayout?: { x?: number; y?: number; width?: number; height?: number } | undefined } }>;
}): { specId: string; boxes: Array<{ x: number; y: number; w: number; h: number }>; cellByClipId: Map<string, number>; emptyCells: number[] } | null {
  const boxesBySpec: Record<string, Array<{ x: number; y: number; w: number; h: number }>> = {};
  for (const id of ['collage_2x2', 'collage_3_stack'] as const) {
    boxesBySpec[id] = SCENE_LAYOUT_SPECS[id].collageBoxes ?? [];
  }
  // Prefer the fuller grid first so 2 cells of a 2x2 don't match a 3-stack.
  const ordered = (Object.entries(boxesBySpec) as Array<[string, Array<{ x: number; y: number; w: number; h: number }>]>) .sort((a, b) => b[1].length - a[1].length);
  const EPS = 0.02;
  for (const [specId, boxes] of ordered) {
    if (boxes.length < frame.mediaOverlays.length) continue;
    const used = new Set<number>();
    const cellByClipId = new Map<string, number>();
    let ok = true;
    for (const ov of frame.mediaOverlays) {
      const p = ov.clip.pipLayout;
      if (p?.x === undefined || p?.y === undefined || p?.width === undefined || p?.height === undefined) {
        ok = false;
        break;
      }
      const idx = boxes.findIndex(
        (b, i) =>
          !used.has(i) &&
          Math.abs(b.x - p.x!) < EPS &&
          Math.abs(b.y - p.y!) < EPS &&
          Math.abs(b.w - p.width!) < EPS &&
          Math.abs(b.h - p.height!) < EPS,
      );
      if (idx === -1) {
        ok = false;
        break;
      }
      used.add(idx);
      cellByClipId.set(ov.clip.id, idx);
    }
    if (ok) {
      return {
        specId,
        boxes,
        cellByClipId,
        emptyCells: boxes.map((_, i) => i).filter((i) => !used.has(i)),
      };
    }
  }
  return null;
}

export function sanitizeOverlayHtml(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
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
  layoutSheetOpen = false,
  engineRef: externalEngineRef,
  onTogglePlay,
}: PreviewPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const htmlOverlayLayerRef = useRef<HTMLDivElement | null>(null);
  const slotPlaceholderCacheRef = useRef<Map<string, HTMLDivElement>>(new Map());
  type LottieAnim = { destroy: () => void };
  const htmlOverlayCacheRef = useRef<
    Map<string, { html: string; el: HTMLDivElement; tl: gsap.core.Timeline | null; ctx: gsap.Context | null; anim: LottieAnim | null; lottie: string }>
  >(new Map());

  const runLottie = useCallback((entry: { el: HTMLDivElement; anim: LottieAnim | null; lottie: string }, src?: string, sizePx = 120) => {
    try {
      entry.anim?.destroy();
    } catch {
      /* ignore */
    }
    entry.anim = null;
    if (!src || src.length > 60000) return;
    try {
      entry.el.innerHTML = '';
      entry.el.style.width = `${sizePx}px`;
      entry.el.style.height = `${sizePx}px`;
      const anim = lottie.loadAnimation({
        container: entry.el,
        renderer: 'svg',
        loop: true,
        autoplay: true,
        animationData: JSON.parse(src) as unknown as Record<string, unknown>,
      });
      entry.anim = anim;
      entry.lottie = src;
    } catch {
      entry.anim = null;
    }
  }, []);

  type OverlayEntry = { html: string; el: HTMLDivElement; tl: gsap.core.Timeline | null; ctx: gsap.Context | null };
  const runElementMotion = useCallback((entry: OverlayEntry, body?: string) => {
    try {
      entry.ctx?.revert();
    } catch {
      /* ignore */
    }
    entry.tl = null;
    entry.ctx = null;
    if (!body || body.length > 4000) return;
    try {
      const fn = new Function('tl', 'gsap', body) as (tl: gsap.core.Timeline, gsapLib: typeof gsap) => void;
      // gsap.context scopes selector text to this element: two active
      // compositions never cross-animate even with identical class names.
      entry.ctx = gsap.context(() => {
        const tl = gsap.timeline();
        entry.tl = tl;
        fn(tl, gsap);
        tl.play(0);
      }, entry.el);
    } catch {
      entry.tl = null;
      entry.ctx = null;
    }
  }, []);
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

  const [liveSplitRatio, setLiveSplitRatio] = useState<number | null>(null);
  const splitDragRef = useRef<{
    pointerId: number;
    navClipId: string;
    layout: 'split_screen' | 'reaction_top';
    ratio: number;
  } | null>(null);

  // Collage cell swap-drag: highlighted drop target cell + grab offset in canvas fractions.
  const [swapTargetId, setSwapTargetId] = useState<string | null>(null);
  const swapTargetRef = useRef<string | null>(null);
  const swapGrabRef = useRef<{ dx: number; dy: number } | null>(null);
  const setSwapTarget = (id: string | null) => {
    swapTargetRef.current = id;
    setSwapTargetId(id);
  };

  const { subscribe } = clock;
  const [captionSec, setCaptionSec] = useState(() => clock.getCurrentSec());
  const lastCapKeyRef = useRef<string>('');

  useEffect(() => {
    const syncCap = (sec: number) => {
      const f = evaluatePlaybackFrame(latestTimelineRef.current, sec);
      const cap = f.caption;
      const wordsLen = cap ? cap.text.trim().split(/\s+/).filter(Boolean).length : 0;
      const dur = cap ? Math.max(0.15, cap.endSec - cap.startSec) : 1;
      const wordIdx =
        cap && wordsLen > 0
          ? cap.activeWordIndex ?? Math.min(wordsLen - 1, Math.floor((Math.max(0, sec - cap.startSec) / dur) * wordsLen))
          : -1;
      const key = `${cap?.id ?? ''}:${wordIdx}:${f.captionStyleId}`;
      if (key !== lastCapKeyRef.current) {
        lastCapKeyRef.current = key;
        setCaptionSec(sec);
      }
    };
    syncCap(clock.getCurrentSec());
    return subscribe((sec) => syncCap(sec));
  }, [clock, subscribe, timeline]);

  const syncHtmlOverlaysDOM = useCallback((sec: number, frame: ReturnType<typeof evaluatePlaybackFrame>) => {
    const layer = htmlOverlayLayerRef.current;
    if (!layer) return;

    // Live slots not yet filled: dashed placeholder so she SEES the hole
    // (and what to add) instead of an invisible gap or a black box.
    {
      const activeSlots = latestTimelineRef.current.mediaOverlayClips.filter(
        (c) => c.slot?.empty && sec >= c.startSec && sec < c.endSec,
      );
      const activeSlotIds = new Set(activeSlots.map((c) => c.id));
      for (const [id, el] of slotPlaceholderCacheRef.current.entries()) {
        if (!activeSlotIds.has(id)) el.style.display = 'none';
      }
      for (const c of activeSlots) {
        let el = slotPlaceholderCacheRef.current.get(c.id);
        if (!el) {
          el = document.createElement('div');
          el.style.position = 'absolute';
          el.style.display = 'flex';
          el.style.alignItems = 'center';
          el.style.justifyContent = 'center';
          el.style.textAlign = 'center';
          el.style.padding = '6px';
          el.style.border = '2px dashed #FFE45C';
          el.style.background = 'rgba(11,11,14,0.45)';
          el.style.color = '#FFE45C';
          el.style.fontSize = '11px';
          el.style.fontWeight = '700';
          el.style.lineHeight = '1.25';
          el.style.pointerEvents = 'none';
          layer.appendChild(el);
          slotPlaceholderCacheRef.current.set(c.id, el);
        }
        const bx = c.pipLayout?.x ?? 0.06;
        const by = c.pipLayout?.y ?? 0.08;
        const bw = c.pipLayout?.width ?? 0.36;
        const bh = c.pipLayout?.height ?? 0.26;
        el.style.left = `${bx * 100}%`;
        el.style.top = `${by * 100}%`;
        el.style.width = `${bw * 100}%`;
        el.style.height = `${bh * 100}%`;
        el.style.borderRadius = `${Math.min(16, c.pipLayout?.borderRadius ?? 12)}px`;
        el.style.display = 'flex';
        el.textContent = `Falta ${c.slot!.accepts === 'image' ? 'foto' : c.slot!.accepts === 'video' ? 'video' : 'foto/video'}: ${c.slot!.label}`;
      }
    }

    const htmlGraphics = frame.graphics.filter((g) => Boolean(g.html) || Boolean(g.lottieJson));
    const activeIds = new Set(htmlGraphics.map((g) => g.id));

    // Hide inactive cached overlay elements (killing their motion)
    for (const [id, entry] of htmlOverlayCacheRef.current.entries()) {
      if (!activeIds.has(id)) {
        if (entry.el.style.display !== 'none') {
          entry.el.style.display = 'none';
          try {
            entry.ctx?.revert();
          } catch {
            /* ignore */
          }
          try {
            entry.anim?.destroy();
          } catch {
            /* ignore */
          }
          entry.tl = null;
          entry.ctx = null;
          entry.anim = null;
        }
      }
    }

    const containerRect = containerRef.current?.getBoundingClientRect();
    // Scale relative to a standard 360px mobile design width so HTML/SVG overlays look identical on all screens
    const baseDesignScale = containerRect && containerRect.width > 0 ? containerRect.width / 360 : 1;

    htmlGraphics.forEach((g) => {
      // Library compositions are designed full-frame (inset:0 over 9:16);
      // centering them as sticker boxes collapses them to nothing.
      const lottieSrc = g.lottieJson;
      const full = Boolean(g.libraryItemId) && !lottieSrc;
      let entry = htmlOverlayCacheRef.current.get(g.id);
      if (!entry) {
        const el = document.createElement('div');
        el.style.position = 'absolute';
        el.style.pointerEvents = 'none';
        el.style.willChange = 'transform, opacity';
        el.style.transformOrigin = 'center center';
        layer.appendChild(el);
        entry = { html: '', el, tl: null, ctx: null, anim: null, lottie: '' };
        htmlOverlayCacheRef.current.set(g.id, entry);
      }
      if (lottieSrc) {
        // Curated Lottie sticker: designer-made motion, centered box.
        if (entry.lottie !== lottieSrc) runLottie(entry, lottieSrc, Math.round(120 * (g.scale ?? 1)));
      } else if (entry.html !== (g.html ?? '') || entry.lottie !== '') {
        entry.lottie = '';
        try {
          entry.anim?.destroy();
        } catch {
          /* ignore */
        }
        entry.anim = null;
        entry.html = g.html ?? '';
        entry.el.style.width = '';
        entry.el.style.height = '';
        entry.el.innerHTML = sanitizeOverlayHtml(entry.html);
        if (full) runElementMotion(entry, g.timelineBody);
      }
      const wasHidden = entry.el.style.display === 'none';
      if (full && wasHidden && !entry.ctx && g.timelineBody) runElementMotion(entry, g.timelineBody);

      const liveG =
        liveOverrideRef.current?.kind === 'graphic' && liveOverrideRef.current.clipId === g.id
          ? liveOverrideRef.current
          : null;
      const xPct = liveG?.x ?? g.x ?? 0;
      const yPct = liveG?.y ?? g.y ?? -32;
      const userScale = liveG?.scale ?? g.scale ?? 1;
      const rot = liveG?.rotation ?? g.rotation ?? 0;

      // Smooth spring-like entrance (0.28s) and gentle exit (0.2s)
      const elapsed = Math.max(0, sec - g.startSec);
      const remaining = Math.max(0, g.endSec - sec);
      const enterT = Math.min(1, elapsed / 0.28);
      const easeOutBack = 1 + 1.4 * Math.pow(enterT - 1, 3) + 0.4 * Math.pow(enterT - 1, 2);
      const exitAlpha = remaining < 0.2 ? Math.max(0, remaining / 0.2) : 1;
      const animScale = enterT < 1 ? Math.max(0.7, easeOutBack) : 1;
      const animOpacity = Math.min(1, enterT * 1.4) * exitAlpha;

      const cxPct = 50 + xPct;
      const cyPct = 50 + yPct;
      const finalScale = baseDesignScale * userScale * animScale;

      entry.el.style.display = 'block';
      entry.el.style.opacity = `${animOpacity.toFixed(3)}`;
      if (full) {
        // Full-frame composition: fill the canvas, no centering.
        entry.el.style.left = '0';
        entry.el.style.top = '0';
        entry.el.style.width = '100%';
        entry.el.style.height = '100%';
        entry.el.style.transform = 'none';
      } else {
        entry.el.style.left = `${cxPct}%`;
        entry.el.style.top = `${cyPct}%`;
        entry.el.style.transform = `translate(-50%, -50%) rotate(${rot}deg) scale(${finalScale.toFixed(4)})`;
      }
    });
  }, []);

  const syncSelectionBoxDOM = useCallback((sec: number) => {
    const frame = evaluatePlaybackFrame(latestTimelineRef.current, sec);
    syncHtmlOverlaysDOM(sec, frame);

    const boxEl = selectionBoxRef.current;
    if (!boxEl) return;
    const sel = latestSelectedRef.current;
    if (!sel || sel.kind === 'audio') {
      boxEl.style.opacity = '0';
      return;
    }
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
  }, [syncHtmlOverlaysDOM]);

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
    let baseZoom = 1;
    let baseFX = 0.5;
    let baseFY = 0.5;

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
      baseZoom = clip?.pipLayout?.zoom ?? 1;
      baseFX = clip?.pipLayout?.focusX ?? 0.5;
      baseFY = clip?.pipLayout?.focusY ?? 0.5;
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
      baseZoom,
      baseFX,
      baseFY,
      pinchStartDist: 1,
      pinchStartAngle: 0,
      pinchStartMidX: startX,
      pinchStartMidY: startY,
      latest: null,
      wasAlreadySelected,
      swapDrag: false,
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
          // Preserve persisted content framing when the gesture didn't touch it
          // (e.g. a free-overlay move must not reset a previous pinch-zoom).
          const meta = latestTimelineRef.current.mediaOverlayClips.find(
            (c) => c.id === live.clipId,
          );
          await onDispatchCommand({
            type: 'update_overlay_transform',
            clipId: live.clipId,
            box: {
              x: Number((live.x ?? meta?.pipLayout?.x ?? 0.62).toFixed(3)),
              y: Number((live.y ?? meta?.pipLayout?.y ?? 0.62).toFixed(3)),
              w: Number((live.w ?? meta?.pipLayout?.width ?? 0.32).toFixed(3)),
              h: Number((live.h ?? meta?.pipLayout?.height ?? 0.28).toFixed(3)),
              rotation: live.rotation ?? meta?.pipLayout?.rotation ?? 0,
              zoom: live.zoom ?? meta?.pipLayout?.zoom ?? 1,
              focusX: live.focusX ?? meta?.pipLayout?.focusX ?? 0.5,
              focusY: live.focusY ?? meta?.pipLayout?.focusY ?? 0.5,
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
    swapGrabRef.current = null;
    if (swapTargetRef.current) setSwapTarget(null);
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
        const mediaMeta = latestTimelineRef.current.mediaOverlayClips.find(
          (c) => c.id === session.target.clipId,
        );
        const locked = mediaMeta
          ? isLayoutLockedOverlay(mediaMeta.trackId, mediaMeta.pipLayout?.layout)
          : false;
        if (locked) {
          // Locked slot: pinch zooms the CONTENT inside the cell (1x..3x),
          // never resizes or moves the cell itself.
          const nextZoom = clamp(session.baseZoom * ratio, 1, 3);
          displayScale = nextZoom;
          live = {
            kind: 'media',
            clipId: session.target.clipId,
            zoom: Number(nextZoom.toFixed(2)),
            focusX: session.baseFX,
            focusY: session.baseFY,
          };
        } else {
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
        }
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
      // Slots bound to a structured layout (Split-screen, Reaction, Presenter, Collage)
      // stay locked in place — but their CONTENT stays adjustable:
      // zoomed-in cells pan with 1 finger, collage cells swap with a drag.
      const mediaMeta = latestTimelineRef.current.mediaOverlayClips.find(
        (c) => c.id === session.target.clipId,
      );
      const isLayoutLocked = mediaMeta
        ? isLayoutLockedOverlay(mediaMeta.trackId, mediaMeta.pipLayout?.layout)
        : false;
      if (isLayoutLocked && mediaMeta) {
        const cellZoom = mediaMeta.pipLayout?.zoom ?? 1;
        if (cellZoom > 1.01) {
          // Pan the zoomed content inside the fixed cell (focus follows the finger).
          const asset = latestTimelineRef.current.assets[mediaMeta.assetId];
          const srcAspect =
            asset && asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 16 / 9;
          const covW = Math.max(session.baseW, session.baseH * srcAspect) * cellZoom;
          const covH = Math.max(session.baseH, session.baseW / srcAspect) * cellZoom;
          const winW = session.baseW / covW;
          const winH = session.baseH / covH;
          const clampWin = (f: number, win: number) => {
            const lo = win / 2;
            const hi = 1 - win / 2;
            return lo >= hi ? 0.5 : Math.min(hi, Math.max(lo, f));
          };
          const fx = clampWin(session.baseFX - dxNorm / covW, winW);
          const fy = clampWin(session.baseFY - dyNorm / covH, winH);
          session.latest = {
            kind: 'media',
            clipId: session.target.clipId,
            zoom: cellZoom,
            focusX: Number(fx.toFixed(3)),
            focusY: Number(fy.toFixed(3)),
          };
          liveOverrideRef.current = session.latest;
          internalEngineRef.current?.setLiveTransformOverride(session.latest);
          syncSelectionBoxDOM(clock.getCurrentSec());
          setHudState({
            active: true,
            rotation: Math.round(session.baseRot),
            scale: cellZoom,
            snapX,
            snapY,
          });
          return;
        }
        const frameNow = evaluatePlaybackFrame(latestTimelineRef.current, clock.getCurrentSec());
        const collage = detectCollageCells(frameNow);
        const peerIds = collage ? new Set([...collage.cellByClipId.keys()]) : null;
        if (collage && layoutSheetOpen && peerIds?.has(session.target.clipId)) {
          // Swap-drag: the card follows the finger (tilted) and the hovered
          // cell lights up as the drop target.
          session.swapDrag = true;
          const nx = (e.clientX - rect.left) / rect.width;
          const ny = (e.clientY - rect.top) / rect.height;
          if (!swapGrabRef.current) {
            const startNx = (session.startX - rect.left) / rect.width;
            const startNy = (session.startY - rect.top) / rect.height;
            swapGrabRef.current = { dx: startNx - session.baseX, dy: startNy - session.baseY };
          }
          const grab = swapGrabRef.current;
          // Top-left follows the pointer minus grab offset (card stays under the finger).
          const moveLive: LiveCanvasTransform = {
            kind: 'media',
            clipId: session.target.clipId,
            x: clamp(nx - grab.dx, -0.5, 1),
            y: clamp(ny - grab.dy, -0.5, 1),
            w: session.baseW,
            h: session.baseH,
            rotation: -6,
            zoom: cellZoom,
            focusX: session.baseFX,
            focusY: session.baseFY,
          };
          const boundsNow = computeCanvasElementBounds(frameNow, null);
          const hit = hitTestCanvasElement(
            boundsNow.filter((b) => b.kind === 'media' && b.clipId !== session.target.clipId && peerIds.has(b.clipId)),
            nx,
            ny,
          );
          setSwapTarget(hit ? hit.clipId : null);
          session.latest = null;
          liveOverrideRef.current = moveLive;
          internalEngineRef.current?.setLiveTransformOverride(moveLive);
          syncSelectionBoxDOM(clock.getCurrentSec());
          setHudState({ active: true, rotation: -6, scale: 1, snapX, snapY });
          return;
        }
        return;
      }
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

    // Collage swap-drag: exchange the two cells' assets, keep cells/ids/boxes intact.
    if (session.swapDrag) {
      const targetId = swapTargetRef.current;
      setSwapTarget(null);
      swapGrabRef.current = null;
      const draggedId = session.target.clipId;
      liveOverrideRef.current = null;
      internalEngineRef.current?.setLiveTransformOverride(null);
      if (targetId && targetId !== draggedId) {
        const clips = latestTimelineRef.current.mediaOverlayClips;
        const a = clips.find((c) => c.id === draggedId);
        const b = clips.find((c) => c.id === targetId);
        if (a && b) {
          void (async () => {
            await onDispatchCommand({ type: 'replace_clip_asset', clipId: a.id, assetId: b.assetId });
            await onDispatchCommand({ type: 'replace_clip_asset', clipId: b.id, assetId: a.assetId });
          })();
        }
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
      const wheelMeta = latestTimelineRef.current.mediaOverlayClips.find(
        (c) => c.id === target.clipId,
      );
      const wheelLocked = wheelMeta
        ? isLayoutLockedOverlay(wheelMeta.trackId, wheelMeta.pipLayout?.layout)
        : false;
      if (wheelLocked) {
        // Locked slot: scroll zooms the content inside the cell.
        const nextZoom = clamp((wheelMeta?.pipLayout?.zoom ?? 1) * factor, 1, 3);
        displayScale = nextZoom;
        live = {
          kind: 'media',
          clipId: target.clipId,
          zoom: Number(nextZoom.toFixed(2)),
          focusX: wheelMeta?.pipLayout?.focusX ?? 0.5,
          focusY: wheelMeta?.pipLayout?.focusY ?? 0.5,
        };
      } else {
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
      }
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

        {/* Synchronized HTML + CSS + SVG Graphic Overlays (comment bubbles, stickers, hand-drawn arrows) */}
        <div
          ref={htmlOverlayLayerRef}
          aria-hidden="true"
          className={hasClips ? 'pointer-events-none absolute inset-0 z-10 overflow-hidden' : 'hidden'}
        />

        {/* Crisp HTML/CSS Typographic Subtitles Overlay (real Google Fonts + zero broken word highlight) */}
        {hasClips
          ? (() => {
              const capFrame = evaluatePlaybackFrame(timeline, captionSec);
              const liveC =
                liveOverrideRef.current?.kind === 'caption' &&
                liveOverrideRef.current.clipId === capFrame.caption?.id
                  ? liveOverrideRef.current
                  : null;
              return (
                <HtmlCaptionOverlay
                  caption={capFrame.caption}
                  currentSec={captionSec}
                  styleId={capFrame.captionStyleId}
                  transform={{
                    ...capFrame.captionTransform,
                    ...(liveC
                      ? { x: liveC.x, y: liveC.y, scale: liveC.scale, rotation: liveC.rotation }
                      : {}),
                  }}
                />
              );
            })()
          : null}

        {/* Interactive Layout Blueprint & Draggable Split Handle (Claude Design pages 55, 56, 60, 62, 64) */}
        {(() => {
          if (!hasClips) return null;
          const activeFrame = evaluatePlaybackFrame(timeline, clock.getCurrentSec());
          const navClip = activeFrame.narrative?.clip;
          const isSplitBottom = navClip?.layoutMode === 'split_bottom';
          const isSplitTop = navClip?.layoutMode === 'split_top';
          const isSplitActive = isSplitBottom || isSplitTop;
          const primaryOv = activeFrame.mediaOverlays[0];
          const isCollageActive = activeFrame.mediaOverlays.length >= 2;
          const isLayoutSelected =
            layoutSheetOpen ||
            (selectedClip &&
              (selectedClip.id === navClip?.id ||
                activeFrame.mediaOverlays.some((ov) => ov.clip.id === selectedClip.id)));

          if (!isLayoutSelected) return null;

          if (isSplitActive && navClip) {
            const ratio = liveSplitRatio ?? navClip.splitRatio ?? (isSplitTop ? 0.42 : 0.5);
            const ratioPct = Math.round(ratio * 100);
            const ovLabel = primaryOv?.asset.label ?? 'Clip';
            const topLabel = isSplitBottom ? `Arriba · ${ovLabel}` : 'Arriba · Tú';
            const bottomLabel = isSplitBottom ? 'Abajo · Tú' : `Abajo · ${ovLabel}`;
            const isTopCellSelected =
              (isSplitBottom && selectedClip?.id === primaryOv?.clip.id) ||
              (isSplitTop && selectedClip?.id === navClip.id);
            const isBottomCellSelected =
              (isSplitBottom && selectedClip?.id === navClip.id) ||
              (isSplitTop && selectedClip?.id === primaryOv?.clip.id);

            return (
              <div className="pointer-events-none absolute inset-0 z-20">
                {/* Top zone pill */}
                <span className="absolute top-2 left-2 rounded-full bg-black/72 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">
                  {topLabel}
                </span>

                {/* Bottom zone pill */}
                <span
                  className="absolute left-2 rounded-full bg-black/72 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-sm"
                  style={{ top: `calc(${ratioPct}% + 8px)` }}
                >
                  {bottomLabel}
                </span>

                {/* Cell framing corner brackets + "Pellizca para encuadrar" (Page 64) */}
                {!layoutSheetOpen && (isTopCellSelected || isBottomCellSelected) ? (
                  <div
                    className="pointer-events-none absolute inset-x-0 border border-white/85"
                    style={
                      isTopCellSelected
                        ? { top: 0, height: `${ratioPct}%` }
                        : { top: `${ratioPct}%`, bottom: 0 }
                    }
                  >
                    <span className="absolute top-1.5 left-1.5 h-3 w-3 border-t-2 border-l-2 border-white" />
                    <span className="absolute top-1.5 right-1.5 h-3 w-3 border-t-2 border-r-2 border-white" />
                    <span className="absolute bottom-1.5 left-1.5 h-3 w-3 border-b-2 border-l-2 border-white" />
                    <span className="absolute right-1.5 bottom-1.5 h-3 w-3 border-r-2 border-b-2 border-white" />
                    <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-black/75 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">
                      Pellizca para encuadrar
                    </span>
                  </div>
                ) : null}

                {/* Draggable white center split handle (`|||`) */}
                <div
                  role="slider"
                  aria-label="Ajustar división del split"
                  aria-valuemin={25}
                  aria-valuemax={75}
                  aria-valuenow={ratioPct}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    splitDragRef.current = {
                      pointerId: e.pointerId,
                      navClipId: navClip.id,
                      layout: isSplitBottom ? 'split_screen' : 'reaction_top',
                      ratio,
                    };
                    setLiveSplitRatio(ratio);
                  }}
                  onPointerMove={(e) => {
                    const drag = splitDragRef.current;
                    if (!drag || drag.pointerId !== e.pointerId) return;
                    e.stopPropagation();
                    const rect = containerRef.current?.getBoundingClientRect();
                    if (!rect || rect.height <= 0) return;
                    const next = clamp((e.clientY - rect.top) / rect.height, 0.25, 0.75);
                    drag.ratio = next;
                    setLiveSplitRatio(next);
                  }}
                  onPointerUp={(e) => {
                    const drag = splitDragRef.current;
                    if (!drag || drag.pointerId !== e.pointerId) return;
                    e.stopPropagation();
                    splitDragRef.current = null;
                    const finalRatio = Number(drag.ratio.toFixed(2));
                    setLiveSplitRatio(null);
                    void onDispatchCommand({
                      type: 'set_clip_layout',
                      clipId: drag.navClipId,
                      layout: drag.layout,
                      splitRatio: finalRatio,
                    });
                  }}
                  onPointerCancel={() => {
                    splitDragRef.current = null;
                    setLiveSplitRatio(null);
                  }}
                  className="pointer-events-auto absolute left-1/2 z-30 flex h-5 w-11 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize items-center justify-center gap-[3px] rounded-full bg-white shadow-md active:scale-105"
                  style={{ top: `${ratioPct}%` }}
                >
                  <span className="h-2.5 w-[1.5px] rounded-full bg-neutral-900" />
                  <span className="h-2.5 w-[1.5px] rounded-full bg-neutral-900" />
                  <span className="h-2.5 w-[1.5px] rounded-full bg-neutral-900" />
                </div>
              </div>
            );
          }

          if (isCollageActive) {
            const collage = detectCollageCells(activeFrame);
            return (
              <div className="pointer-events-none absolute inset-0 z-20">
                {activeFrame.mediaOverlays.map((ov) => {
                  const p = ov.clip.pipLayout;
                  const leftPct = (p?.x ?? 0.02) * 100;
                  const topPct = (p?.y ?? 0.02) * 100;
                  // Number follows the grid cell (matches the drawer's order),
                  // not the render order.
                  const num = (collage?.cellByClipId.get(ov.clip.id) ?? -1) + 1;
                  const isSwapTarget = swapTargetId === ov.clip.id;
                  return (
                    <span
                      key={ov.clip.id}
                      className={
                        isSwapTarget
                          ? 'absolute flex h-6 w-6 items-center justify-center rounded-full bg-white text-[11px] font-bold text-black shadow-lg ring-2 ring-white'
                          : 'absolute flex h-5 w-5 items-center justify-center rounded-full bg-black/80 text-[10px] font-bold text-white ring-1 ring-white/30'
                      }
                      style={{ left: `calc(${leftPct}% + 6px)`, top: `calc(${topPct}% + 6px)` }}
                    >
                      {num > 0 ? num : '·'}
                    </span>
                  );
                })}
                {/* Empty grid slots (dashed) while editing the layout */}
                {layoutSheetOpen && collage
                  ? collage.emptyCells.map((cellIdx) => {
                      const b = collage.boxes[cellIdx]!;
                      return (
                        <span
                          key={`empty-${cellIdx}`}
                          aria-hidden
                          className="absolute rounded-xl border-2 border-dashed border-white/50 bg-white/5"
                          style={{
                            left: `${b.x * 100}%`,
                            top: `${b.y * 100}%`,
                            width: `${b.w * 100}%`,
                            height: `${b.h * 100}%`,
                          }}
                        />
                      );
                    })
                  : null}
              </div>
            );
          }

          // Generic layout blueprint while the layout sheet is open (presenter / PiP / single overlay):
          // zone pills + lock note so the preview stays adjustable without dragging clips out of their slot.
          if (layoutSheetOpen && navClip) {
            const overlayLabel = primaryOv?.asset.label ?? 'Overlay';
            const isPresenter = navClip.layoutMode === 'presenter_front';
            return (
              <div className="pointer-events-none absolute inset-0 z-20">
                <span className="absolute top-2 left-2 rounded-full bg-black/72 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">
                  {isPresenter ? 'Fondo · Pantalla' : `Arriba · ${overlayLabel}`}
                </span>
                <span className="absolute bottom-2 left-2 rounded-full bg-black/72 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">
                  {isPresenter ? 'Delante · Tú (bloqueado)' : 'Abajo · Tú (bloqueado)'}
                </span>
              </div>
            );
          }

          return null;
        })()}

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
