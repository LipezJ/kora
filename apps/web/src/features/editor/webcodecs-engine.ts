import {
  ALL_FORMATS,
  AudioBufferSink,
  CanvasSink,
  Input,
  UrlSource,
  type WrappedCanvas,
} from 'mediabunny';
import { cameraShakeOffset } from '@kora/shared';
import {
  type ActivePlaybackFrame,
  evaluatePlaybackFrame,
  type ParsedAsset,
  type ParsedTimeline,
} from './document-parser';

export const PREVIEW_WIDTH = 540;
export const PREVIEW_HEIGHT = 960;

export interface DraftHookPreview {
  text: string;
  styleId: string;
  layer: 'front' | 'behind';
  color?: string;
  fontFamily?: string;
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
}

export interface LiveCanvasTransform {
  kind: 'narrative' | 'media' | 'graphic' | 'caption';
  clipId: string;
  /** For narrative/graphic/caption: x/y in -100..100 (% of canvas). For media: box x/y in 0..1 */
  x?: number;
  y?: number;
  /** For narrative: zoom (0.4..3). For graphic/caption: scale (0.4..3) */
  scale?: number;
  /** For media overlay: normalized width & height in 0..1 */
  w?: number;
  h?: number;
  /** Rotation in degrees (-180..180) */
  rotation?: number;
  /** For media overlay: content zoom inside the box (1..3, 1 = cover fit) */
  zoom?: number;
  /** For media overlay: content focal point in source space (0..1) */
  focusX?: number;
  focusY?: number;
}

export interface CanvasElementBound {
  kind: 'narrative' | 'media' | 'graphic' | 'caption';
  clipId: string;
  trackId: string;
  /** True when a graphic is a custom HTML element (sticker/bubble/arrow), not text. */
  html?: boolean;
  startSec: number;
  endSec: number;
  muted?: boolean;
  /** Normalized 0..1 box center and dimensions in canvas coordinates */
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotation: number;
  scale: number;
}

function resolveFontStack(fontFamily?: string, fallback?: string): string {
  switch (fontFamily) {
    case 'serif':
    case 'Instrument Serif':
    case 'Playfair Display':
    case 'DM Serif Display':
      return 'Georgia, "Instrument Serif", "Times New Roman", serif';
    case 'mono':
    case 'Editor':
      return 'ui-monospace, SFMono-Regular, Menlo, Monaco, monospace';
    case 'rounded':
    case 'Bubble':
      return 'ui-rounded, "SF Pro Rounded", -apple-system, BlinkMacSystemFont, sans-serif';
    case 'script':
    case 'Signature':
      return '"Snell Roundhand", "Brush Script MT", Georgia, cursive';
    default:
      return fallback ?? '-apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  }
}

export function computeCanvasElementBounds(
  frame: ActivePlaybackFrame,
  live?: LiveCanvasTransform | null,
): CanvasElementBound[] {
  const bounds: CanvasElementBound[] = [];

  // 1. Narrative video clip (bottom-most)
  if (frame.narrative) {
    const c = frame.narrative.clip;
    const isLive = live?.kind === 'narrative' && live.clipId === c.id;
    const zoom = isLive && live.scale !== undefined ? live.scale : (c.zoom ?? 1);
    const ox = (isLive && live.x !== undefined ? live.x : (c.offsetX ?? 0)) / 100;
    const oy = (isLive && live.y !== undefined ? live.y : (c.offsetY ?? 0)) / 100;
    const rot = isLive && live.rotation !== undefined ? live.rotation : (c.rotation ?? 0);
    bounds.push({
      kind: 'narrative',
      clipId: c.id,
      trackId: c.trackId,
      startSec: c.startSec,
      endSec: c.endSec,
      muted: c.muted,
      cx: 0.5 + ox,
      cy: 0.5 + oy,
      w: zoom,
      h: zoom,
      rotation: rot,
      scale: zoom,
    });
  }

  // 2. Media overlay clips (PiP / B-roll / Multi-cell collages)
  for (const ov of frame.mediaOverlays) {
    const c = ov.clip;
    const isLive = live?.kind === 'media' && live.clipId === c.id;
    const pip = c.pipLayout;
    const x = isLive && live.x !== undefined ? live.x : (pip?.x ?? 0.62);
    const y = isLive && live.y !== undefined ? live.y : (pip?.y ?? 0.62);
    const w = isLive && live.w !== undefined ? live.w : (pip?.width ?? 0.32);
    const h = isLive && live.h !== undefined ? live.h : (pip?.height ?? 0.28);
    const rot = isLive && live.rotation !== undefined ? live.rotation : (pip?.rotation ?? 0);
    bounds.push({
      kind: 'media',
      clipId: c.id,
      trackId: c.trackId,
      startSec: c.startSec,
      endSec: c.endSec,
      muted: c.muted,
      cx: x + w / 2,
      cy: y + h / 2,
      w,
      h,
      rotation: rot,
      scale: w / 0.32,
    });
  }

  // 3. Graphic / Hook text blocks
  // x/y are % offsets from screen center (0,0 = center); omitting y lands in
  // the default top-center hook slot. No implicit stacking: the agent staggers
  // explicit y values so positions are predictable in preview and export.
  frame.graphics.forEach((g) => {
    const isLive = live?.kind === 'graphic' && live.clipId === g.id;
    const xPct = isLive && live.x !== undefined ? live.x : (g.x ?? 0);
    const yPct = isLive && live.y !== undefined ? live.y : (g.y ?? -32);
    const scale = isLive && live.scale !== undefined ? live.scale : (g.scale ?? 1);
    const rot = isLive && live.rotation !== undefined ? live.rotation : (g.rotation ?? 0);
    const baseCy = 0.5;
    const estLines = Math.max(1, Math.ceil(g.text.length / 18));
    const boxW = Math.min(0.88, Math.max(0.36, (Math.min(g.text.length, 18) * 0.042 + 0.14) * scale));
    const boxH = Math.min(0.45, (estLines * 0.06 + 0.04) * scale);
    bounds.push({
      kind: 'graphic',
      clipId: g.id,
      trackId: g.trackId,
      html: Boolean(g.html),
      startSec: g.startSec,
      endSec: g.endSec,
      cx: 0.5 + xPct / 100,
      cy: baseCy + yPct / 100,
      w: boxW,
      h: boxH,
      rotation: rot,
      scale,
    });
  });

  // 4. Caption block (top-most)
  if (frame.caption && frame.caption.text.trim()) {
    const c = frame.caption;
    const ct = frame.captionTransform;
    const isLive = live?.kind === 'caption' && live.clipId === c.id;
    const xPct = isLive && live.x !== undefined ? live.x : (ct.x ?? 0);
    const yPct = isLive && live.y !== undefined ? live.y : (ct.y ?? 0);
    const scale = isLive && live.scale !== undefined ? live.scale : (ct.scale ?? 1);
    const rot = isLive && live.rotation !== undefined ? live.rotation : (ct.rotation ?? 0);
    const estLines = Math.max(1, Math.ceil(c.text.length / 26));
    const boxW = Math.min(0.9, Math.max(0.42, (Math.min(c.text.length, 26) * 0.03 + 0.16) * scale));
    const boxH = Math.min(0.32, (estLines * 0.045 + 0.045) * scale);
    bounds.push({
      kind: 'caption',
      clipId: c.id,
      trackId: c.trackId,
      startSec: c.startSec,
      endSec: c.endSec,
      cx: 0.5 + xPct / 100,
      cy: 0.87 + yPct / 100,
      w: boxW,
      h: boxH,
      rotation: rot,
      scale,
    });
  }

  return bounds;
}

interface VideoAssetHandle {
  kind: 'video';
  url: string;
  mode: 'loading' | 'webcodecs' | 'fallback' | 'error';
  firstTimestamp: number;
  firstFrame: WrappedCanvas | null;
  input?: Input;
  canvasSink?: CanvasSink;
  audioSink?: AudioBufferSink;
  fallbackVideo?: HTMLVideoElement;
  loadPromise?: Promise<void>;
}

interface ImageAssetHandle {
  kind: 'image';
  url: string;
  mode: 'loading' | 'ready' | 'error';
  image?: HTMLImageElement;
  loadPromise?: Promise<void>;
}

interface AudioAssetHandle {
  kind: 'audio';
  url: string;
  mode: 'loading' | 'webcodecs' | 'fallback' | 'error';
  input?: Input;
  audioSink?: AudioBufferSink;
  fallbackAudio?: HTMLAudioElement;
  loadPromise?: Promise<void>;
}

type AssetHandle = VideoAssetHandle | ImageAssetHandle | AudioAssetHandle;

interface VideoLayerStream {
  clipKey: string | null;
  assetUrl: string | null;
  lastSourceTimeSec: number;
  currentFrame: WrappedCanvas | null;
  nextFrame: WrappedCanvas | null;
  generator: AsyncGenerator<WrappedCanvas, void, unknown> | null;
  pullingNext: boolean;
  generationId: number;
  // Coalesced scrub queue (at most 1 decode in flight while paused/scrubbing)
  scrubInFlight: boolean;
  pendingScrubTime: number | null;
  pendingScrubAssetUrl: string | null;
}

interface AudioStreamState {
  clipKey: string | null;
  assetUrl: string | null;
  generationId: number;
  gainNode: GainNode | null;
  activeNodes: Set<AudioBufferSourceNode>;
  generator: AsyncGenerator<{ buffer: AudioBuffer; timestamp: number; duration: number }, void, unknown> | null;
  anchorCtxTime: number;
  anchorSourceTime: number;
  playbackRate: number;
  anchored: boolean;
}

function createEmptyVideoStream(): VideoLayerStream {
  return {
    clipKey: null,
    assetUrl: null,
    lastSourceTimeSec: -1,
    currentFrame: null,
    nextFrame: null,
    generator: null,
    pullingNext: false,
    generationId: 0,
    scrubInFlight: false,
    pendingScrubTime: null,
    pendingScrubAssetUrl: null,
  };
}

function createEmptyAudioStream(): AudioStreamState {
  return {
    clipKey: null,
    assetUrl: null,
    generationId: 0,
    gainNode: null,
    activeNodes: new Set(),
    generator: null,
    anchorCtxTime: 0,
    anchorSourceTime: 0,
    playbackRate: 1,
    anchored: false,
  };
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  destX: number,
  destY: number,
  destW: number,
  destH: number,
  /** Content zoom (1 = plain cover, up to 3x). Values <1 are treated as 1. */
  zoom = 1,
  /** Focal point in source space (0..1) kept at the destination center. */
  fx = 0.5,
  fy = 0.5,
) {
  if (srcW <= 0 || srcH <= 0 || destW <= 0 || destH <= 0) return;
  const z = Math.min(3, Math.max(1, zoom));
  // Base cover scale, then zoom.
  const s = Math.max(destW / srcW, destH / srcH) * z;
  const scaledW = srcW * s;
  const scaledH = srcH * s;
  // Map the focal source point to the destination center, clamped so no empty edges show.
  const cx = destX + destW / 2;
  const cy = destY + destH / 2;
  const minOffX = destX + destW - scaledW;
  const minOffY = destY + destH - scaledH;
  const qx = Number.isFinite(fx) ? Math.min(1, Math.max(0, fx)) : 0.5;
  const qy = Number.isFinite(fy) ? Math.min(1, Math.max(0, fy)) : 0.5;
  const offsetX = Math.min(destX, Math.max(minOffX, cx - qx * scaledW));
  const offsetY = Math.min(destY, Math.max(minOffY, cy - qy * scaledH));
  ctx.drawImage(source, offsetX, offsetY, scaledW, scaledH);
}

/** Contain-fit draw (whole content visible, letterboxed inside dest). */
function drawContainImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  destX: number,
  destY: number,
  destW: number,
  destH: number,
) {
  if (srcW <= 0 || srcH <= 0 || destW <= 0 || destH <= 0) return;
  const s = Math.min(destW / srcW, destH / srcH);
  const drawW = srcW * s;
  const drawH = srcH * s;
  ctx.drawImage(source, destX + (destW - drawW) / 2, destY + (destH - drawH) / 2, drawW, drawH);
}

