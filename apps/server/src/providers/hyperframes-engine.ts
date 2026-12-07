import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { renderMotionClipToMp4 } from './export-ffmpeg';
import { resolveFfmpegBin, resolveFfprobeBin } from './ffmpeg-bin';

const execFileAsync = promisify(execFile);
const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const RECONSTRUCTION_JS_PATH = resolve(THIS_DIR, '../vendor/openmotion/reconstruction.js');

let cachedCliPath: string | null = null;
let cachedGsapSrc: string | null | undefined;

export function resolveHyperframesCli(): string {
  if (cachedCliPath && existsSync(cachedCliPath)) return cachedCliPath;
  const req = createRequire(import.meta.url);
  const pkgPath = req.resolve('hyperframes/package.json');
  const cli = resolve(dirname(pkgPath), 'bin/hyperframes.mjs');
  if (!existsSync(cli)) {
    throw new Error('hyperframes CLI binary not found in node_modules/hyperframes');
  }
  cachedCliPath = cli;
  return cli;
}

function readGsapDist(): string {
  if (cachedGsapSrc !== undefined) return cachedGsapSrc ?? '';
  try {
    const p = resolve(THIS_DIR, '../../../web/node_modules/gsap/dist/gsap.min.js');
    cachedGsapSrc = readFileSync(p, 'utf8');
  } catch {
    cachedGsapSrc = null;
  }
  return cachedGsapSrc ?? '';
}

function buildHyperframesEnv(): NodeJS.ProcessEnv {
  const ff = resolveFfmpegBin();
  const ffp = resolveFfprobeBin();
  const pathParts = [dirname(ff), dirname(ffp), process.env.PATH ?? ''].filter(Boolean);
  return {
    ...process.env,
    PATH: pathParts.join(':'),
    HYPERFRAMES_NO_TELEMETRY: '1',
    HYPERFRAMES_FFMPEG_PATH: ff,
    HYPERFRAMES_FFPROBE_PATH: ffp,
  };
}

export type HyperframesMeasureKind = 'probe' | 'cuts' | 'events' | 'look' | 'ink' | 'curve';

/**
 * Run `hyperframes measure <kind>` on a local video file and return structured JSON.
 */
export async function measureVideoWithHyperframes(opts: {
  videoPath: string;
  kind: HyperframesMeasureKind;
  startSec?: number;
  endSec?: number;
  atSec?: number;
}): Promise<Record<string, unknown>> {
  const cli = resolveHyperframesCli();
  const args = [cli, 'measure', opts.kind, opts.videoPath];
  if (typeof opts.startSec === 'number') args.push('--from', opts.startSec.toFixed(2));
  if (typeof opts.endSec === 'number') args.push('--to', opts.endSec.toFixed(2));
  if (typeof opts.atSec === 'number') args.push('--at', opts.atSec.toFixed(2));

  const { stdout } = await execFileAsync(process.execPath, args, {
    env: buildHyperframesEnv(),
    timeout: 90_000,
    maxBuffer: 16 * 1024 * 1024,
  });

  // hyperframes prints JSON to stdout (occasionally preceded by ffmpeg notices on stderr).
  const jsonStart = stdout.indexOf('{');
  const raw = jsonStart >= 0 ? stdout.slice(jsonStart) : stdout;
  return JSON.parse(raw) as Record<string, unknown>;
}

export interface MotionVelocityAudit {
  longestHoldSec: number;
  medianHoldSec: number;
  holdCount: number;
  cutCount: number;
  changeCount: number;
  maxAllowedHoldSec: number;
  verdict: 'OK' | 'TOO_SLOW';
  reason: string;
}

