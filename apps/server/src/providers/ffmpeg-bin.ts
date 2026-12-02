import ffmpegStatic from 'ffmpeg-static';

export function resolveFfmpegBin(): string {
  return process.env.FFMPEG_PATH || (typeof ffmpegStatic === 'string' ? ffmpegStatic : '') || 'ffmpeg';
}

export function resolveFfprobeBin(): string {
  return process.env.FFPROBE_PATH || 'ffprobe';
}
