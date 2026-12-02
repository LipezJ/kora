import { ALL_FORMATS, CanvasSink, Input, UrlSource } from 'mediabunny';

const FILMSTRIP_FRAME_COUNT = 6;
const FRAME_W = 72;
const FRAME_H = 128;

const cache = new Map<string, string[]>();
const inflight = new Map<string, Promise<string[]>>();

/**
 * Extracts a lightweight strip of real video frames (JPEG data URLs) for a video asset
 * using WebCodecs (`mediabunny`), with an HTMLVideoElement fallback. Cached per URL.
 */
export async function getFilmstripFrames(url: string, durationHintSec?: number): Promise<string[]> {
  const cached = cache.get(url);
  if (cached) return cached;

  const existing = inflight.get(url);
  if (existing) return existing;

  const job = extractFrames(url, durationHintSec)
    .then((frames) => {
      if (frames.length > 0) {
        cache.set(url, frames);
      }
      return frames;
    })
    .finally(() => {
      inflight.delete(url);
    });

  inflight.set(url, job);
  return job;
}

export function getCachedFilmstripFrames(url: string): string[] | undefined {
  return cache.get(url);
}

async function extractFrames(url: string, durationHintSec?: number): Promise<string[]> {
  if (typeof VideoDecoder !== 'undefined') {
    let input: Input | null = null;
    try {
      input = new Input({
        formats: ALL_FORMATS,
        source: new UrlSource(url),
      });
      const videoTrack = await input.getPrimaryVideoTrack();
      if (videoTrack && (await videoTrack.canDecode())) {
        const firstTsRaw = await videoTrack.getFirstTimestamp().catch(() => 0);
        const firstTs = Number.isFinite(firstTsRaw) && firstTsRaw > 0 ? firstTsRaw : 0;
        const metaDur = await input.getDurationFromMetadata().catch(() => null);
        const totalDur = Math.max(0.4, metaDur ?? durationHintSec ?? 3);
        const count = Math.min(FILMSTRIP_FRAME_COUNT, Math.max(2, Math.ceil(totalDur * 1.2)));
        const timestamps: number[] = [];
        for (let i = 0; i < count; i++) {
          const t =
            count === 1
              ? firstTs
              : firstTs + (i / count) * Math.max(0.2, totalDur - firstTs - 0.1);
          timestamps.push(Number(t.toFixed(3)));
        }

        const sink = new CanvasSink(videoTrack, {
          width: FRAME_W,
          height: FRAME_H,
          fit: 'cover',
          poolSize: 1,
        });

        const frames: string[] = [];
        for await (const wrapped of sink.canvasesAtTimestamps(timestamps)) {
          if (!wrapped) continue;
          const canvas = wrapped.canvas;
          if (canvas instanceof HTMLCanvasElement) {
            frames.push(canvas.toDataURL('image/jpeg', 0.65));
          } else {
            const tmp = document.createElement('canvas');
            tmp.width = FRAME_W;
            tmp.height = FRAME_H;
            const ctx = tmp.getContext('2d');
            if (ctx) {
              ctx.drawImage(canvas, 0, 0, FRAME_W, FRAME_H);
              frames.push(tmp.toDataURL('image/jpeg', 0.65));
            }
          }
        }
        input.dispose();
        if (frames.length > 0) return frames;
      } else {
        input.dispose();
      }
    } catch {
      input?.dispose();
    }
  }

  return extractFramesFallback(url);
}

function extractFramesFallback(url: string): Promise<string[]> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'metadata';

    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
    };

    const timer = window.setTimeout(() => {
      cleanup();
      resolve([]);
    }, 5000);

    video.addEventListener(
      'loadeddata',
      () => {
        window.clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = FRAME_W;
          canvas.height = FRAME_H;
          const ctx = canvas.getContext('2d');
          if (ctx && video.videoWidth > 0 && video.videoHeight > 0) {
            ctx.drawImage(video, 0, 0, FRAME_W, FRAME_H);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
            cleanup();
            resolve([dataUrl]);
            return;
          }
        } catch {
          // ignore
        }
        cleanup();
        resolve([]);
      },
      { once: true },
    );

    video.addEventListener(
      'error',
      () => {
        window.clearTimeout(timer);
        cleanup();
        resolve([]);
      },
      { once: true },
    );
  });
}