let canvasFilterBlurSupported: boolean | null = null;

function canUseCanvasFilterBlur(ctx: CanvasRenderingContext2D): boolean {
  if (canvasFilterBlurSupported !== null) return canvasFilterBlurSupported;
  try {
    ctx.filter = 'blur(2px)';
    canvasFilterBlurSupported = ctx.filter !== 'none';
    ctx.filter = 'none';
  } catch {
    canvasFilterBlurSupported = false;
  }
  return canvasFilterBlurSupported;
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0] ?? '';

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i] ?? '';
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export class WebCodecsPreviewEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private timeline: ParsedTimeline;
  private draftHook: DraftHookPreview | null = null;
  private liveTransform: LiveCanvasTransform | null = null;
  private playing = false;
  private muted = false;
  private currentSec = 0;
  private disposed = false;

  private assets = new Map<string, AssetHandle>();
  private mainStream: VideoLayerStream = createEmptyVideoStream();
  private mainMatteStream: VideoLayerStream = createEmptyVideoStream();
  private overlayStreams = new Map<string, VideoLayerStream>();
  private overlayMatteStreams = new Map<string, VideoLayerStream>();
  private cutoutCanvas: HTMLCanvasElement | null = null;
  private cutoutCtx: CanvasRenderingContext2D | null = null;
  private matteWorkCanvas: HTMLCanvasElement | null = null;
  private matteWorkCtx: CanvasRenderingContext2D | null = null;

  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private narrativeAudio: AudioStreamState = createEmptyAudioStream();
  private overlayAudios = new Map<string, AudioStreamState>();
  private trackAudios = new Map<string, AudioStreamState>();

  constructor(canvas: HTMLCanvasElement, initialTimeline: ParsedTimeline) {
    this.canvas = canvas;
    this.canvas.width = PREVIEW_WIDTH;
    this.canvas.height = PREVIEW_HEIGHT;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context for preview player');
    }
    this.ctx = ctx;
    this.timeline = initialTimeline;
    this.syncAssets(initialTimeline);
  }

  /**
   * Must be called inside a user gesture (click/tap) so iOS Safari unlocks Web Audio.
   */
  public unlockAudio(): void {
    if (this.disposed) return;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.audioCtx) {
      this.audioCtx = new AudioCtx();
      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 1;
      this.masterGain.connect(this.audioCtx.destination);
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }
  }

  private deferredAssetTimers = new Set<number>();

  public setTimeline(timeline: ParsedTimeline): void {
    this.timeline = timeline;
    this.syncAssets(timeline);
    // Cancel active generators so playback re-syncs cleanly, but NEVER wipe already-decoded
    // `currentFrame` (avoids blank flicker on caption/text/transform edits!).
    this.cancelVideoGenerator(this.mainStream);
    this.cancelVideoGenerator(this.mainMatteStream);
    for (const s of this.overlayStreams.values()) this.cancelVideoGenerator(s);
    for (const s of this.overlayMatteStreams.values()) this.cancelVideoGenerator(s);
    this.stopAudioStream(this.narrativeAudio);
    for (const a of this.overlayAudios.values()) this.stopAudioStream(a);
    for (const a of this.trackAudios.values()) this.stopAudioStream(a);
    this.renderAt(this.currentSec);
  }

  public setDraftHook(draftHook: DraftHookPreview | null): void {
    this.draftHook = draftHook;
    this.drawCurrentComposite();
  }

  public setLiveTransformOverride(override: LiveCanvasTransform | null): void {
    this.liveTransform = override;
    this.drawCurrentComposite();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.audioCtx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.audioCtx.currentTime, 0.015);
    }
    // Sync fallback media elements if any
    for (const handle of this.assets.values()) {
      if (handle.kind === 'video' && handle.fallbackVideo) {
        handle.fallbackVideo.muted = muted;
      }
      if (handle.kind === 'audio' && handle.fallbackAudio) {
        handle.fallbackAudio.muted = muted;
      }
    }
  }

  public setPlaying(playing: boolean): void {
    if (this.playing === playing) return;
    this.playing = playing;

    if (playing) {
      this.unlockAudio();
      this.renderAt(this.currentSec);
    } else {
      this.cancelVideoGenerator(this.mainStream);
      this.cancelVideoGenerator(this.mainMatteStream);
      for (const s of this.overlayStreams.values()) this.cancelVideoGenerator(s);
      for (const s of this.overlayMatteStreams.values()) this.cancelVideoGenerator(s);
      this.stopAudioStream(this.narrativeAudio);
      for (const a of this.overlayAudios.values()) this.stopAudioStream(a);
      for (const a of this.trackAudios.values()) this.stopAudioStream(a);
      this.pauseAllFallbacks();
      // Snap cleanly to the exact paused frame
      this.renderAt(this.currentSec);
    }
  }

  /**
   * Called directly from the imperative PlaybackClock subscriber at 60/120Hz.
   * Performs zero React state updates.
   */
  public renderAt(sec: number): void {
    if (this.disposed) return;
    this.currentSec = sec;
    const frame = evaluatePlaybackFrame(this.timeline, sec);

    // 1. Update primary narrative video layer
    if (frame.narrative && frame.narrative.asset.kind === 'video' && frame.narrative.asset.url) {
      this.updateVideoStream(
        this.mainStream,
        `${frame.narrative.clip.id}:${frame.narrative.asset.url}`,
        frame.narrative.asset.url,
        frame.narrative.sourceTimeSec,
        frame.narrative.clip.sourceOutSec,
      );
      this.updateAudioForClip(
        this.narrativeAudio,
        `${frame.narrative.clip.id}:${frame.narrative.asset.url}`,
        frame.narrative.asset.url,
        frame.narrative.sourceTimeSec,
        frame.narrative.clip.sourceOutSec,
        frame.narrative.clip.muted,
        frame.narrative.clip.volume,
        {
          clipElapsedSec: Math.max(0, sec - frame.narrative.clip.startSec),
          clipDurationSec: frame.narrative.clip.durationSec,
          fadeInSec: frame.narrative.clip.fadeInSec,
          fadeOutSec: frame.narrative.clip.fadeOutSec,
          playbackRate: frame.narrative.clip.speed,
        },
      );
      if (frame.narrative.clip.personMatte && frame.narrative.asset.matteUrl) {
        this.updateVideoStream(
          this.mainMatteStream,
          `${frame.narrative.clip.id}:matte:${frame.narrative.asset.matteUrl}`,
          frame.narrative.asset.matteUrl,
          frame.narrative.sourceTimeSec,
          frame.narrative.clip.sourceOutSec,
        );
      } else {
        this.cancelVideoGenerator(this.mainMatteStream);
        this.mainMatteStream.clipKey = null;
        this.mainMatteStream.currentFrame = null;
      }
    } else {
      this.cancelVideoGenerator(this.mainStream);
      this.mainStream.clipKey = null;
      this.cancelVideoGenerator(this.mainMatteStream);
      this.mainMatteStream.clipKey = null;
      this.stopAudioStream(this.narrativeAudio);
    }

    // 2. Update ALL active B-roll / PiP / Collage overlay video + audio layers
    const activeOverlayIds = new Set<string>();
    for (const ov of frame.mediaOverlays) {
      if (ov.asset.kind !== 'video' || !ov.asset.url) continue;
      const cid = ov.clip.id;
      activeOverlayIds.add(cid);

      let vStream = this.overlayStreams.get(cid);
      if (!vStream) {
        vStream = createEmptyVideoStream();
        this.overlayStreams.set(cid, vStream);
      }
      let aStream = this.overlayAudios.get(cid);
      if (!aStream) {
        aStream = createEmptyAudioStream();
        this.overlayAudios.set(cid, aStream);
      }

      const ovEnd =
        ov.clip.sourceOutSec > ov.clip.sourceInSec
          ? ov.clip.sourceOutSec
          : ov.clip.sourceInSec + ov.clip.durationSec;

      this.updateVideoStream(
        vStream,
        `${cid}:${ov.asset.url}`,
        ov.asset.url,
        ov.sourceTimeSec,
        ovEnd,
      );
      this.updateAudioForClip(
        aStream,
        `${cid}:${ov.asset.url}`,
        ov.asset.url,
        ov.sourceTimeSec,
        ovEnd,
        ov.clip.muted,
        ov.clip.volume,
      );

      if (ov.clip.personMatte && ov.asset.matteUrl) {
        let mStream = this.overlayMatteStreams.get(cid);
        if (!mStream) {
          mStream = createEmptyVideoStream();
          this.overlayMatteStreams.set(cid, mStream);
        }
        this.updateVideoStream(
          mStream,
          `${cid}:matte:${ov.asset.matteUrl}`,
          ov.asset.matteUrl,
          ov.sourceTimeSec,
          ovEnd,
        );
      } else {
        const existingMatte = this.overlayMatteStreams.get(cid);
        if (existingMatte) {
          this.cancelVideoGenerator(existingMatte);
          existingMatte.clipKey = null;
          existingMatte.currentFrame = null;
        }
      }
    }

    // Stop any overlay streams that are no longer active at this playhead timestamp
    for (const [cid, vStream] of this.overlayStreams.entries()) {
      if (!activeOverlayIds.has(cid)) {
        this.cancelVideoGenerator(vStream);
        vStream.clipKey = null;
      }
    }
    for (const [cid, mStream] of this.overlayMatteStreams.entries()) {
      if (!activeOverlayIds.has(cid)) {
        this.cancelVideoGenerator(mStream);
        mStream.clipKey = null;
      }
    }
    for (const [cid, aStream] of this.overlayAudios.entries()) {
      if (!activeOverlayIds.has(cid)) {
        this.stopAudioStream(aStream);
      }
    }

    // 3. Update ALL active background / SFX / voiceover audio clips simultaneously
    const activeAudioIds = new Set<string>();
    for (const activeAudio of frame.audio) {
      if (!activeAudio.asset.url) continue;
      const cid = activeAudio.clip.id;
      activeAudioIds.add(cid);
      let aStream = this.trackAudios.get(cid);
      if (!aStream) {
        aStream = createEmptyAudioStream();
        this.trackAudios.set(cid, aStream);
      }
      this.updateAudioForClip(
        aStream,
        `${cid}:${activeAudio.asset.url}`,
        activeAudio.asset.url,
        activeAudio.sourceTimeSec,
        activeAudio.clip.sourceInSec + activeAudio.clip.durationSec,
        activeAudio.clip.muted,
        activeAudio.clip.volume,
        {
          clipElapsedSec: Math.max(0, sec - activeAudio.clip.startSec),
          clipDurationSec: activeAudio.clip.durationSec,
          fadeInSec: activeAudio.clip.fadeInSec,
          fadeOutSec: activeAudio.clip.fadeOutSec,
          playbackRate: 1,
        },
      );
    }
    for (const [cid, aStream] of this.trackAudios.entries()) {
      if (!activeAudioIds.has(cid)) {
        this.stopAudioStream(aStream);
      }
    }

    // 4. Composite everything onto the single canvas immediately
    this.drawComposite(frame);
  }

  public dispose(): void {
    this.disposed = true;
    this.playing = false;
    for (const t of this.deferredAssetTimers) {
      window.clearTimeout(t);
    }
    this.deferredAssetTimers.clear();
    this.resetVideoStream(this.mainStream);
    this.resetVideoStream(this.mainMatteStream);
    for (const s of this.overlayStreams.values()) this.resetVideoStream(s);
    this.overlayStreams.clear();
    for (const s of this.overlayMatteStreams.values()) this.resetVideoStream(s);
    this.overlayMatteStreams.clear();
    this.stopAudioStream(this.narrativeAudio);
    for (const a of this.overlayAudios.values()) this.stopAudioStream(a);
    this.overlayAudios.clear();
    for (const a of this.trackAudios.values()) this.stopAudioStream(a);

    for (const handle of this.assets.values()) {
      this.disposeAssetHandle(handle);
    }
    this.assets.clear();

    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
      this.masterGain = null;
    }
  }

  private syncAssets(timeline: ParsedTimeline): void {
    const activeUrls = new Set<string>();
    const currentFrame = evaluatePlaybackFrame(timeline, this.currentSec);
    const immediateAssetIds = new Set<string>();
    if (currentFrame.narrative) immediateAssetIds.add(currentFrame.narrative.asset.id);
    for (const ov of currentFrame.mediaOverlays) immediateAssetIds.add(ov.asset.id);
    for (const a of currentFrame.audio) immediateAssetIds.add(a.asset.id);

    // Only load assets actually referenced by clips on the timeline (never unused takes!)
    const referencedAssets = timeline.referencedAssetIds
      .map((id) => timeline.assets[id])
      .filter((a): a is ParsedAsset => Boolean(a));

    const deferredToLoad: ParsedAsset[] = [];

    for (const asset of referencedAssets) {
      const isImmediate = immediateAssetIds.has(asset.id);
      if (asset.url) {
        activeUrls.add(asset.url);
        if (!this.assets.has(asset.url)) {
          if (isImmediate) {
            this.loadAsset(asset);
          } else {
            deferredToLoad.push(asset);
          }
        }
      }
      if (asset.matteUrl) {
        activeUrls.add(asset.matteUrl);
        if (!this.assets.has(asset.matteUrl)) {
          const matteAsset: ParsedAsset = {
            ...asset,
            id: `${asset.id}_matte`,
            kind: 'video',
            url: asset.matteUrl,
            matteUrl: null,
            hasAudio: false,
          };
          if (isImmediate) {
            this.loadAsset(matteAsset);
          } else {
            deferredToLoad.push(matteAsset);
          }
        }
      }
    }

    if (deferredToLoad.length > 0) {
      const timer = window.setTimeout(() => {
        this.deferredAssetTimers.delete(timer);
        if (this.disposed) return;
        for (const asset of deferredToLoad) {
          if (asset.url && !this.assets.has(asset.url)) {
            this.loadAsset(asset);
          }
        }
      }, 120);
      this.deferredAssetTimers.add(timer);
    }

    // Dispose any assets no longer referenced by the timeline
    for (const [url, handle] of this.assets.entries()) {
      if (!activeUrls.has(url)) {
        this.disposeAssetHandle(handle);
        this.assets.delete(url);
      }
    }
  }

  private disposeAssetHandle(handle: AssetHandle): void {
    if (handle.kind === 'video') {
      handle.input?.dispose();
      if (handle.fallbackVideo) {
        handle.fallbackVideo.pause();
        handle.fallbackVideo.removeAttribute('src');
        handle.fallbackVideo.load();
      }
    } else if (handle.kind === 'audio') {
      handle.input?.dispose();
      if (handle.fallbackAudio) {
        handle.fallbackAudio.pause();
        handle.fallbackAudio.removeAttribute('src');
        handle.fallbackAudio.load();
      }
    }
  }

  private loadAsset(asset: ParsedAsset): void {
    const url = asset.url;
    if (!url) return;

    if (asset.kind === 'image') {
      const handle: ImageAssetHandle = { kind: 'image', url, mode: 'loading' };
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = url;
      handle.image = img;
      handle.loadPromise = img
        .decode()
        .then(() => {
          handle.mode = 'ready';
          if (!this.disposed) this.drawCurrentComposite();
        })
        .catch(() => {
          handle.mode = 'error';
        });
      this.assets.set(url, handle);
      return;
    }

    if (asset.kind === 'audio') {
      const handle: AudioAssetHandle = { kind: 'audio', url, mode: 'loading' };
      handle.loadPromise = this.initAudioHandle(handle);
      this.assets.set(url, handle);
      return;
    }

    const handle: VideoAssetHandle = {
      kind: 'video',
      url,
      mode: 'loading',
      firstTimestamp: 0,
      firstFrame: null,
    };
    handle.loadPromise = this.initVideoHandle(handle);
    this.assets.set(url, handle);
  }

  private async initVideoHandle(handle: VideoAssetHandle): Promise<void> {
    const canUseWebCodecs = typeof VideoDecoder !== 'undefined';

    if (canUseWebCodecs) {
      try {
        const input = new Input({
          formats: ALL_FORMATS,
          source: new UrlSource(handle.url),
        });
        const videoTrack = await input.getPrimaryVideoTrack();
        if (videoTrack && (await videoTrack.canDecode())) {
          if (this.disposed) {
            input.dispose();
            return;
          }
          handle.input = input;
          const firstTs = await videoTrack.getFirstTimestamp().catch(() => 0);
          handle.firstTimestamp = Number.isFinite(firstTs) && firstTs > 0 ? firstTs : 0;
          // Preserve the clip's natural aspect ratio when decoding (capped to PREVIEW_HEIGHT)
          // so non-9:16 clips (e.g. 1080x960 split-screen panels or 16:9 B-roll) are NEVER pre-cropped.
          const rawW = videoTrack.displayWidth || PREVIEW_WIDTH;
          const rawH = videoTrack.displayHeight || PREVIEW_HEIGHT;
          const scale = Math.min(1, PREVIEW_HEIGHT / Math.max(rawW, rawH));
          const sinkW = Math.max(2, Math.round((rawW * scale) / 2) * 2);
          const sinkH = Math.max(2, Math.round((rawH * scale) / 2) * 2);
          handle.canvasSink = new CanvasSink(videoTrack, {
            width: sinkW,
            height: sinkH,
            fit: 'contain',
            poolSize: 3,
            decoderOptions: {
              optimizeForLatency: true,
            },
          });

          const audioTrack = await input.getPrimaryAudioTrack();
          if (audioTrack && (await audioTrack.canDecode())) {
            handle.audioSink = new AudioBufferSink(audioTrack);
          }

          handle.mode = 'webcodecs';
          // Pre-decode frame 0 immediately so clips NEVER appear blank at start or on cuts
          handle.firstFrame =
            (await handle.canvasSink.getCanvas(handle.firstTimestamp).catch(() => null)) ??
            (await handle.canvasSink.getCanvas(handle.firstTimestamp + 0.1).catch(() => null));
          if (!this.disposed) {
            this.renderAt(this.currentSec);
          }
          return;
        }
        input.dispose();
      } catch {
        // Fall through to HTMLVideoElement fallback
      }
    }

    if (this.disposed) return;
    const video = document.createElement('video');
    video.src = handle.url;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    video.muted = this.muted;
    video.addEventListener('loadeddata', () => {
      if (!this.disposed) this.drawCurrentComposite();
    });
    handle.fallbackVideo = video;
    handle.mode = 'fallback';
    this.renderAt(this.currentSec);
  }

  private async initAudioHandle(handle: AudioAssetHandle): Promise<void> {
    const canUseWebCodecs = typeof AudioDecoder !== 'undefined';
    if (canUseWebCodecs) {
      try {
        const input = new Input({
          formats: ALL_FORMATS,
          source: new UrlSource(handle.url),
        });
        const audioTrack = await input.getPrimaryAudioTrack();
        if (audioTrack && (await audioTrack.canDecode())) {
          if (this.disposed) {
            input.dispose();
            return;
          }
          handle.input = input;
          handle.audioSink = new AudioBufferSink(audioTrack);
          handle.mode = 'webcodecs';
          if (!this.disposed && this.playing) {
            this.renderAt(this.currentSec);
          }
          return;
        }
        input.dispose();
      } catch {
        // Fall through to HTMLAudioElement fallback
      }
    }

    if (this.disposed) return;
    const audio = document.createElement('audio');
    audio.src = handle.url;
    audio.preload = 'auto';
    audio.muted = this.muted;
    handle.fallbackAudio = audio;
    handle.mode = 'fallback';
  }

  private cancelVideoGenerator(stream: VideoLayerStream): void {
    stream.generationId += 1;
    stream.pullingNext = false;
    stream.nextFrame = null;
    if (stream.generator) {
      void stream.generator.return().catch(() => undefined);
      stream.generator = null;
    }
  }

  private resetVideoStream(stream: VideoLayerStream): void {
    this.cancelVideoGenerator(stream);
    stream.clipKey = null;
    stream.assetUrl = null;
    stream.currentFrame = null;
    stream.pendingScrubTime = null;
    stream.pendingScrubAssetUrl = null;
  }

  private updateVideoStream(
    stream: VideoLayerStream,
    clipKey: string,
    assetUrl: string,
    sourceTimeSec: number,
    sourceEndSec: number,
  ): void {
    const handle = this.assets.get(assetUrl);
    if (!handle || handle.kind !== 'video') return;

    if (handle.mode === 'fallback' && handle.fallbackVideo) {
      this.syncFallbackVideo(handle.fallbackVideo, sourceTimeSec);
      return;
    }

    if (handle.mode !== 'webcodecs' || !handle.canvasSink) return;

    const clipChanged = stream.clipKey !== clipKey || stream.assetUrl !== assetUrl;
    if (clipChanged) {
      this.cancelVideoGenerator(stream);
      stream.clipKey = clipKey;
      stream.assetUrl = assetUrl;
      if (handle.firstFrame) {
        stream.currentFrame = handle.firstFrame;
      }
    } else if (!stream.currentFrame && handle.firstFrame) {
      stream.currentFrame = handle.firstFrame;
    }

    if (this.playing) {
      const prevSourceTime = stream.lastSourceTimeSec;
      stream.lastSourceTimeSec = sourceTimeSec;

      const seekedBackward = prevSourceTime >= 0 && sourceTimeSec < prevSourceTime - 0.1;
      const driftedFarAhead =
        !stream.pullingNext &&
        stream.currentFrame !== null &&
        sourceTimeSec > stream.currentFrame.timestamp + 1.0;

      const needsResync = !stream.generator || clipChanged || seekedBackward || driftedFarAhead;

      if (needsResync) {
        this.startSequentialVideoStream(
          stream,
          handle.canvasSink,
          Math.max(handle.firstTimestamp, sourceTimeSec),
          sourceEndSec,
        );
        return;
      }

      // Advance to pre-decoded nextFrame if its timestamp has arrived
      if (stream.nextFrame && sourceTimeSec >= stream.nextFrame.timestamp - 0.012) {
        stream.currentFrame = stream.nextFrame;
        stream.nextFrame = null;
        this.pullNextSequentialFrame(stream);
      } else if (!stream.nextFrame && !stream.pullingNext) {
        this.pullNextSequentialFrame(stream);
      }
    } else {
      stream.lastSourceTimeSec = sourceTimeSec;
      // Paused or scrubbing: coalesce rapid requests so at most 1 decode is in flight
      const alreadyClose =
        !clipChanged &&
        stream.currentFrame &&
        Math.abs(stream.currentFrame.timestamp - sourceTimeSec) < 0.015;
      if (alreadyClose) return;

      this.requestScrubFrame(stream, assetUrl, sourceTimeSec);
    }
  }

  private startSequentialVideoStream(
    stream: VideoLayerStream,
    sink: CanvasSink,
    startSec: number,
    endSec: number,
  ): void {
    this.cancelVideoGenerator(stream);
    const genId = stream.generationId;
    const safeStart = Math.max(0, startSec);
    const safeEnd = endSec > safeStart ? endSec + 0.1 : undefined;
    stream.generator = sink.canvases(safeStart, safeEnd);
    this.pullNextSequentialFrame(stream, genId, true);
  }

  private pullNextSequentialFrame(
    stream: VideoLayerStream,
    expectedGenId = stream.generationId,
    isFirst = false,
  ): void {
    if (!stream.generator || stream.pullingNext || this.disposed) return;
    stream.pullingNext = true;
    const gen = stream.generator;

    void gen
      .next()
      .then((res) => {
        if (this.disposed || stream.generationId !== expectedGenId) return;
        stream.pullingNext = false;
        if (res.done || !res.value) return;

        if (isFirst || !stream.currentFrame) {
          stream.currentFrame = res.value;
          this.drawCurrentComposite();
          // Immediately pre-decode the next frame so it's ready in <0.1ms
          this.pullNextSequentialFrame(stream, expectedGenId, false);
        } else {
          stream.nextFrame = res.value;
        }
      })
      .catch(() => {
        if (stream.generationId === expectedGenId) {
          stream.pullingNext = false;
        }
      });
  }

  private requestScrubFrame(stream: VideoLayerStream, assetUrl: string, sourceTimeSec: number): void {
    stream.pendingScrubTime = Math.max(0, sourceTimeSec);
    stream.pendingScrubAssetUrl = assetUrl;
    if (stream.scrubInFlight) return;
    this.drainScrubQueue(stream);
  }

  private drainScrubQueue(stream: VideoLayerStream): void {
    if (this.disposed || this.playing || stream.pendingScrubTime === null || !stream.pendingScrubAssetUrl) {
      stream.scrubInFlight = false;
      return;
    }

    const targetTime = stream.pendingScrubTime;
    const targetUrl = stream.pendingScrubAssetUrl;
    stream.pendingScrubTime = null;
    stream.pendingScrubAssetUrl = null;

    const handle = this.assets.get(targetUrl);
    if (!handle || handle.kind !== 'video' || !handle.canvasSink) {
      stream.scrubInFlight = false;
      return;
    }

    stream.scrubInFlight = true;
    const safeTargetTime = Math.max(handle.firstTimestamp, targetTime);
    void handle.canvasSink
      .getCanvas(safeTargetTime)
      .then((wrapped) => wrapped ?? handle.canvasSink!.getCanvas(safeTargetTime + 0.15))
      .then((wrapped) => {
        stream.scrubInFlight = false;
        if (this.disposed) return;
        if (wrapped && stream.assetUrl === targetUrl) {
          stream.currentFrame = wrapped;
          this.drawCurrentComposite();
        }
        if (stream.pendingScrubTime !== null && !this.playing) {
          this.drainScrubQueue(stream);
        }
      })
      .catch(() => {
        stream.scrubInFlight = false;
        if (stream.pendingScrubTime !== null && !this.playing) {
          this.drainScrubQueue(stream);
        }
      });
  }

  private syncFallbackVideo(video: HTMLVideoElement, sourceTimeSec: number): void {
    const safeTime = Math.max(0, sourceTimeSec);
    const drift = Math.abs(video.currentTime - safeTime);
    if (!this.playing || drift > 0.25) {
      try {
        video.currentTime = safeTime;
      } catch {
        // metadata still loading
      }
    }
    if (this.playing && video.paused) {
      void video.play().catch(() => {
        video.muted = true;
        void video.play().catch(() => undefined);
      });
    } else if (!this.playing && !video.paused) {
      video.pause();
    }
  }

  private pauseAllFallbacks(): void {
    for (const handle of this.assets.values()) {
      if (handle.kind === 'video' && handle.fallbackVideo && !handle.fallbackVideo.paused) {
        handle.fallbackVideo.pause();
      }
      if (handle.kind === 'audio' && handle.fallbackAudio && !handle.fallbackAudio.paused) {
        handle.fallbackAudio.pause();
      }
    }
  }

  private stopAudioStream(stream: AudioStreamState): void {
    const prevAssetUrl = stream.assetUrl;
    stream.generationId += 1;
    stream.clipKey = null;
    stream.assetUrl = null;
    stream.anchored = false;
    if (stream.generator) {
      void stream.generator.return().catch(() => undefined);
      stream.generator = null;
    }
    for (const node of stream.activeNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // already stopped
      }
    }
    stream.activeNodes.clear();
    if (prevAssetUrl) {
      const handle = this.assets.get(prevAssetUrl);
      if (handle?.kind === 'audio' && handle.fallbackAudio && !handle.fallbackAudio.paused) {
        handle.fallbackAudio.pause();
      }
    }
  }

  private updateAudioForClip(
    stream: AudioStreamState,
    clipKey: string,
    assetUrl: string,
    sourceTimeSec: number,
    sourceEndSec: number,
    clipMuted: boolean,
    volume: number,
    envelope?: {
      clipElapsedSec: number;
      clipDurationSec: number;
      fadeInSec: number;
      fadeOutSec: number;
      playbackRate: number;
    },
  ): void {
    if (!this.playing || clipMuted) {
      if (stream.clipKey !== null) {
        this.stopAudioStream(stream);
      }
      return;
    }

    const handle = this.assets.get(assetUrl);
    if (!handle) return;

    // Apply fade-in / fade-out envelope cleanly
    let effectiveVolume = Math.min(1.5, Math.max(0, volume));
    const playbackRate = Math.min(4, Math.max(0.25, envelope?.playbackRate ?? 1));
    if (envelope) {
      if (envelope.fadeInSec > 0 && envelope.clipElapsedSec < envelope.fadeInSec) {
        effectiveVolume *= Math.max(0, Math.min(1, envelope.clipElapsedSec / envelope.fadeInSec));
      }
      const remaining = envelope.clipDurationSec - envelope.clipElapsedSec;
      if (envelope.fadeOutSec > 0 && remaining < envelope.fadeOutSec) {
        effectiveVolume *= Math.max(0, Math.min(1, remaining / envelope.fadeOutSec));
      }
    }

    if (handle.kind === 'audio' && handle.mode === 'fallback' && handle.fallbackAudio) {
      stream.clipKey = clipKey;
      stream.assetUrl = assetUrl;
      const el = handle.fallbackAudio;
      el.muted = this.muted;
      el.volume = Math.min(1, Math.max(0, effectiveVolume));
      if (Math.abs(el.currentTime - sourceTimeSec) > 0.35) {
        try {
          el.currentTime = Math.max(0, sourceTimeSec);
        } catch {
          // ignore
        }
      }
      if (el.paused) {
        void el.play().catch(() => undefined);
      }
      return;
    }

    if (handle.kind === 'video' && handle.mode === 'fallback' && handle.fallbackVideo) {
      const vid = handle.fallbackVideo;
      vid.muted = this.muted || clipMuted;
      vid.volume = Math.min(1, Math.max(0, effectiveVolume));
      vid.playbackRate = playbackRate;
      return;
    }

    const audioSink =
      handle.kind === 'video' || handle.kind === 'audio' ? handle.audioSink : undefined;
    if (!audioSink || !this.audioCtx || !this.masterGain) return;

    // If same clip is already pumping, verify playhead hasn't jumped (seek/scrub/loop) or changed speed
    if (stream.clipKey === clipKey) {
      if (stream.gainNode) {
        stream.gainNode.gain.setTargetAtTime(
          Math.min(1.5, Math.max(0, effectiveVolume)),
          this.audioCtx.currentTime,
          0.02,
        );
      }
      const rateChanged = Math.abs(stream.playbackRate - playbackRate) > 0.02;
      let drifted = false;
      if (stream.anchored && this.audioCtx.state === 'running') {
        const expectedSource =
          stream.anchorSourceTime +
          (this.audioCtx.currentTime - stream.anchorCtxTime) * stream.playbackRate;
        drifted = Math.abs(expectedSource - sourceTimeSec) > 0.45;
      }
      if (!drifted && !rateChanged) {
        return;
      }
    }

    // Start new Web Audio chunk pump for this clip
    this.stopAudioStream(stream);
    stream.clipKey = clipKey;
    stream.assetUrl = assetUrl;
    stream.playbackRate = playbackRate;
    stream.anchored = false;
    const genId = stream.generationId;

    if (!stream.gainNode) {
      stream.gainNode = this.audioCtx.createGain();
      stream.gainNode.connect(this.masterGain);
    }
    stream.gainNode.gain.value = Math.min(1.5, Math.max(0, effectiveVolume));

    const safeStart = Math.max(0, sourceTimeSec);
    const safeEnd = sourceEndSec > safeStart ? sourceEndSec : undefined;
    const gen = audioSink.buffers(safeStart, safeEnd);
    stream.generator = gen;

    void (async () => {
      try {
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
          await this.audioCtx.resume().catch(() => undefined);
        }
        for await (const wrapped of gen) {
          if (this.disposed || !this.playing || stream.generationId !== genId || !this.audioCtx) {
            break;
          }

          // Anchor clock on the FIRST decoded buffer so async fetch/decode latency never drops audio
          if (!stream.anchored) {
            stream.anchorCtxTime = this.audioCtx.currentTime + 0.025;
            stream.anchorSourceTime = Math.max(safeStart, wrapped.timestamp);
            stream.anchored = true;
          }

          const scheduledTime =
            stream.anchorCtxTime + (wrapped.timestamp - stream.anchorSourceTime) / playbackRate;
          const now = this.audioCtx.currentTime;

          // Throttle lookahead to ~0.55s ahead so mobile RAM stays tiny
          if (scheduledTime > now + 0.55) {
            const waitMs = Math.min(180, Math.max(16, (scheduledTime - now - 0.35) * 1000));
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            if (this.disposed || !this.playing || stream.generationId !== genId || !this.audioCtx) {
              break;
            }
          }

          const currentNow = this.audioCtx.currentTime;
          const scaledDur = wrapped.duration / playbackRate;
          if (scheduledTime + scaledDur <= currentNow) {
            continue;
          }

          const sourceNode = this.audioCtx.createBufferSource();
          sourceNode.buffer = wrapped.buffer;
          sourceNode.playbackRate.value = playbackRate;
          sourceNode.connect(stream.gainNode!);
          stream.activeNodes.add(sourceNode);
          sourceNode.onended = () => {
            stream.activeNodes.delete(sourceNode);
            sourceNode.disconnect();
          };

          if (scheduledTime < currentNow) {
            const offset = (currentNow - scheduledTime) * playbackRate;
            if (offset < wrapped.duration) {
              sourceNode.start(currentNow, offset);
            }
          } else {
            sourceNode.start(scheduledTime);
          }
        }
      } catch {
        // Generator cancelled or disposed
      }
    })();
  }

  /**
   * Composites a video frame with a grayscale alpha matte (white = foreground, black = background)
   * onto a cached offscreen canvas so the subject renders cleanly with real transparency.
   */
  private composeMatteCutout(
    source: CanvasImageSource,
    matte: CanvasImageSource,
    w: number,
    h: number,
  ): HTMLCanvasElement | null {
    const rw = Math.max(2, Math.round(w));
    const rh = Math.max(2, Math.round(h));
    if (!this.cutoutCanvas) {
      this.cutoutCanvas = document.createElement('canvas');
      this.cutoutCtx = this.cutoutCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.matteWorkCanvas) {
      this.matteWorkCanvas = document.createElement('canvas');
      this.matteWorkCtx = this.matteWorkCanvas.getContext('2d', { willReadFrequently: true });
    }
    const cCtx = this.cutoutCtx;
    const mCtx = this.matteWorkCtx;
    if (!cCtx || !mCtx) return null;

    if (this.cutoutCanvas.width !== rw || this.cutoutCanvas.height !== rh) {
      this.cutoutCanvas.width = rw;
      this.cutoutCanvas.height = rh;
      this.matteWorkCanvas.width = rw;
      this.matteWorkCanvas.height = rh;
    }

    cCtx.clearRect(0, 0, rw, rh);
    cCtx.drawImage(source, 0, 0, rw, rh);
    mCtx.clearRect(0, 0, rw, rh);
    mCtx.drawImage(matte, 0, 0, rw, rh);

    const srcData = cCtx.getImageData(0, 0, rw, rh);
    const maskData = mCtx.getImageData(0, 0, rw, rh);
    const s = srcData.data;
    const m = maskData.data;
    for (let i = 0; i < s.length; i += 4) {
      // Grayscale matte luminance (R channel) drives alpha
      s[i + 3] = m[i]!;
    }
    cCtx.putImageData(srcData, 0, 0);
    return this.cutoutCanvas;
  }

  private drawCurrentComposite(): void {
    if (this.disposed) return;
    this.drawComposite(evaluatePlaybackFrame(this.timeline, this.currentSec));
  }

  private drawComposite(frame: ActivePlaybackFrame): void {
    const ctx = this.ctx;
    const W = PREVIEW_WIDTH;
    const H = PREVIEW_HEIGHT;

    ctx.save();
    ctx.fillStyle = '#0e0e11';
    ctx.fillRect(0, 0, W, H);

    // Compute transition transforms
    const tr = frame.transition;
    const trDip = tr ? 1 - Math.sin(tr.progress * Math.PI) : 1;
    const transitionOpacity = tr?.effect === 'dissolve' ? Math.max(0.25, trDip) : 1;
    const transitionZoom = tr?.effect === 'zoom' ? 1 + Math.sin(tr.progress * Math.PI) * 0.14 : 1;
    const transitionShiftX =
      tr?.effect === 'whip_pan' ? Math.sin(tr.progress * Math.PI) * -0.18 * W : 0;
    // Handheld shake burst peaking on the cut — same closed form as export.
    const shake = tr?.effect === 'shake' ? cameraShakeOffset(tr.progress) : null;
    const transitionShakeX = shake ? shake.x * 0.035 * W : 0;
    const transitionShakeY = shake ? shake.y * 0.035 * H : 0;

    // Pre-resolve active graphics so `personLayer === 'behind'` can render behind the cutout subject
    const activeGraphics =
      this.draftHook && this.draftHook.text.trim()
        ? [
            {
              id: '__draft__',
              text: this.draftHook.text,
              styleId: this.draftHook.styleId,
              personLayer: this.draftHook.layer,
              color: this.draftHook.color,
              fontFamily: this.draftHook.fontFamily,
              x: this.draftHook.x ?? 0,
              y: this.draftHook.y ?? -32,
              scale: this.draftHook.scale ?? 1,
              rotation: this.draftHook.rotation ?? 0,
            },
          ]
        : frame.graphics;
    const behindGraphics = activeGraphics.filter((g) => g.personLayer === 'behind' && !('html' in g && g.html));
    const frontGraphics = activeGraphics.filter((g) => g.personLayer !== 'behind' && !('html' in g && g.html));

    const behindOverlays = frame.mediaOverlays.filter((ov) => ov.clip.pipLayout?.layer === 'behind_person');
    const frontOverlays = frame.mediaOverlays.filter((ov) => ov.clip.pipLayout?.layer !== 'behind_person');

    const drawSingleOverlay = (ov: (typeof frame.mediaOverlays)[number]) => {
      if (!ov.asset.url) return;
      const cid = ov.clip.id;
      const liveOv =
        this.liveTransform?.kind === 'media' && this.liveTransform.clipId === cid
          ? this.liveTransform
          : null;
      const pip = ov.clip.pipLayout;
      const ox = (liveOv?.x ?? pip?.x ?? 0.58) * W;
      const oy = (liveOv?.y ?? pip?.y ?? 0.08) * H;
      const ow = (liveOv?.w ?? pip?.width ?? 0.36) * W;
      const oh = (liveOv?.h ?? pip?.height ?? 0.26) * H;
      const ovRot = liveOv?.rotation ?? pip?.rotation ?? 0;
      const isCircular = Boolean(pip?.circularMask);
      const radius = isCircular ? Math.min(ow, oh) / 2 : (pip?.borderRadius ?? 16) * 1.5;
      // Content framing inside the cell: aspect-aware auto-fit + manual zoom/focus.
      const contentZoom = liveOv?.zoom ?? pip?.zoom ?? 1;
      const contentFx = liveOv?.focusX ?? pip?.focusX ?? 0.5;
      const contentFy = liveOv?.focusY ?? pip?.focusY ?? 0.5;
      const drawOverlayContent = (source: CanvasImageSource, sw: number, sh: number) => {
        if (sw <= 0 || sh <= 0 || ow <= 0 || oh <= 0) return;
        const mismatch = sw / sh / (ow / oh);
        const severe = mismatch >= 2.5 || mismatch <= 0.4;
        if (severe && contentZoom <= 1.001 && !hasOverlayMatte) {
          // Blurred full-bleed backdrop + sharp contain-fit: a 16:9 clip in a
          // half-height/half-width slot stays fully visible instead of hard-cropped.
          ctx.save();
          if (canUseCanvasFilterBlur(ctx)) {
            ctx.filter = 'blur(28px) brightness(0.55) saturate(1.25)';
            drawCoverImage(ctx, source, sw, sh, ox, oy, ow, oh);
            ctx.filter = 'none';
          } else {
            ctx.globalAlpha = 0.9;
            drawCoverImage(ctx, source, sw, sh, ox, oy, ow, oh);
            ctx.globalAlpha = 1;
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fillRect(ox, oy, ow, oh);
          }
          ctx.restore();
          drawContainImage(ctx, source, sw, sh, ox, oy, ow, oh);
          return;
        }
        drawCoverImage(ctx, source, sw, sh, ox, oy, ow, oh, contentZoom, contentFx, contentFy);
      };

      const vStream = this.overlayStreams.get(cid);
      const mStream = this.overlayMatteStreams.get(cid);
      const ovHandle = this.assets.get(ov.asset.url);
      const ovVideoCanvas =
        vStream?.currentFrame?.canvas ??
        (ovHandle?.kind === 'video' ? ovHandle.firstFrame?.canvas : null);
      const hasOverlayMatte = Boolean(
        ov.clip.personMatte && ovVideoCanvas && mStream?.currentFrame,
      );

      ctx.save();
      if (ovRot !== 0) {
        ctx.translate(ox + ow / 2, oy + oh / 2);
        ctx.rotate((ovRot * Math.PI) / 180);
        ctx.translate(-(ox + ow / 2), -(oy + oh / 2));
      }

      if (hasOverlayMatte && ovVideoCanvas && mStream?.currentFrame) {
        const cut = this.composeMatteCutout(
          ovVideoCanvas,
          mStream.currentFrame.canvas,
          Math.min(W, Math.max(120, Math.round(ow))),
          Math.min(H, Math.max(120, Math.round(oh))),
        );
        if (cut) {
          ctx.drawImage(cut, ox, oy, ow, oh);
        }
      } else {
        if (isCircular) {
          const r = Math.min(ow, oh) / 2;
          ctx.beginPath();
          ctx.arc(ox + ow / 2, oy + oh / 2, r, 0, Math.PI * 2);
          ctx.closePath();
          ctx.clip();
        } else {
          drawRoundedRectPath(ctx, ox, oy, ow, oh, radius);
          ctx.clip();
        }

        if (ov.asset.kind === 'video') {
          if (ovVideoCanvas) {
            drawOverlayContent(ovVideoCanvas, ovVideoCanvas.width, ovVideoCanvas.height);
          } else if (
            ovHandle?.kind === 'video' &&
            ovHandle.fallbackVideo &&
            ovHandle.fallbackVideo.readyState >= 2
          ) {
            drawOverlayContent(
              ovHandle.fallbackVideo,
              ovHandle.fallbackVideo.videoWidth,
              ovHandle.fallbackVideo.videoHeight,
            );
          }
        } else if (ovHandle?.kind === 'image' && ovHandle.mode === 'ready' && ovHandle.image) {
          drawOverlayContent(
            ovHandle.image,
            ovHandle.image.naturalWidth,
            ovHandle.image.naturalHeight,
          );
        }

        if (radius > 0) {
          ctx.strokeStyle = 'rgba(255,255,255,0.28)';
          ctx.lineWidth = isCircular ? 3 : 2;
          if (isCircular) {
            const r = Math.min(ow, oh) / 2;
            ctx.beginPath();
            ctx.arc(ox + ow / 2, oy + oh / 2, r - 1.5, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            drawRoundedRectPath(ctx, ox, oy, ow, oh, radius);
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    };

    // 0. Behind-person overlays (e.g. presenter_cutout full-screen showcase behind the cut-out creator)
    for (const ov of behindOverlays) {
      drawSingleOverlay(ov);
    }

    // 1. Primary Narrative Layer
    const hasMainMatte = Boolean(
      frame.narrative?.clip.personMatte &&
        this.mainStream.currentFrame &&
        this.mainMatteStream.currentFrame,
    );

    if (frame.narrative && frame.narrative.asset.url) {
      const navClip = frame.narrative.clip;
      const layoutMode = navClip.layoutMode ?? 'full';
      const liveNav =
        this.liveTransform?.kind === 'narrative' &&
        this.liveTransform.clipId === navClip.id
          ? this.liveTransform
          : null;
      const baseZoom = liveNav?.scale ?? navClip.zoom ?? 1;
      const zoom = baseZoom * transitionZoom;
      const oxPct = liveNav?.x ?? navClip.offsetX ?? 0;
      const oyPct = liveNav?.y ?? navClip.offsetY ?? 0;
      const rotDeg = liveNav?.rotation ?? navClip.rotation ?? 0;
      const offsetX = (oxPct / 100) * W + transitionShiftX + transitionShakeX;
      const offsetY = (oyPct / 100) * H + transitionShakeY;

      // Determine destination rect for split-screen / reaction_top / presenter_front
      const splitRatio = navClip.splitRatio ?? (layoutMode === 'split_top' ? 0.42 : 0.5);
      let destX = 0;
      let destY = 0;
      let destW = W;
      let destH = H;
      if (layoutMode === 'split_bottom') {
        destY = H * splitRatio;
        destH = H * (1 - splitRatio);
      } else if (layoutMode === 'split_top') {
        destY = 0;
        destH = H * splitRatio;
      }

      const drawNavTransform = (drawFn: () => void) => {
        ctx.save();
        ctx.globalAlpha = transitionOpacity;
        if (layoutMode === 'split_bottom' || layoutMode === 'split_top') {
          ctx.beginPath();
          ctx.rect(destX, destY, destW, destH);
          ctx.clip();
        }
        const cx = destX + destW / 2;
        const cy = destY + destH / 2;
        ctx.translate(cx + offsetX, cy + offsetY);
        if (rotDeg !== 0) ctx.rotate((rotDeg * Math.PI) / 180);
        ctx.scale(zoom, zoom);
        ctx.translate(-cx, -cy);
        drawFn();
        ctx.restore();
      };

      const handle = this.assets.get(frame.narrative.asset.url);
      if (hasMainMatte && this.mainStream.currentFrame && this.mainMatteStream.currentFrame) {
        if (behindOverlays.length === 0) {
          // Recorte total: matte ON without a behind overlay means NO room —
          // clean dark backdrop (subject isolated), behind-text drawn on it.
          {
            const grad = ctx.createRadialGradient(W / 2, H * 0.42, 40, W / 2, H * 0.5, H * 0.65);
            grad.addColorStop(0, '#23232c');
            grad.addColorStop(1, '#0c0c10');
            ctx.fillStyle = grad;
            ctx.fillRect(destX, destY, destW, destH);
          }
          if (behindGraphics.length > 0) {
            behindGraphics.forEach((g) => {
              const liveG =
                this.liveTransform?.kind === 'graphic' && this.liveTransform.clipId === g.id
                  ? this.liveTransform
                  : null;
              this.drawHookGraphic(
                ctx,
                g.text,
                g.styleId,
                W,
                W / 2 + ((liveG?.x ?? g.x ?? 0) / 100) * W,
                H * (0.5 + ((liveG?.y ?? g.y ?? -32) / 100)),
                liveG?.scale ?? g.scale ?? 1,
                liveG?.rotation ?? g.rotation ?? 0,
                g.color,
                g.fontFamily,
              );
            });
          }
        }
        const cut = this.composeMatteCutout(
          this.mainStream.currentFrame.canvas,
          this.mainMatteStream.currentFrame.canvas,
          W,
          H,
        );
        if (cut) {
          drawNavTransform(() => {
            drawCoverImage(ctx, cut, cut.width, cut.height, destX, destY, destW, destH);
          });
        }
      } else {
        drawNavTransform(() => {
          if (frame.narrative!.asset.kind === 'video') {
            const navCanvas =
              this.mainStream.currentFrame?.canvas ??
              (handle?.kind === 'video' ? handle.firstFrame?.canvas : null);
            if (navCanvas) {
              drawCoverImage(ctx, navCanvas, navCanvas.width, navCanvas.height, destX, destY, destW, destH);
            } else if (
              handle?.kind === 'video' &&
              handle.fallbackVideo &&
              handle.fallbackVideo.readyState >= 2
            ) {
              drawCoverImage(
                ctx,
                handle.fallbackVideo,
                handle.fallbackVideo.videoWidth,
                handle.fallbackVideo.videoHeight,
                destX,
                destY,
                destW,
                destH,
              );
            }
          } else if (handle?.kind === 'image' && handle.mode === 'ready' && handle.image) {
            drawCoverImage(
              ctx,
              handle.image,
              handle.image.naturalWidth,
              handle.image.naturalHeight,
              destX,
              destY,
              destW,
              destH,
            );
          }
        });
      }

      // Subtle clean divider bar for split-screen / reaction-top
      if (layoutMode === 'split_bottom' || layoutMode === 'split_top') {
        const lineY = H * splitRatio;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(0, lineY - 2, W, 4);
        ctx.restore();
      }
    }

    // 2. Composite Front Media Overlay Layers (B-roll / Split-screen / PiP / Collages)
    for (const ov of frontOverlays) {
      drawSingleOverlay(ov);
    }

    // 3. Flash transition overlay
    if (tr?.effect === 'flash') {
      ctx.save();
      ctx.fillStyle = `rgba(255,255,255,${Math.sin(tr.progress * Math.PI) * 0.75})`;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    // 4. Hook / Graphic Overlays (front graphics, plus behind graphics if no main matte)
    // Custom HTML elements are never drawn as canvas text: their block.text is
    // only a fallback label, the HTML overlay owns the pixels.
    const remainingGraphics = (hasMainMatte ? frontGraphics : activeGraphics).filter(
      (g) => !('html' in g && Boolean((g as { html?: unknown }).html)),
    );
    if (remainingGraphics.length > 0) {
      remainingGraphics.forEach((g) => {
        const liveG =
          this.liveTransform?.kind === 'graphic' && this.liveTransform.clipId === g.id
            ? this.liveTransform
            : null;
        const xPct = liveG?.x ?? g.x ?? 0;
        const yPct = liveG?.y ?? g.y ?? -32;
        const scale = liveG?.scale ?? g.scale ?? 1;
        const rot = liveG?.rotation ?? g.rotation ?? 0;
        this.drawHookGraphic(
          ctx,
          g.text,
          g.styleId,
          W,
          W / 2 + (xPct / 100) * W,
          H * (0.5 + yPct / 100),
          scale,
          rot,
          g.color,
          g.fontFamily,
        );
      });
    }

    // 5. Managed Captions Overlay
    if (frame.caption && frame.caption.text.trim()) {
      const liveC =
        this.liveTransform?.kind === 'caption' && this.liveTransform.clipId === frame.caption.id
          ? this.liveTransform
          : null;
      const ct = frame.captionTransform;
      this.drawCaption(
        ctx,
        frame.caption.text,
        frame.captionStyleId,
        W,
        H,
        liveC?.x ?? ct.x ?? 0,
        liveC?.y ?? ct.y ?? 0,
        liveC?.scale ?? ct.scale ?? 1,
        liveC?.rotation ?? ct.rotation ?? 0,
        ct.color,
        ct.fontFamily,
        frame.caption.activeWordIndex,
        Math.max(0, this.currentSec - frame.caption.startSec),
        Math.max(0.15, frame.caption.endSec - frame.caption.startSec),
      );
    }

    ctx.restore();
  }

  private drawHookGraphic(
    ctx: CanvasRenderingContext2D,
    rawText: string,
    styleId: string,
    W: number,
    centerX: number,
    centerY: number,
    scale: number,
    rotationDeg: number,
    customColor?: string,
    customFontFamily?: string,
  ): void {
    const text = styleId === 'caps' ? rawText.toUpperCase() : rawText;
    const maxWidth = W - 72;
    ctx.save();
    ctx.translate(centerX, centerY);
    if (rotationDeg !== 0) {
      ctx.rotate((rotationDeg * Math.PI) / 180);
    }
    if (scale !== 1) {
      ctx.scale(scale, scale);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const fontStack = resolveFontStack(
      customFontFamily,
      styleId === 'editorial'
        ? 'Georgia, "Times New Roman", serif'
        : '-apple-system, BlinkMacSystemFont, "Inter", sans-serif',
    );

    if (styleId === 'editorial') {
      ctx.font = `italic 600 44px ${fontStack}`;
    } else if (styleId === 'pop') {
      ctx.font = `900 34px ${fontStack}`;
    } else if (styleId === 'caps') {
      ctx.font = `800 36px ${fontStack}`;
    } else {
      ctx.font = `900 44px ${fontStack}`;
    }

    const lines = wrapTextLines(ctx, text, maxWidth);
    const lineHeight = styleId === 'pop' ? 44 : 52;
    const blockHeight = lines.length * lineHeight;

    if (styleId === 'pop') {
      const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 80);
      const boxW = Math.min(maxWidth + 32, maxLineW + 44);
      const boxH = blockHeight + 24;
      ctx.rotate((-2 * Math.PI) / 180);
      ctx.fillStyle = customColor || '#ff7833';
      ctx.strokeStyle = '#fce588';
      ctx.lineWidth = 4;
      drawRoundedRectPath(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 24);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0b0b0e';
      lines.forEach((line, idx) => {
        const y = -blockHeight / 2 + lineHeight / 2 + idx * lineHeight;
        ctx.fillText(line, 0, y);
      });
      ctx.restore();
      return;
    }

    ctx.shadowColor = 'rgba(0,0,0,0.72)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;

    lines.forEach((line, idx) => {
      const y = -blockHeight / 2 + lineHeight / 2 + idx * lineHeight;
      if (styleId === 'outline') {
        ctx.strokeStyle = customColor || '#ffffff';
        ctx.lineWidth = 3;
        ctx.strokeText(line, 0, y);
      } else {
        ctx.fillStyle = customColor || (styleId === 'bold' ? '#fce588' : '#ffffff');
        ctx.fillText(line, 0, y);
      }
    });

    ctx.restore();
  }

  private drawCaption(
    ctx: CanvasRenderingContext2D,
    rawText: string,
    styleId: string,
    W: number,
    H: number,
    xPct: number,
    yPct: number,
    scale: number,
    rotationDeg: number,
    customColor?: string,
    customFontFamily?: string,
    activeWordIndex?: number,
    elapsedSec = 1,
    durationSec = 1,
  ): void {
    const text =
      styleId === 'pop_yellow' || styleId === 'karaoke' || styleId === 'hormozi'
        ? rawText.toUpperCase()
        : rawText;
    ctx.save();
    const fontStack = resolveFontStack(customFontFamily);
    ctx.font =
      styleId === 'minimal'
        ? `600 24px ${fontStack}`
        : styleId === 'pop_yellow' || styleId === 'karaoke' || styleId === 'hormozi'
          ? `900 30px ${fontStack}`
          : `700 26px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const maxWidth = W - 96;
    const lines = wrapTextLines(ctx, text, maxWidth);
    if (lines.length === 0) {
      ctx.restore();
      return;
    }

    const lineHeight =
      styleId === 'pop_yellow' || styleId === 'karaoke' || styleId === 'hormozi' ? 40 : 34;
    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const padX = 24;
    const padY = 14;
    const boxW = Math.min(W - 48, maxLineW + padX * 2);
    const boxH = lines.length * lineHeight + padY * 2;
    const cx = W / 2 + (xPct / 100) * W;
    const cy = H * 0.87 + (yPct / 100) * H;

    // Snappy 140ms spring pop-in on every caption entrance (scale 0.78 -> 1.07 -> 1.0 + upward snap).
    const popDur = 0.14;
    let popScale = 1;
    let popDy = 0;
    if (elapsedSec < popDur) {
      const p = Math.max(0, Math.min(1, elapsedSec / popDur));
      // Overshoot back-out curve
      const c1 = 2.1;
      const c3 = c1 + 1;
      const eased = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
      popScale = 0.78 + 0.22 * eased;
      popDy = (1 - Math.min(1, p * 1.4)) * 10;
      ctx.globalAlpha = Math.min(1, p * 2.5);
    }

    ctx.translate(cx, cy + popDy);
    if (rotationDeg !== 0) {
      ctx.rotate((rotationDeg * Math.PI) / 180);
    }
    const finalScale = scale * popScale;
    if (finalScale !== 1) {
      ctx.scale(finalScale, finalScale);
    }

    if (styleId === 'minimal') {
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = customColor || '#ffffff';
      lines.forEach((line, idx) => {
        const y = -boxH / 2 + padY + lineHeight / 2 + idx * lineHeight;
        ctx.fillText(line, 0, y);
      });
    } else if (styleId === 'pop_yellow') {
      ctx.fillStyle = customColor || '#fce588';
      drawRoundedRectPath(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 16);
      ctx.fill();
      ctx.fillStyle = '#0b0b0e';
      lines.forEach((line, idx) => {
        const y = -boxH / 2 + padY + lineHeight / 2 + idx * lineHeight;
        ctx.fillText(line, 0, y);
      });
    } else if (styleId === 'hormozi') {
      // Viral dynamic captions: hard offset black shadow + crisp outline + active-word pop & highlight.
      const words = text.split(/\s+/).filter(Boolean);
      const computedActive =
        activeWordIndex !== undefined && activeWordIndex >= 0 && activeWordIndex < words.length
          ? activeWordIndex
          : words.length > 0
            ? Math.min(words.length - 1, Math.floor((Math.max(0, elapsedSec) / Math.max(0.15, durationSec)) * words.length))
            : -1;
      const spaceW = ctx.measureText(' ').width;
      const lineIdxs: number[][] = [];
      let cur: number[] = [];
      let curW = 0;
      words.forEach((wd, wi) => {
        const wW = ctx.measureText(wd).width;
        const add = (cur.length > 0 ? spaceW : 0) + wW;
        if (cur.length > 0 && curW + add > maxWidth) {
          lineIdxs.push(cur);
          cur = [wi];
          curW = wW;
        } else {
          cur.push(wi);
          curW += add;
        }
      });
      if (cur.length > 0) lineIdxs.push(cur);

      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0b0b0e';
      ctx.lineWidth = 8;
      lineIdxs.forEach((idxs, li) => {
        const y = -boxH / 2 + padY + lineHeight / 2 + li * lineHeight;
        const lineW =
          idxs.reduce((acc, wi) => acc + ctx.measureText(words[wi] ?? '').width, 0) +
          spaceW * Math.max(0, idxs.length - 1);
        let x = -lineW / 2;
        idxs.forEach((wi) => {
          const wd = words[wi] ?? '';
          const wW = ctx.measureText(wd).width;
          const isActive = wi === computedActive;
          ctx.save();
          ctx.translate(x + wW / 2, y);
          if (isActive) ctx.scale(1.12, 1.12);
          // Hard editorial offset drop shadow (IG / Digital Spaghetti style)
          ctx.fillStyle = '#0b0b0e';
          ctx.fillText(wd, 4, 4);
          ctx.strokeText(wd, 0, 0);
          ctx.fillStyle = isActive ? customColor || '#FFE45C' : '#FFFDF5';
          ctx.fillText(wd, 0, 0);
          ctx.restore();
          x += wW + spaceW;
        });
      });
    } else if (styleId === 'karaoke') {
      ctx.fillStyle = customColor || 'rgba(123, 75, 255, 0.92)';
      drawRoundedRectPath(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 18);
      ctx.fill();
      // Karaoke: highlight the word sounding now, TikTok style.
      const karaokeWords = text.split(/\s+/).filter(Boolean);
      const active =
        activeWordIndex !== undefined &&
        activeWordIndex >= 0 &&
        activeWordIndex < karaokeWords.length &&
        karaokeWords.length === lines.join(' ').split(/\s+/).filter(Boolean).length
          ? activeWordIndex
          : -1;
      if (active < 0) {
        ctx.fillStyle = '#ffffff';
        lines.forEach((line, idx) => {
          const y = -boxH / 2 + padY + lineHeight / 2 + idx * lineHeight;
          ctx.fillText(line, 0, y);
        });
      } else {
        // Greedy wrap tracking global word indices (mirrors wrapTextLines).
        const spaceW = ctx.measureText(' ').width;
        const lineIdxs: number[][] = [];
        let cur: number[] = [];
        let curW = 0;
        karaokeWords.forEach((wd, wi) => {
          const wW = ctx.measureText(wd).width;
          const add = (cur.length > 0 ? spaceW : 0) + wW;
          if (cur.length > 0 && curW + add > maxWidth) {
            lineIdxs.push(cur);
            cur = [wi];
            curW = wW;
          } else {
            cur.push(wi);
            curW += add;
          }
        });
        if (cur.length > 0) lineIdxs.push(cur);
        const prevAlign = ctx.textAlign;
        ctx.textAlign = 'left';
        lineIdxs.forEach((idxs, li) => {
          const y = -boxH / 2 + padY + lineHeight / 2 + li * lineHeight;
          const lineW =
            idxs.reduce((acc, wi) => acc + ctx.measureText(karaokeWords[wi] ?? '').width, 0) +
            spaceW * Math.max(0, idxs.length - 1);
          let x = -lineW / 2;
          idxs.forEach((wi) => {
            const wd = karaokeWords[wi] ?? '';
            ctx.fillStyle = wi === active ? '#FFE45C' : '#ffffff';
            ctx.fillText(wd, x, y);
            x += ctx.measureText(wd).width + spaceW;
          });
        });
        ctx.textAlign = prevAlign;
      }
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      drawRoundedRectPath(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 18);
      ctx.fill();
      ctx.fillStyle = customColor || '#ffffff';
      lines.forEach((line, idx) => {
        const y = -boxH / 2 + padY + lineHeight / 2 + idx * lineHeight;
        ctx.fillText(line, 0, y);
      });
    }

    ctx.restore();
  }
}
