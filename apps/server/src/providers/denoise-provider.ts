import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveFfmpegBin } from './ffmpeg-bin';

const execFileAsync = promisify(execFile);

/**
 * Local voice denoise via FFmpeg (highpass + lowpass + FFT denoiser).
 * Runs at $0 on both Windows VivoBook and macOS.
 */
export async function denoiseMediaAudio(
  inputPath: string,
  outputPath: string,
): Promise<{ outputPath: string }> {
  const ffmpeg = resolveFfmpegBin();
  await execFileAsync(ffmpeg, [
    '-y',
    '-i',
    inputPath,
    '-c:v',
    'copy',
    '-af',
    'highpass=f=80,lowpass=f=12000,afftdn=nf=-25',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    outputPath,
  ]);
  return { outputPath };
}