/** Reports detected visual events and holds as observations for the frame review. */
export async function auditClipMotionVelocity(
  videoPath: string,
  maxAllowedHoldSec = 0.75,
): Promise<MotionVelocityAudit | null> {
  try {
    const res = await measureVideoWithHyperframes({ videoPath, kind: 'events' });
    const counts = (res.counts ?? {}) as Record<string, unknown>;
    const holds = (res.holds ?? {}) as Record<string, unknown>;
    const longestHoldSec = Number(Number(holds.longest_s ?? 0).toFixed(2));
    const medianHoldSec = Number(Number(holds.median_s ?? 0).toFixed(2));
    const holdCount = Number(holds.count ?? 0) || 0;
    const cutCount = Number(counts.cut ?? 0) || 0;
    const changeCount = Number(counts.change ?? 0) || 0;

    const exceedsThreshold = longestHoldSec > maxAllowedHoldSec;
    const noDetectedChange = cutCount + changeCount === 0 && holdCount > 0;
    const verdict = exceedsThreshold || noDetectedChange ? 'TOO_SLOW' : 'OK';
    const reason = exceedsThreshold
      ? `Detected a ${longestHoldSec}s hold over the ${maxAllowedHoldSec}s review threshold. Check the frames and the reference to distinguish an intentional reading pause from an unintended freeze.`
      : noDetectedChange
        ? 'No visual changes detected during a hold. Confirm in the frames whether the composition is intentionally still.'
        : 'No hold exceeded the review threshold. Check readability and rushed motion separately.';

    return {
      maxAllowedHoldSec,
      verdict,
      reason,
      longestHoldSec,
      medianHoldSec,
      holdCount,
      cutCount,
      changeCount,
    };
  } catch {
    return null;
  }
}

/**
 * Compute clean grid dimensions (cols x rows) for any requested frame count (4..25).
 */
export function computeGridLayout(count: number): { cols: number; rows: number; totalCells: number } {
  const n = clamp(Math.round(count || 12), 4, 25);
  if (n <= 4) return { cols: 2, rows: 2, totalCells: 4 };
  if (n <= 6) return { cols: 3, rows: 2, totalCells: 6 };
  if (n <= 9) return { cols: 3, rows: 3, totalCells: 9 };
  if (n <= 12) return { cols: 4, rows: 3, totalCells: 12 };
  if (n <= 16) return { cols: 4, rows: 4, totalCells: 16 };
  if (n <= 20) return { cols: 5, rows: 4, totalCells: 20 };
  return { cols: 5, rows: 5, totalCells: 25 };
}

/**
 * Extract `count` evenly-spaced frames from any local video across [startSec, endSec]
 * into a single crisp contact-sheet JPEG grid. Zero script authoring needed by agents.
 */
export async function extractFrameGridFromVideo(opts: {
  videoPath: string;
  startSec?: number;
  endSec?: number;
  count?: number;
  totalDurationSec?: number;
}): Promise<{
  gridPath: string;
  cols: number;
  rows: number;
  count: number;
  rangeStartSec: number;
  rangeEndSec: number;
  frameTimestampsSec: number[];
  tmpDir: string;
}> {
  const ffmpeg = resolveFfmpegBin();
  const totalDur = Math.max(0.4, opts.totalDurationSec ?? 10);
  const { cols, rows, totalCells } = computeGridLayout(opts.count ?? 12);
  const rangeStart = clamp(typeof opts.startSec === 'number' ? opts.startSec : 0, 0, Math.max(0, totalDur - 0.15));
  const rangeEnd = clamp(
    typeof opts.endSec === 'number' ? opts.endSec : totalDur,
    Math.min(totalDur, rangeStart + 0.15),
    totalDur,
  );
  const span = Math.max(0.15, rangeEnd - rangeStart);
  const sampleFps = totalCells / span;
  const cellW = cols >= 5 ? 240 : cols === 4 ? 280 : 340;

  const tmpDir = mkdtempSync(join(tmpdir(), 'kora-grid-'));
  const gridPath = join(tmpDir, 'grid.jpg');

  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-ss',
      rangeStart.toFixed(3),
      '-t',
      span.toFixed(3),
      '-i',
      opts.videoPath,
      '-vf',
      `fps=${sampleFps.toFixed(4)},scale=${cellW}:-2,tile=${cols}x${rows}:padding=4:margin=4:color=0x111111`,
      '-frames:v',
      '1',
      '-q:v',
      '4',
      gridPath,
    ],
    { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 },
  );

  const frameTimestampsSec = Array.from({ length: totalCells }, (_, i) =>
    Math.round((rangeStart + ((i + 0.5) / totalCells) * span) * 100) / 100,
  );

  return {
    gridPath,
    cols,
    rows,
    count: totalCells,
    rangeStartSec: Math.round(rangeStart * 100) / 100,
    rangeEndSec: Math.round(rangeEnd * 100) / 100,
    frameTimestampsSec,
    tmpDir,
  };
}

