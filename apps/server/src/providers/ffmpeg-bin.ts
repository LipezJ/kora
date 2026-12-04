import ffmpegStatic from 'ffmpeg-static';
import { createRequire } from 'node:module';

let cachedFfprobePath: string | null = null;

export function resolveFfmpegBin(): string {
  return process.env.FFMPEG_PATH || (typeof ffmpegStatic === 'string' ? ffmpegStatic : '') || 'ffmpeg';
}

export function resolveFfprobeBin(): string {
  if (process.env.FFPROBE_PATH) return process.env.FFPROBE_PATH;
  if (cachedFfprobePath) return cachedFfprobePath;
  try {
    const req = createRequire(import.meta.url);
    const mod = req('@ffprobe-installer/ffprobe') as { path?: string };
    if (typeof mod?.path === 'string' && mod.path.length > 0) {
      cachedFfprobePath = mod.path;
      return cachedFfprobePath;
    }
  } catch {
    /* fall back to PATH */
  }
  return 'ffprobe';
}
