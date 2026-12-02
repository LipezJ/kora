import { ALL_FORMATS, CanvasSink, Input, UrlSource } from 'mediabunny';

const FILMSTRIP_FRAME_COUNT = 6;
const FRAME_W = 72;
const FRAME_H = 128;

const cache = new Map<string, string[]>();
const inflight = new Map<string, Promise<string[]>>();

// Serialize filmstrip extraction (1 decoder at a time) so it never starves the live preview VideoDecoder
let queueTail: Promise<void> = Promise.resolve();
function enqueueExtraction<T>(task: () => Promise<T>): Promise<T> {
  const run = queueTail.then(task, task);
  queueTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function filmstripKey(url: string, matteUrl?: string | null): string {
  return matteUrl ? `${url}::matte::${matteUrl}` : url;
}

/**
 * Extracts a lightweight strip of real video frames (JPEG or transparent PNG when matteUrl is set)
 * for a video asset using WebCodecs (`mediabunny`), with an HTMLVideoElement fallback. Cached per key.
 */
export async function getFilmstripFrames(
  url: string,
  durationHintSec?: number,
  matteUrl?: string | null,
): Promise<string[]> {
  const key = filmstripKey(url, matteUrl);
  const cached = cache.get(key);
  if (cached) return cached;

  const existing = inflight.get(key);
  if (existing) return existing;

  const job = enqueueExtraction(() => extractFrames(url, durationHintSec, matteUrl))
    .then((frames) => {
      if (frames.length > 0) {
        cache.set(key, frames);
      }
      return frames;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, job);
  return job;
}

export function getCachedFilmstripFrames(url: string, matteUrl?: string | null): string[] | undefined {
  return cache.get(filmstripKey(url, matteUrl));
}

async function extractFrames(
  url: string,
  durationHintSec?: number,
  matteUrl?: string | null,
): Promise<string[]> {
  if (typeof VideoDecoder !== 'undefined') {
    let input: Input | null = null;
    let matteInput: Input | null = null;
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

        // Optional grayscale matte video for transparent cutout filmstrip frames
        let matteSink: CanvasSink | null = null;
        if (matteUrl) {
          try {
            matteInput = new Input({
              formats: ALL_FORMATS,
              source: new UrlSource(matteUrl),
            });
            const matteTrack = await matteInput.getPrimaryVideoTrack();
            if (matteTrack && (await matteTrack.canDecode())) {
              matteSink = new CanvasSink(matteTrack, {
                width: FRAME_W,
                height: FRAME_H,
                fit: 'cover',
                poolSize: 1,
              });
            }
          } catch {
            matteInput?.dispose();
            matteInput = null;
          }
        }

        const frames: string[] = [];
        if (matteSink) {
          const srcCanvas = document.createElement('canvas');
          srcCanvas.width = FRAME_W;
          srcCanvas.height = FRAME_H;
          const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
          const mCanvas = document.createElement('canvas');
          mCanvas.width = FRAME_W;
          mCanvas.height = FRAME_H;
          const mCtx = mCanvas.getContext('2d', { willReadFrequently: true });

          if (srcCtx && mCtx) {
            for (const ts of timestamps) {
              const [srcWrapped, matteWrapped] = await Promise.all([
                sink.getCanvas(ts).catch(() => null),
                matteSink.getCanvas(ts).catch(() => null),
              ]);
              if (!srcWrapped) continue;
              srcCtx.clearRect(0, 0, FRAME_W, FRAME_H);
              srcCtx.drawImage(srcWrapped.canvas, 0, 0, FRAME_W, FRAME_H);
              if (matteWrapped) {
                mCtx.clearRect(0, 0, FRAME_W, FRAME_H);
                mCtx.drawImage(matteWrapped.canvas, 0, 0, FRAME_W, FRAME_H);
                const sd = srcCtx.getImageData(0, 0, FRAME_W, FRAME_H);
                const md = mCtx.getImageData(0, 0, FRAME_W, FRAME_H);
                const s = sd.data;
                const m = md.data;
                for (let i = 0; i < s.length; i += 4) {
                  s[i + 3] = m[i]!;
                }
                srcCtx.putImageData(sd, 0, 0);
              }
              frames.push(srcCanvas.toDataURL('image/png'));
            }
          }
        } else {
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
        }

        input.dispose();
        matteInput?.dispose();
        if (frames.length > 0) return frames;
      } else {
        input.dispose();
      }
    } catch {
      input?.dispose();
      matteInput?.dispose();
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