/** Extract consecutive decoded frames with their source presentation timestamps. */
export async function extractNativeFrameGrid(videoPath: string, startFrame: number, count: number) {
  if (!Number.isSafeInteger(startFrame) || startFrame < 0 || !Number.isInteger(count) || count < 1 || count > 25) {
    throw new Error('Native frame windows require startFrame >= 0 and a count of 1–25.');
  }
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const tmpDir = mkdtempSync(join(tmpdir(), 'kora-native-grid-'));
  const gridPath = join(tmpDir, 'grid.jpg');
  try {
    const { stderr } = await execFileAsync(resolveFfmpegBin(), [
      '-nostats', '-i', videoPath, '-an', '-vf',
      `trim=start_frame=${startFrame}:end_frame=${startFrame + count},showinfo,scale=240:-2,tile=${cols}x${rows}:nb_frames=${count}:padding=4:margin=4`,
      '-frames:v', '1', '-q:v', '4', gridPath,
    ], { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
    const frameTimestampsSec = [...stderr.matchAll(/showinfo[^\n]*?pts_time:([-+\d.eE]+)/g)]
      .map((match) => Number(match[1]));
    if (!frameTimestampsSec.length || !existsSync(gridPath)) throw new Error('No frames in the requested window.');
    const frameIndices = frameTimestampsSec.map((_, i) => startFrame + i);
    return {
      gridPath, tmpDir, cols, rows, count: frameIndices.length, frameIndices, frameTimestampsSec,
      rangeStartSec: frameTimestampsSec[0], rangeEndSec: frameTimestampsSec.at(-1),
    };
  } catch (error) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw error;
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * Render an animated composition to MP4 (or transparent WebM) via the real
 * `@hyperframes/*` engine (v0.9.7), with OpenMotion's Apache-2.0 `reconstruction.js`
 * texture/sprite/particle helpers pre-mounted in `assets/reconstruction.js`.
 * Falls back cleanly to Kora's CDP renderer if Hyperframes CLI fails.
 */
export async function renderHyperframesMotionClip(opts: {
  html: string;
  timelineBody?: string;
  durationSec: number;
  fps?: number;
  width?: number;
  height?: number;
  backgroundColor?: string;
  transparent?: boolean;
  assetFileMap?: Record<string, string>;
}): Promise<{
  mp4Path: string;
  mosaicPath: string;
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  engine: 'hyperframes' | 'cdp_fallback';
  lintWarnings: string[];
  tmpDir: string;
}> {
  const durationSec = clamp(opts.durationSec || 3, 0.5, 12);
  const fps = clamp(Math.round(opts.fps ?? 60), 6, 60);
  const width = Math.round(clamp(opts.width ?? 1080, 360, 1080) / 2) * 2;
  const height = Math.round(clamp(opts.height ?? 1920, 360, 1920) / 2) * 2;
  const bg = opts.transparent ? 'transparent' : (opts.backgroundColor ?? '#F4EFE6').trim() || '#F4EFE6';

  const tmpDir = mkdtempSync(join(tmpdir(), 'kora-hf-'));
  const assetsDir = join(tmpDir, 'assets');
  mkdirSync(assetsDir, { recursive: true });

  // Mount OpenMotion's Apache-2.0 reconstruction runtime (texture/sprite/particle helpers).
  if (existsSync(RECONSTRUCTION_JS_PATH)) {
    copyFileSync(RECONSTRUCTION_JS_PATH, join(assetsDir, 'reconstruction.js'));
  }

  // Copy referenced project assets into `assets/` and replace `{{asset:ID}}` with relative paths.
  let htmlBody = opts.html;
  if (opts.assetFileMap) {
    htmlBody = htmlBody.replace(/\{\{asset:([a-zA-Z0-9_-]+)\}\}/g, (_m, id: string) => {
      const abs = opts.assetFileMap?.[id];
      if (!abs || !existsSync(abs)) return '';
      const ext = extname(abs) || '.png';
      const localName = `${id}${ext}`;
      copyFileSync(abs, join(assetsDir, localName));
      return `assets/${localName}`;
    });
  }

  // Write hyperframes.json
  writeFileSync(
    join(tmpDir, 'hyperframes.json'),
    JSON.stringify(
      {
        $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
        paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' },
      },
      null,
      2,
    ),
  );

  // Write gsap.min.js locally so compositions never depend on external CDNs.
  const gsapSrc = readGsapDist();
  if (gsapSrc) {
    writeFileSync(join(assetsDir, 'gsap.min.js'), gsapSrc, 'utf8');
  }

  const safeBody = (opts.timelineBody ?? '').trim().replace(/<\/script/gi, '<\\/script');
  const vpW = Math.round(width / 2);
  const vpH = Math.round(height / 2);

  // Author a standard Hyperframes composition (with 2x scale wrapper so 540x960 design coords render crisp at 1080x1920).
  const indexHtml = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${width},initial-scale=1" />
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: ${width}px;
      height: ${height}px;
      overflow: hidden;
      background: ${bg};
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; }
    #kora-stage {
      width: ${vpW}px;
      height: ${vpH}px;
      transform: scale(2);
      transform-origin: top left;
      position: relative;
      overflow: hidden;
    }
  </style>
  ${gsapSrc ? '<script src="assets/gsap.min.js"></script>' : ''}
  ${existsSync(join(assetsDir, 'reconstruction.js')) ? '<script src="assets/reconstruction.js"></script>' : ''}
</head>
<body>
  <div id="root" data-composition-id="main" data-start="0" data-duration="${durationSec}" data-width="${width}" data-height="${height}" data-fps="${fps}" style="width:${width}px;height:${height}px;position:relative;overflow:hidden;">
    <div id="kora-stage">${htmlBody}</div>
  </div>
  <script>
    (function () {
      var tl = typeof gsap !== 'undefined' ? gsap.timeline({ paused: true }) : null;
      window.__timelines = window.__timelines || {};
      if (tl) {
        window.__timelines['main'] = tl;
      }
      var __fn = ${safeBody ? `new Function('tl','gsap','t','frame','duration',${JSON.stringify(safeBody)})` : 'null'};
      if (tl && __fn) {
        try {
          __fn(tl, gsap, 0, 0, ${durationSec});
        } catch (e) {
          console.error(e);
        }
      }
      function seekTo(t) {
        var f = Math.round(t * ${fps});
        window.__KORA_T = t;
        window.__KORA_FRAME = f;
        window.__KORA_DURATION = ${durationSec};
        try {
          if (!tl && __fn) {
            __fn(null, null, t, f, ${durationSec});
          }
          if (tl) tl.seek(t, false);
          if (typeof window.__onKoraFrame === 'function') window.__onKoraFrame(t, f, ${durationSec});
        } catch (e) {
          console.error(e);
        }
      }
      seekTo(0);
    })();
  </script>
</body>
</html>`;

  writeFileSync(join(tmpDir, 'index.html'), indexHtml, 'utf8');

  const cli = resolveHyperframesCli();
  const env = buildHyperframesEnv();
  const lintWarnings: string[] = [];

  // Run hyperframes lint (best-effort diagnostic).
  try {
    const lintRes = await execFileAsync(process.execPath, [cli, 'lint', tmpDir], {
      env,
      timeout: 30_000,
    });
    if (lintRes.stdout.trim()) {
      lintWarnings.push(...lintRes.stdout.trim().split('\n').slice(0, 6));
    }
  } catch (err: unknown) {
    const out = typeof (err as { stdout?: unknown })?.stdout === 'string' ? (err as { stdout: string }).stdout : '';
    if (out.trim()) lintWarnings.push(...out.trim().split('\n').slice(0, 6));
  }

  // Render via real Hyperframes CLI!
  const outExt = opts.transparent ? '.webm' : '.mp4';
  const outPath = join(tmpDir, `motion${outExt}`);
  try {
    const renderArgs = [
      cli,
      'render',
      tmpDir,
      '-o',
      outPath,
      '--fps',
      String(fps),
      '--experimental-fast-capture=false',
      ...(opts.transparent ? ['--format', 'webm'] : []),
    ];
    await execFileAsync(process.execPath, renderArgs, {
      env,
      timeout: 180_000,
      maxBuffer: 16 * 1024 * 1024,
    });

    if (!existsSync(outPath)) {
      throw new Error('Hyperframes render did not produce output file');
    }

    // Build 3x3 visual verification mosaic JPEG.
    const ffmpeg = resolveFfmpegBin();
    const mosaicPath = join(tmpDir, 'mosaic.jpg');
    const step = Math.max(1, Math.floor((durationSec * fps) / 9));
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-i',
        outPath,
        '-vf',
        `select='not(mod(n\\,${step}))',scale=320:-2,tile=3x3:padding=4:margin=4:color=0x181818`,
        '-frames:v',
        '1',
        '-q:v',
        '4',
        mosaicPath,
      ],
      { timeout: 30_000 },
    ).catch(async () => {
      await execFileAsync(
        ffmpeg,
        ['-y', '-i', outPath, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', mosaicPath],
        { timeout: 15_000 },
      );
    });

    return {
      mp4Path: outPath,
      mosaicPath,
      width,
      height,
      durationSec,
      fps,
      engine: 'hyperframes',
      lintWarnings,
      tmpDir,
    };
  } catch {
    // Clean fallback to Kora's CDP 30-60fps renderer if Hyperframes CLI fails for any reason.
    const fb = await renderMotionClipToMp4({
      html: opts.html,
      timelineBody: opts.timelineBody,
      durationSec,
      fps,
      width,
      height,
      backgroundColor: bg,
      assetFileMap: opts.assetFileMap,
    });
    return {
      ...fb,
      engine: 'cdp_fallback',
      lintWarnings,
    };
  }
}

export function getVendoredOpenMotionPaths(): {
  reconstructionJs: string;
  visionToolsMjs: string;
  observeMarksPy: string;
  measureMotionPy: string;
  dir: string;
} {
  const dir = resolve(THIS_DIR, '../vendor/openmotion');
  return {
    dir,
    reconstructionJs: join(dir, 'reconstruction.js'),
    visionToolsMjs: join(dir, 'vision-tools.mjs'),
    observeMarksPy: join(dir, 'observe_marks.py'),
    measureMotionPy: join(dir, 'measure_motion.py'),
  };
}

/**
 * Run OpenMotion's Apache-2.0 `observe_marks.py` on a reference video to measure
 * mark sizes, foreground coverage, luminance, and extract sprite candidates.
 */
export async function observeReferenceVideoWithOpenMotion(opts: {
  videoPath: string;
  timesSec: number[];
  roi?: string;
  matte?: 'black' | 'white';
  spritesAtSec?: number;
}): Promise<{ observations: Record<string, unknown>; contactSheetPath?: string; tmpDir: string }> {
  const { observeMarksPy, dir } = getVendoredOpenMotionPaths();
  const tmpDir = mkdtempSync(join(tmpdir(), 'kora-om-obs-'));
  const args = [
    observeMarksPy,
    opts.videoPath,
    '--times',
    opts.timesSec.map((t) => t.toFixed(2)).join(','),
    '--out',
    tmpDir,
  ];
  if (opts.roi) args.push('--roi', opts.roi);
  if (opts.matte) args.push('--matte', opts.matte);
  if (typeof opts.spritesAtSec === 'number') args.push('--sprites-at', opts.spritesAtSec.toFixed(2));

  await execFileAsync('python3', args, {
    cwd: dir,
    env: { ...buildHyperframesEnv(), PYTHONPATH: dir },
    timeout: 90_000,
    maxBuffer: 16 * 1024 * 1024,
  });

  const obsPath = join(tmpDir, 'observations.json');
  const observations = existsSync(obsPath)
    ? (JSON.parse(readFileSync(obsPath, 'utf8')) as Record<string, unknown>)
    : {};
  const candidates = [join(tmpDir, 'sprite-candidates.jpg'), join(tmpDir, 'contact-sheet.jpg')];
  const contactSheetPath = candidates.find((p) => existsSync(p));
  return { observations, contactSheetPath, tmpDir };
}

/**
 * Run OpenMotion's Apache-2.0 `measure_motion.py` to track optical-flow feature
 * travel across a [startSec, endSec] window inside an ROI.
 */
export async function measureMotionWithOpenMotion(opts: {
  videoPath: string;
  startSec: number;
  endSec: number;
  roi?: string;
}): Promise<Record<string, unknown>> {
  const { measureMotionPy, dir } = getVendoredOpenMotionPaths();
  const tmpDir = mkdtempSync(join(tmpdir(), 'kora-motion-'));
  const report = join(tmpDir, 'report.json');
  const args = [
    measureMotionPy, opts.videoPath, '--start', String(opts.startSec),
    '--end', String(opts.endSec), '--out', report,
  ];
  if (opts.roi) args.push('--roi', opts.roi);
  try {
    try {
      await execFileAsync('python3', args, { cwd: dir, timeout: 90_000, maxBuffer: 16 * 1024 * 1024 });
    } catch (error) {
      // OpenMotion writes a useful report and exits 2 for an unresolved track.
      if (!existsSync(report)) throw error;
    }
    return JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown>;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function inspectMotionEvidence(opts: {
  videoPath: string;
  startSec: number;
  endSec: number;
  regions: Record<string, string | { roi: string; axis?: [[number, number], [number, number]] }>;
  changeMap?: boolean;
  trackOverlay?: boolean;
  framePairs?: Array<[number, number]>;
}): Promise<{ report: Record<string, unknown>; image?: Buffer }> {
  const { dir } = getVendoredOpenMotionPaths();
  const tmpDir = mkdtempSync(join(tmpdir(), 'kora-motion-evidence-'));
  const mapPath = join(tmpDir, 'changes.jpg');
  const tracksPath = join(tmpDir, 'tracks.jpg');
  const gridPath = join(tmpDir, 'pairs.jpg');
  try {
    const args = [
      join(dir, 'motion_evidence.py'), opts.videoPath,
      '--start', String(opts.startSec), '--end', String(opts.endSec),
      '--regions', JSON.stringify(opts.regions),
    ];
    if (opts.framePairs) args.push('--pairs', JSON.stringify(opts.framePairs), '--pair-grid', gridPath);
    if (opts.changeMap) args.push('--map', mapPath);
    if (opts.trackOverlay) args.push('--tracks', tracksPath);
    const { stdout } = await execFileAsync('python3', args, {
      cwd: dir, timeout: 90_000, maxBuffer: 16 * 1024 * 1024,
    });
    const imagePath = [gridPath, tracksPath, mapPath].find((path) => existsSync(path));
    return {
      report: JSON.parse(stdout) as Record<string, unknown>,
      image: imagePath ? readFileSync(imagePath) : undefined,
    };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
