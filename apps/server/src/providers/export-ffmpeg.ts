import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { EditorDocumentV2 } from '@pireel/studio-engine/editor-document/types';
import type { ExportResolution } from '@kora/shared';
import { resolveFfmpegBin } from './ffmpeg-bin';

const execFileAsync = promisify(execFile);

const RESOLUTION_MAP: Record<ExportResolution, { width: number; height: number; crf: string }> = {
  '1080p': { width: 1080, height: 1920, crf: '20' },
  '2k': { width: 1440, height: 2560, crf: '18' },
  '4k': { width: 2160, height: 3840, crf: '18' },
};

export interface RenderExportOptions {
  projectDir: string;
  document: EditorDocumentV2;
  resolution: ExportResolution;
  fps: 30 | 60;
  outputPath: string;
}

/**
 * Renders the project's primary narrative timeline into a vertical 9:16 H.264 + AAC MP4
 * directly on the local PC using FFmpeg (avoiding mobile Safari WebCodecs RAM limits).
 */
export async function renderDocumentToMp4(opts: RenderExportOptions): Promise<{
  outputPath: string;
  sizeBytes: number;
}> {
  const ffmpeg = resolveFfmpegBin();
  const { width, height, crf } = RESOLUTION_MAP[opts.resolution];
  const primary = opts.document.timeline.tracks.find(
    (t) => t.id === opts.document.semantics.primaryNarrativeTrackId,
  );
  const narrativeClips = (primary?.clips ?? [])
    .filter((c) => c.enabled && c.kind === 'narrative')
    .sort((a, b) => a.startFrame - b.startFrame);

  if (narrativeClips.length === 0) {
    throw new Error('No enabled narrative clips to export');
  }

  const args: string[] = ['-y'];
  const filterParts: string[] = [];
  const concatInputs: string[] = [];
  let inputIdx = 0;

  for (const clip of narrativeClips) {
    if (clip.kind !== 'narrative') continue;
    const asset = opts.document.assets[clip.assetId];
    const remoteUrl = asset?.locator.remoteUrl ?? '';
    const relPath = remoteUrl.replace(/^\/api\/projects\/[^/]+\//, '');
    const absInput = resolve(opts.projectDir, relPath);

    const startSec = Math.max(0, clip.sourceInSec);
    const durSec = Math.max(0.2, clip.sourceOutSec - clip.sourceInSec);

    args.push('-ss', String(startSec), '-t', String(durSec), '-i', absInput);

    filterParts.push(
      `[${inputIdx}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${opts.fps},setsar=1[v${inputIdx}]`,
    );
    filterParts.push(`[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo[a${inputIdx}]`);
    concatInputs.push(`[v${inputIdx}][a${inputIdx}]`);
    inputIdx += 1;
  }

  filterParts.push(`${concatInputs.join('')}concat=n=${inputIdx}:v=1:a=1[vout][aout]`);

  args.push(
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    crf,
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    opts.outputPath,
  );

  await execFileAsync(ffmpeg, args, { maxBuffer: 64 * 1024 * 1024 });
  const info = await stat(opts.outputPath);
  return { outputPath: opts.outputPath, sizeBytes: info.size };
}

/** Helper to locate an exported MP4 safely inside a project's exports dir. */
export function resolveExportFilePath(exportsDir: string, exportId: string): string {
  const safeId = exportId.replace(/[^a-zA-Z0-9_-]/g, '');
  return join(exportsDir, `${safeId}.mp4`);
}
