import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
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
    return {
      durationSec: Number.isFinite(rawDuration) ? Number(rawDuration!.toFixed(2)) : undefined,
      width: videoStream?.width,
      height: videoStream?.height,
      hasAudio: Boolean(audioStream),
    };
  } catch {
    // Graceful fallback when ffprobe is not installed or file is synthetic in tests
    return {};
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
