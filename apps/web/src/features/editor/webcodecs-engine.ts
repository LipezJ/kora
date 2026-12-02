import {
  ALL_FORMATS,
  AudioBufferSink,
  CanvasSink,
  Input,
  UrlSource,
  type WrappedCanvas,
} from 'mediabunny';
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
}

interface VideoAssetHandle {
  kind: 'video';
  url: string;
  mode: 'loading' | 'webcodecs' | 'fallback' | 'error';
  firstTimestamp: number;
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
  generationId: number;
  gainNode: GainNode | null;
  activeNodes: Set<AudioBufferSourceNode>;
  generator: AsyncGenerator<{ buffer: AudioBuffer; timestamp: number; duration: number }, void, unknown> | null;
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
    generationId: 0,
    gainNode: null,
    activeNodes: new Set(),
    generator: null,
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
) {
  if (srcW <= 0 || srcH <= 0) return;
  const srcRatio = srcW / srcH;
  const destRatio = destW / destH;
  let drawW = destW;
  let drawH = destH;
  let offsetX = destX;
  let offsetY = destY;

  if (srcRatio > destRatio) {
    drawW = destH * srcRatio;
    offsetX = destX - (drawW - destW) / 2;
  } else {
    drawH = destW / srcRatio;
    offsetY = destY - (drawH - destH) / 2;
  }
  ctx.drawImage(source, offsetX, offsetY, drawW, drawH);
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
  private playing = false;
  private muted = false;
  private currentSec = 0;
  private disposed = false;

  private assets = new Map<string, AssetHandle>();
  private mainStream: VideoLayerStream = createEmptyVideoStream();
  private overlayStream: VideoLayerStream = createEmptyVideoStream();

  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private narrativeAudio: AudioStreamState = createEmptyAudioStream();
  private trackAudio: AudioStreamState = createEmptyAudioStream();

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

  public setTimeline(timeline: ParsedTimeline): void {
    this.timeline = timeline;
    this.syncAssets(timeline);
    this.resetVideoStream(this.mainStream);
    this.resetVideoStream(this.overlayStream);
    this.stopAudioStream(this.narrativeAudio);
    this.stopAudioStream(this.trackAudio);
    this.renderAt(this.currentSec);
  }

  public setDraftHook(draftHook: DraftHookPreview | null): void {
    this.draftHook = draftHook;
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
      this.cancelVideoGenerator(this.overlayStream);
      this.stopAudioStream(this.narrativeAudio);
      this.stopAudioStream(this.trackAudio);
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
      );
    } else {
      this.cancelVideoGenerator(this.mainStream);
      this.mainStream.clipKey = null;
      this.stopAudioStream(this.narrativeAudio);
    }

    // 2. Update B-roll / PiP overlay video layer
    if (frame.mediaOverlay && frame.mediaOverlay.asset.kind === 'video' && frame.mediaOverlay.asset.url) {
      this.updateVideoStream(
        this.overlayStream,
        `${frame.mediaOverlay.clip.id}:${frame.mediaOverlay.asset.url}`,
        frame.mediaOverlay.asset.url,
        frame.mediaOverlay.sourceTimeSec,
        frame.mediaOverlay.clip.sourceInSec + frame.mediaOverlay.clip.durationSec,
      );
    } else {
      this.cancelVideoGenerator(this.overlayStream);
      this.overlayStream.clipKey = null;
    }

    // 3. Update background / voiceover audio track
    const activeAudio = frame.audio[0];
    if (activeAudio && activeAudio.asset.url) {
      this.updateAudioForClip(
        this.trackAudio,
        `${activeAudio.clip.id}:${activeAudio.asset.url}`,
        activeAudio.asset.url,
        activeAudio.sourceTimeSec,
        activeAudio.clip.sourceInSec + activeAudio.clip.durationSec,
        activeAudio.clip.muted,
        activeAudio.clip.volume,
      );
    } else {
      this.stopAudioStream(this.trackAudio);
    }

    // 4. Composite everything onto the single canvas immediately
    this.drawComposite(frame);
  }

  public dispose(): void {
    this.disposed = true;
    this.playing = false;
    this.resetVideoStream(this.mainStream);
    this.resetVideoStream(this.overlayStream);
    this.stopAudioStream(this.narrativeAudio);
    this.stopAudioStream(this.trackAudio);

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
    for (const asset of Object.values(timeline.assets)) {
      if (!asset.url) continue;
      activeUrls.add(asset.url);
      if (!this.assets.has(asset.url)) {
        this.loadAsset(asset);
      }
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

    const handle: VideoAssetHandle = { kind: 'video', url, mode: 'loading', firstTimestamp: 0 };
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
          handle.canvasSink = new CanvasSink(videoTrack, {
            width: PREVIEW_WIDTH,
            height: PREVIEW_HEIGHT,
            fit: 'cover',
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
    stream.generationId += 1;
    stream.clipKey = null;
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
  }

  private updateAudioForClip(
    stream: AudioStreamState,
    clipKey: string,
    assetUrl: string,
    sourceTimeSec: number,
    sourceEndSec: number,
    clipMuted: boolean,
    volume: number,
  ): void {
    if (!this.playing || clipMuted) {
      if (stream.clipKey !== null) {
        this.stopAudioStream(stream);
      }
      return;
    }

    const handle = this.assets.get(assetUrl);
    if (!handle) return;

    if (handle.kind === 'audio' && handle.mode === 'fallback' && handle.fallbackAudio) {
      const el = handle.fallbackAudio;
      el.muted = this.muted;
      el.volume = Math.min(1, Math.max(0, volume));
      if (Math.abs(el.currentTime - sourceTimeSec) > 0.25) {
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

    const audioSink =
      handle.kind === 'video' || handle.kind === 'audio' ? handle.audioSink : undefined;
    if (!audioSink || !this.audioCtx || !this.masterGain) return;

    if (stream.clipKey === clipKey) {
      if (stream.gainNode) {
        stream.gainNode.gain.setTargetAtTime(
          Math.min(1, Math.max(0, volume)),
          this.audioCtx.currentTime,
          0.02,
        );
      }
      return;
    }

    // Start new Web Audio chunk pump for this clip
    this.stopAudioStream(stream);
    stream.clipKey = clipKey;
    const genId = stream.generationId;

    if (!stream.gainNode) {
      stream.gainNode = this.audioCtx.createGain();
      stream.gainNode.connect(this.masterGain);
    }
    stream.gainNode.gain.value = Math.min(1, Math.max(0, volume));

    const safeStart = Math.max(0, sourceTimeSec);
    const safeEnd = sourceEndSec > safeStart ? sourceEndSec : undefined;
    const gen = audioSink.buffers(safeStart, safeEnd);
    stream.generator = gen;

    const anchorCtxTime = this.audioCtx.currentTime + 0.02;
    const anchorSourceTime = safeStart;

    void (async () => {
      try {
        for await (const wrapped of gen) {
          if (this.disposed || !this.playing || stream.generationId !== genId || !this.audioCtx) {
            break;
          }

          const scheduledTime = anchorCtxTime + (wrapped.timestamp - anchorSourceTime);
          const now = this.audioCtx.currentTime;

          // Throttle lookahead to ~0.5s ahead so mobile RAM stays tiny
          if (scheduledTime > now + 0.5) {
            const waitMs = Math.min(200, Math.max(20, (scheduledTime - now - 0.35) * 1000));
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            if (this.disposed || !this.playing || stream.generationId !== genId || !this.audioCtx) {
              break;
            }
          }

          const currentNow = this.audioCtx.currentTime;
          if (scheduledTime + wrapped.duration <= currentNow) {
            continue;
          }

          const sourceNode = this.audioCtx.createBufferSource();
          sourceNode.buffer = wrapped.buffer;
          sourceNode.connect(stream.gainNode!);
          stream.activeNodes.add(sourceNode);
          sourceNode.onended = () => {
            stream.activeNodes.delete(sourceNode);
            sourceNode.disconnect();
          };

          if (scheduledTime < currentNow) {
            const offset = currentNow - scheduledTime;
            sourceNode.start(currentNow, offset);
          } else {
            sourceNode.start(scheduledTime);
          }
        }
      } catch {
        // Generator cancelled or disposed
      }
    })();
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

    // 1. Primary Narrative Layer
    if (frame.narrative && frame.narrative.asset.url) {
      const zoom = (frame.narrative.clip.zoom ?? 1) * transitionZoom;
      const offsetX = ((frame.narrative.clip.offsetX ?? 0) / 100) * W + transitionShiftX;
      const offsetY = ((frame.narrative.clip.offsetY ?? 0) / 100) * H;

      ctx.save();
      ctx.globalAlpha = transitionOpacity;
      ctx.translate(W / 2 + offsetX, H / 2 + offsetY);
      ctx.scale(zoom, zoom);
      ctx.translate(-W / 2, -H / 2);

      const handle = this.assets.get(frame.narrative.asset.url);
      if (frame.narrative.asset.kind === 'video') {
        if (this.mainStream.currentFrame) {
          ctx.drawImage(this.mainStream.currentFrame.canvas, 0, 0, W, H);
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
            0,
            0,
            W,
            H,
          );
        }
      } else if (handle?.kind === 'image' && handle.mode === 'ready' && handle.image) {
        drawCoverImage(
          ctx,
          handle.image,
          handle.image.naturalWidth,
          handle.image.naturalHeight,
          0,
          0,
          W,
          H,
        );
      }
      ctx.restore();
    }

    // 2. Composite Media Overlay Layer (B-roll / Split-screen / PiP bubble)
    if (frame.mediaOverlay && frame.mediaOverlay.asset.url) {
      const pip = frame.mediaOverlay.clip.pipLayout;
      const ox = (pip?.x ?? 0.62) * W;
      const oy = (pip?.y ?? 0.62) * H;
      const ow = (pip?.width ?? 0.32) * W;
      const oh = (pip?.height ?? 0.28) * H;
      const radius = (pip?.borderRadius ?? 16) * 1.5;

      ctx.save();
      drawRoundedRectPath(ctx, ox, oy, ow, oh, radius);
      ctx.clip();

      const ovHandle = this.assets.get(frame.mediaOverlay.asset.url);
      if (frame.mediaOverlay.asset.kind === 'video') {
        if (this.overlayStream.currentFrame) {
          drawCoverImage(
            ctx,
            this.overlayStream.currentFrame.canvas,
            this.overlayStream.currentFrame.canvas.width,
            this.overlayStream.currentFrame.canvas.height,
            ox,
            oy,
            ow,
            oh,
          );
        } else if (
          ovHandle?.kind === 'video' &&
          ovHandle.fallbackVideo &&
          ovHandle.fallbackVideo.readyState >= 2
        ) {
          drawCoverImage(
            ctx,
            ovHandle.fallbackVideo,
            ovHandle.fallbackVideo.videoWidth,
            ovHandle.fallbackVideo.videoHeight,
            ox,
            oy,
            ow,
            oh,
          );
        }
      } else if (ovHandle?.kind === 'image' && ovHandle.mode === 'ready' && ovHandle.image) {
        drawCoverImage(
          ctx,
          ovHandle.image,
          ovHandle.image.naturalWidth,
          ovHandle.image.naturalHeight,
          ox,
          oy,
          ow,
          oh,
        );
      }

      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 2;
      drawRoundedRectPath(ctx, ox, oy, ow, oh, radius);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Flash transition overlay
    if (tr?.effect === 'flash') {
      ctx.save();
      ctx.fillStyle = `rgba(255,255,255,${Math.sin(tr.progress * Math.PI) * 0.75})`;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    // 4. Hook / Graphic Overlays (including live draft hook)
    const activeGraphics =
      this.draftHook && this.draftHook.text.trim()
        ? [{ id: '__draft__', text: this.draftHook.text, styleId: this.draftHook.styleId }]
        : frame.graphics;

    if (activeGraphics.length > 0) {
      let cursorY = 128;
      for (const g of activeGraphics) {
        cursorY = this.drawHookGraphic(ctx, g.text, g.styleId, W, cursorY) + 18;
      }
    }

    // 5. Managed Captions Overlay
    if (frame.caption && frame.caption.text.trim()) {
      this.drawCaption(ctx, frame.caption.text, frame.captionStyleId, W, H);
    }

    ctx.restore();
  }

  private drawHookGraphic(
    ctx: CanvasRenderingContext2D,
    rawText: string,
    styleId: string,
    W: number,
    startY: number,
  ): number {
    const text = styleId === 'caps' ? rawText.toUpperCase() : rawText;
    const maxWidth = W - 72;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (styleId === 'editorial') {
      ctx.font = 'italic 600 44px Georgia, "Times New Roman", serif';
    } else if (styleId === 'pop') {
      ctx.font = '900 34px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    } else if (styleId === 'caps') {
      ctx.font = '800 36px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    } else {
      ctx.font = '900 44px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    }

    const lines = wrapTextLines(ctx, text, maxWidth);
    const lineHeight = styleId === 'pop' ? 44 : 52;
    const blockHeight = lines.length * lineHeight;

    if (styleId === 'pop') {
      const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 80);
      const boxW = Math.min(maxWidth + 32, maxLineW + 44);
      const boxH = blockHeight + 24;
      ctx.translate(W / 2, startY + boxH / 2);
      ctx.rotate((-2 * Math.PI) / 180);
      ctx.fillStyle = '#ff7833';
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
      return startY + boxH;
    }

    ctx.shadowColor = 'rgba(0,0,0,0.72)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;

    lines.forEach((line, idx) => {
      const y = startY + lineHeight / 2 + idx * lineHeight;
      if (styleId === 'outline') {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.strokeText(line, W / 2, y);
      } else {
        ctx.fillStyle = styleId === 'bold' ? '#fce588' : '#ffffff';
        ctx.fillText(line, W / 2, y);
      }
    });

    ctx.restore();
    return startY + blockHeight;
  }

  private drawCaption(
    ctx: CanvasRenderingContext2D,
    rawText: string,
    styleId: string,
    W: number,
    H: number,
  ): void {
    const text = styleId === 'pop_yellow' || styleId === 'karaoke' ? rawText.toUpperCase() : rawText;
    ctx.save();
    ctx.font =
      styleId === 'minimal'
        ? '600 24px -apple-system, BlinkMacSystemFont, "Inter", sans-serif'
        : styleId === 'pop_yellow' || styleId === 'karaoke'
          ? '900 28px -apple-system, BlinkMacSystemFont, "Inter", sans-serif'
          : '700 26px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const maxWidth = W - 96;
    const lines = wrapTextLines(ctx, text, maxWidth);
    if (lines.length === 0) {
      ctx.restore();
      return;
    }

    const lineHeight = styleId === 'pop_yellow' || styleId === 'karaoke' ? 38 : 34;
    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const padX = 24;
    const padY = 14;
    const boxW = Math.min(W - 48, maxLineW + padX * 2);
    const boxH = lines.length * lineHeight + padY * 2;
    const boxX = (W - boxW) / 2;
    const boxY = H - 72 - boxH;

    if (styleId === 'minimal') {
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = '#ffffff';
      lines.forEach((line, idx) => {
        const y = boxY + padY + lineHeight / 2 + idx * lineHeight;
        ctx.fillText(line, W / 2, y);
      });
    } else if (styleId === 'pop_yellow') {
      ctx.fillStyle = '#fce588';
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 16);
      ctx.fill();
      ctx.fillStyle = '#0b0b0e';
      lines.forEach((line, idx) => {
        const y = boxY + padY + lineHeight / 2 + idx * lineHeight;
        ctx.fillText(line, W / 2, y);
      });
    } else if (styleId === 'karaoke') {
      ctx.fillStyle = 'rgba(123, 75, 255, 0.92)';
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 18);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      lines.forEach((line, idx) => {
        const y = boxY + padY + lineHeight / 2 + idx * lineHeight;
        ctx.fillText(line, W / 2, y);
      });
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 18);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      lines.forEach((line, idx) => {
        const y = boxY + padY + lineHeight / 2 + idx * lineHeight;
        ctx.fillText(line, W / 2, y);
      });
    }

    ctx.restore();
  }
}
