import { execFile } from 'node:child_process';
import { readFile, rename, stat, unlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import { extractText } from 'unpdf';
import { resolveFfmpegBin, resolveFfprobeBin } from './ffmpeg-bin';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  durationSec?: number;
  width?: number;
  height?: number;
  hasAudio?: boolean;
}

const ffprobeBin = () => resolveFfprobeBin();
const ffmpegBin = () => resolveFfmpegBin();

export async function probeMediaFile(filePath: string): Promise<MediaProbeResult> {
  try {
    const { stdout } = await execFileAsync(ffprobeBin(), [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);
    const data = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    };
    const videoStream = data.streams?.find((s) => s.codec_type === 'video');
    const audioStream = data.streams?.find((s) => s.codec_type === 'audio');
    const rawDuration = data.format?.duration ? Number.parseFloat(data.format.duration) : undefined;
    let durationSec =
      rawDuration !== undefined && Number.isFinite(rawDuration) && rawDuration > 0
        ? Number(rawDuration.toFixed(2))
        : undefined;

    if (durationSec === undefined) {
      durationSec = await probeDurationViaFfmpeg(filePath);
    }

    return {
      durationSec,
      width: videoStream?.width,
      height: videoStream?.height,
      hasAudio: Boolean(audioStream),
    };
  } catch {
    // ffprobe is often absent when only ffmpeg-static is bundled; fall back to ffmpeg directly
    return probeViaFfmpeg(filePath);
  }
}

async function probeViaFfmpeg(filePath: string): Promise<MediaProbeResult> {
  try {
    const { stderr } = await execFileAsync(ffmpegBin(), ['-i', filePath, '-f', 'null', '-']);
    return parseFfmpegProbeOutput(stderr);
  } catch (err) {
    const stderr =
      err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string'
        ? err.stderr
        : '';
    return stderr ? parseFfmpegProbeOutput(stderr) : {};
  }
}

function parseFfmpegProbeOutput(stderr: string): MediaProbeResult {
  let durationSec: number | undefined;
  const headerMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (headerMatch) {
    const sec = Number(headerMatch[1]) * 3600 + Number(headerMatch[2]) * 60 + Number(headerMatch[3]);
    if (Number.isFinite(sec) && sec > 0) {
      durationSec = Number(sec.toFixed(2));
    }
  }
  if (durationSec === undefined) {
    const timeMatches = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
    const last = timeMatches[timeMatches.length - 1];
    if (last) {
      const sec = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
      if (Number.isFinite(sec) && sec > 0) {
        durationSec = Number(sec.toFixed(2));
      }
    }
  }

  const dimMatch = stderr.match(/Video:.*?,\s*(\d{2,5})x(\d{2,5})(?:[\s,\[]|$)/);
  const width = dimMatch ? Number(dimMatch[1]) : undefined;
  const height = dimMatch ? Number(dimMatch[2]) : undefined;
  const hasAudio = /Stream\s+#\d+:\d+.*Audio:/i.test(stderr);

  return { durationSec, width, height, hasAudio };
}

async function probeDurationViaFfmpeg(filePath: string): Promise<number | undefined> {
  const res = await probeViaFfmpeg(filePath);
  return res.durationSec;
}

/**
 * Remuxes Safari MediaRecorder fragmented MP4s into clean faststart MP4s with zero start offset
 * so WebCodecs and iOS Safari render the very first frame at t=0 with zero blank lead-in.
 */
export async function normalizeRecordedMp4(filePath: string): Promise<void> {
  if (!/\.(mp4|mov)$/i.test(filePath)) return;
  const tmpOut = `${filePath}.faststart.mp4`;
  try {
    await execFileAsync(
      ffmpegBin(),
      [
        '-y',
        '-i',
        filePath,
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        '-avoid_negative_ts',
        'make_zero',
        tmpOut,
      ],
      { timeout: 15_000 },
    );
    const info = await stat(tmpOut);
    if (info.size > 1024) {
      await rename(tmpOut, filePath);
    } else {
      await unlink(tmpOut).catch(() => undefined);
    }
  } catch {
    await unlink(tmpOut).catch(() => undefined);
  }
}

export async function generateVideoThumbnail(
  videoPath: string,
  outputJpgPath: string,
): Promise<boolean> {
  try {
    await execFileAsync(ffmpegBin(), [
      '-y',
      '-ss',
      '00:00:00.200',
      '-i',
      videoPath,
      '-vframes',
      '1',
      '-vf',
      'scale=360:-2',
      '-q:v',
      '5',
      outputJpgPath,
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function extractAudioPeaks(
  mediaPath: string,
  bucketCount = 80,
): Promise<{ peaks: number[]; durationSec: number }> {
  try {
    const probe = await probeMediaFile(mediaPath);
    const { stdout } = await execFileAsync(
      ffmpegBin(),
      [
        '-v',
        'error',
        '-i',
        mediaPath,
        '-ac',
        '1',
        '-ar',
        '8000',
        '-f',
        's16le',
        'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
    );
    const samples = new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 2));
    if (samples.length === 0) return { peaks: new Array(bucketCount).fill(0), durationSec: probe.durationSec ?? 0 };

    const step = Math.max(1, Math.floor(samples.length / bucketCount));
    const peaks: number[] = [];
    for (let i = 0; i < bucketCount; i++) {
      const start = i * step;
      const end = Math.min(samples.length, start + step);
      let maxAbs = 0;
      for (let j = start; j < end; j++) {
        const v = Math.abs(samples[j]!) / 32768;
        if (v > maxAbs) maxAbs = v;
      }
      peaks.push(Number(maxAbs.toFixed(3)));
    }
    return { peaks, durationSec: probe.durationSec ?? Number((samples.length / 8000).toFixed(2)) };
  } catch {
    return { peaks: new Array(bucketCount).fill(0.2), durationSec: 0 };
  }
}

export async function extractPdfText(pdfPath: string): Promise<string> {
  try {
    const buf = await readFile(pdfPath);
    const { text } = await extractText(new Uint8Array(buf), { mergePages: true });
    return (typeof text === 'string' ? text : '').trim().slice(0, 12000);
  } catch {
    return '';
  }
}
