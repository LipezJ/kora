import { execFile, spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { rm } from 'node:fs/promises';
import type { EditorDocumentV2 } from '@pireel/studio-engine/editor-document/types';
import type { ExportResolution } from '@kora/shared';
import { resolveFfmpegBin } from './ffmpeg-bin';
import { probeMediaFile } from './media-probe';
import { CARD_BG_ASSET_ID } from '../engine/document-service';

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
  /** Fast video-only 540x960 ultrafast render for visual QA frame-grid inspection. */
  qaFast?: boolean;
  /** Keep the requested cadence while using the lighter QA render settings. */
  qaNativeFrames?: boolean;
  onProgress?: (progressPct: number) => void;
}

type AnyRec = Record<string, any>;

const num = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const f2 = (v: number): string => String(Math.round(v * 100) / 100);
const f3 = (v: number): string => String(Math.round(v * 1000) / 1000);

/** h:mm:ss.cc for ASS dialogue timestamps. */
function assTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const secPart = s % 60;
  const ss = Math.floor(secPart);
  const cc = Math.floor((secPart - ss) * 100);
  const p2 = (n: number): string => String(n).padStart(2, '0');
  return `${h}:${p2(m)}:${p2(ss)}.${p2(cc)}`;
}

export interface KaraokeEvent {
  /** Segment-relative start/end seconds. */
  a: number;
  b: number;
  words: Array<{ t: string; s: number; e: number }>;
}

/**
 * Build a libass subtitle file for karaoke word-highlight sweep (TikTok-style:
 * white text, active word sweeps yellow). Times are segment-relative.
 */
export interface CaptionPresetLook {
  /** drawtext box clause ('' = no box). */
  box: string;
  /** drawtext border clause for boxless styles. */
  border?: string;
  /** Whether the text renders uppercased. */
  upper: boolean;
  /** Whether the rounded brand font applies. */
  roundedFont: boolean;
  /** Resolved font color. */
  fontColor: string;
}

/** Single source of truth mapping caption presets to drawtext styling. */
export function captionPresetLook(preset: string, capColor: string): CaptionPresetLook {
  if (preset === 'pop_yellow') {
    return { box: 'box=1:boxcolor=#FCE588:boxborderw=20', upper: false, roundedFont: true, fontColor: '#0B0B0E' };
  }
  if (preset === 'hormozi' || preset === 'editorial_mix') {
    return {
      box: '',
      border: 'borderw=3:bordercolor=black',
      upper: preset === 'hormozi',
      roundedFont: preset === 'hormozi',
      fontColor: capColor === 'white' ? '#FFE45C' : capColor,
    };
  }
  if (preset === 'highlighter_tape') {
    return {
      box: 'box=1:boxcolor=#FFE45C@0.96:boxborderw=18',
      upper: true,
      roundedFont: true,
      fontColor: '#0B0B0E',
    };
  }
  if (preset === 'minimal') {
    return { box: '', border: 'borderw=2:bordercolor=black@0.8', upper: false, roundedFont: false, fontColor: capColor };
  }
  if (preset === 'karaoke') {
    return { box: 'box=1:boxcolor=#7B4BFF:boxborderw=18', upper: false, roundedFont: true, fontColor: capColor };
  }
  return { box: 'box=1:boxcolor=black@0.8:boxborderw=18', upper: false, roundedFont: false, fontColor: capColor };
}

export function buildKaraokeAss(
  events: KaraokeEvent[],
  opts: { W: number; H: number; fontSize: number; cx: number; cy: number },
): string {
  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${Math.round(opts.W)}`,
    `PlayResY: ${Math.round(opts.H)}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Karaoke,Arial,${Math.round(opts.fontSize)},&H00FFFFFF,&H005CE5FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,0,5,10,10,10,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  for (const ev of events) {
    if (!(ev.b > ev.a) || ev.words.length === 0) continue;
    const clean = (t: string): string =>
      t.toUpperCase().replace(/\\/g, '').replace(/{/g, '(').replace(/}/g, ')').replace(/\s+/g, ' ').trim();
    const body = ev.words
      .map((w) => `{\\k${Math.max(1, Math.round((w.e - w.s) * 100))}}${clean(w.t)}`)
      .join(' ');
    lines.push(
      `Dialogue: 0,${assTime(ev.a)},${assTime(ev.b)},Karaoke,,0,0,0,,{\\pos(${Math.round(opts.cx)},${Math.round(opts.cy)})}${body}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function assetFilePath(projectDir: string, projectId: string, asset: AnyRec | undefined): string | null {
  const remoteUrl = typeof asset?.locator?.remoteUrl === 'string' ? asset.locator.remoteUrl : '';
  if (!remoteUrl) return null;
  if (remoteUrl.startsWith('/api/library/')) {
    const libRel = remoteUrl.replace(/^\/api\/library\//, '');
    return libRel ? resolve(projectDir, '../../library', libRel) : null;
  }
  const relPath = remoteUrl.replace(/^\/api\/projects\/[^/]+\//, '');
  if (!relPath) return null;
  return resolve(projectDir, relPath);
}

function matteFilePath(projectDir: string, projectId: string, matteUrl: unknown): string | null {
  if (typeof matteUrl !== 'string' || !matteUrl) return null;
  const relPath = matteUrl.replace(/^\/api\/projects\/[^/]+\//, '');
  if (!relPath) return null;
  return resolve(projectDir, relPath);
}

const FONT_CANDIDATES = [
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/Helvetica.ttc',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
];

/** Native rounded font for pop/karaoke styles (iOS-feel, not generic Arial). */
const FONT_ROUNDED_CANDIDATES = [
  '/System/Library/Fonts/SFCompactRounded.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
];

async function resolveFontFrom(candidates: string[]): Promise<string | null> {
  for (const p of candidates) {
    try {
      await stat(p);
      return p;
    } catch {
      /* try next */
    }
  }
  return null;
}

async function resolveFontFile(): Promise<string | null> {
  return resolveFontFrom(FONT_CANDIDATES);
}

/** atempo only accepts 0.5..2 per instance — chain it for wider ranges. */
function atempoChain(speed: number): string {
  let s = clamp(speed, 0.25, 4);
  const parts: string[] = [];
  while (s > 2.0001) {
    parts.push('atempo=2');
    s /= 2;
  }
  while (s < 0.4999) {
    parts.push('atempo=0.5');
    s /= 0.5;
  }
  parts.push(`atempo=${f2(s)}`);
  return parts.join(',');
}

function resolveChromeBin(): string | null {
  const cands: Array<string | undefined> = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  for (const c of cands) {
    if (c && existsSync(c)) return c;
  }
  // Puppeteer-managed Chrome builds (versioned dirs).
  for (const cacheRoot of [
    join(homedir(), '.cache', 'puppeteer', 'chrome-headless-shell'),
    join(homedir(), '.cache', 'puppeteer', 'chrome'),
  ]) {
    try {
      for (const ver of readdirSync(cacheRoot)) {
        for (const rel of [
          join(`chrome-headless-shell-${process.platform === 'darwin' ? 'mac' : 'linux'}-arm64`, 'chrome-headless-shell'),
          join(`chrome-headless-shell-${process.platform === 'darwin' ? 'mac' : 'linux'}64`, 'chrome-headless-shell'),
          join(`chrome-${process.platform === 'darwin' ? 'mac' : 'linux'}-arm64`, 'Google Chrome for Testing'),
          join(`chrome-${process.platform === 'darwin' ? 'mac' : 'linux'}64`, 'Google Chrome for Testing'),
        ]) {
          const p = join(cacheRoot, ver, rel);
          if (existsSync(p)) return p;
        }
      }
    } catch {
      /* no cache */
    }
  }
  return null;
}

function sanitizeOverlayHtml(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

/** HTML overlay design width in the preview (CSS px); screenshots are DSF-scaled. */
const HTML_DESIGN_WIDTH = 360;
const HTML_DSF = 3;
const HTML_VIEWPORT_H = 1200;

async function rasterizeHtmlOverlay(
  chromeBin: string,
  html: string,
  cacheKey: string,
  outDir: string,
  cache: Map<string, string | null>,
  opts?: { fullBleed?: boolean; timelineBody?: string; frameW?: number; frameH?: number; lottieJson?: string },
): Promise<string | null> {
  const hit = cache.get(cacheKey);
  if (hit !== undefined) return hit;
  const clean = sanitizeOverlayHtml(html);
  const lottieEarly = (opts as { lottieJson?: unknown } | undefined)?.lottieJson;
  const hasLottie = typeof lottieEarly === 'string' && lottieEarly.trim().length > 0;
  if (!clean.trim() && !hasLottie) {
    cache.set(cacheKey, null);
    return null;
  }
  const fullBleed = opts?.fullBleed === true;
  // Full-bleed compositions render at export frame size; stickers keep the 360px design width.
  const vpW = fullBleed ? Math.round((opts?.frameW ?? 1080) / 2) : HTML_DESIGN_WIDTH;
  const vpH = fullBleed ? Math.round((opts?.frameH ?? 1920) / 2) : HTML_VIEWPORT_H;
  const dsf = fullBleed ? 2 : HTML_DSF;
  // Run the element's GSAP motion under virtual time so the screenshot lands
  // on the composed (post-entrance) state instead of frame zero.
  let motionScript = '';
  const body = (opts?.timelineBody ?? '').trim();
  if (fullBleed && body && body.length < 4000) {
    const gsapSrc = readGsapDist();
    if (gsapSrc) {
      const safeBody = body.replace(/<\/script/gi, '<\\/script');
      motionScript =
        `<script>${gsapSrc}</script>` +
        `<script>try{var tl=gsap.timeline();var __fn=new Function('tl','gsap',${JSON.stringify(safeBody)});__fn(tl,gsap);}catch(e){}</script>`;
    }
  }
  // Curated Lottie sticker: designer-made motion, centered 200px box.
  const lottieData = (opts as { lottieJson?: unknown } | undefined)?.lottieJson;
  const lottieStr = typeof lottieData === 'string' ? lottieData.trim() : '';
  let bodyInner = `${clean}${motionScript}`;
  if (!fullBleed && lottieStr && lottieStr.length < 60000) {
    const lottieSrc = readLottieDist();
    if (lottieSrc) {
      bodyInner =
        `<div id="lot" style="width:200px;height:200px"></div>` +
        `<script>${lottieSrc}</script>` +
        `<script>try{lottie.loadAnimation({container:document.getElementById('lot'),renderer:'svg',loop:true,autoplay:true,animationData:${lottieStr}});}catch(e){}</script>`;
    }
  }
  const pagePath = join(outDir, `h_${cacheKey}.html`);
  const pngPath = join(outDir, `h_${cacheKey}.png`);
  writeFileSync(
    pagePath,
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${vpW},initial-scale=1">` +
      (fullBleed
        ? `<style>html,body{margin:0;padding:0;background:transparent}body{min-height:100vh}*{box-sizing:border-box}</style>`
        : `<style>html,body{margin:0;padding:0;background:transparent}body{min-height:100vh;display:flex;align-items:center;justify-content:center}*{box-sizing:border-box}</style>`) +
      `</head><body>${bodyInner}</body></html>`,
  );
  try {
    await execFileAsync(
      chromeBin,
      [
        '--headless',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-sandbox',
        `--force-device-scale-factor=${dsf}`,
        `--window-size=${vpW},${vpH}`,
        '--default-background-color=00000000',
        '--virtual-time-budget=600',
        `--screenshot=${pngPath}`,
        `file://${pagePath}`,
      ],
      { timeout: 45000, maxBuffer: 16 * 1024 * 1024 },
    );
    if (!existsSync(pngPath)) throw new Error('no screenshot produced');
    cache.set(cacheKey, pngPath);
    return pngPath;
  } catch {
    cache.set(cacheKey, null);
    return null;
  }
}

let lottieDistCache: string | null | undefined;
function readLottieDist(): string | null {
  if (lottieDistCache !== undefined) return lottieDistCache;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const p = resolve(here, '../../../web/node_modules/lottie-web/build/player/lottie.min.js');
    lottieDistCache = readFileSync(p, 'utf8');
  } catch {
    lottieDistCache = null;
  }
  return lottieDistCache;
}

let gsapDistCache: string | null | undefined;
function readGsapDist(): string | null {
  if (gsapDistCache !== undefined) return gsapDistCache;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const p = resolve(here, '../../../web/node_modules/gsap/dist/gsap.min.js');
    gsapDistCache = readFileSync(p, 'utf8');
  } catch {
    gsapDistCache = null;
  }
  return gsapDistCache;
}

/**
 * Agent visual feedback loop: rasterize one element composition to PNG so the
 * agent can SEE its own work via inspect_reference before placing it.
 * Same Chrome path as export stills (full-bleed at 540x960@2x, stickers 360px).
 * Returns the PNG path inside a fresh tmp dir (caller moves and cleans up).
 */
export async function renderElementPreviewPng(opts: {
  html: string;
  fullBleed?: boolean;
  timelineBody?: string;
  lottieJson?: string;
}): Promise<{ pngPath: string; tmpDir: string }> {
  const chromeBin = resolveChromeBin();
  if (!chromeBin) throw new Error('No Chrome found for element preview');
  const tmpDir = mkdtempSync(join(tmpdir(), 'kora-elemprev-'));
  const cache = new Map<string, string | null>();
  const png = await rasterizeHtmlOverlay(
    chromeBin,
    opts.html,
    `prev_${Date.now().toString(36)}`,
    tmpDir,
    cache,
    {
      fullBleed: opts.fullBleed !== false,
      timelineBody: opts.timelineBody ?? '',
      frameW: 1080,
      frameH: 1920,
      lottieJson: opts.lottieJson ?? '',
    },
  );
  if (!png) throw new Error('Element preview raster failed');
  return { pngPath: png, tmpDir };
}

/**
 * Render an animated HTML + CSS + SVG + GSAP composition into a real 30–60fps
 * MP4 video clip using a single persistent headless Chromium instance over CDP
 * (zero per-frame process startup overhead). Falls back to batch CLI if CDP fails.
 * Also produces a 3x3 contact-sheet JPEG so the agent can visually verify its clip.
 */
async function renderFramesViaCdp(opts: {
  chromeBin: string;
  pageUrl: string;
  vpW: number;
  vpH: number;
  fps: number;
  totalFrames: number;
  tmpDir: string;
}): Promise<boolean> {
  const { chromeBin, pageUrl, vpW, vpH, fps, totalFrames, tmpDir } = opts;
  const userDataDir = join(tmpDir, 'chrome-prof');
  const child = spawn(
    chromeBin,
    [
      '--headless',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-sandbox',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  let ws: WebSocket | null = null;
  try {
    const wsUrl = await new Promise<string>((resolveUrl, rejectUrl) => {
      let buf = '';
      const timer = setTimeout(() => rejectUrl(new Error('CDP startup timeout')), 12000);
      child.stderr?.on('data', (chunk: Buffer) => {
        buf += String(chunk);
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolveUrl(m[1]!);
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        rejectUrl(new Error(`Chrome exited early (${code})`));
      });
    });

    ws = new WebSocket(wsUrl);
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('WS open timeout')), 8000);
      ws!.addEventListener('open', () => {
        clearTimeout(t);
        res();
      });
      ws!.addEventListener('error', () => {
        clearTimeout(t);
        rej(new Error('WS error'));
      });
    });

    let nextId = 1;
    const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
    const waiters: Array<{ method: string; res: (p: any) => void }> = [];

    ws.addEventListener('message', (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const w = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) w.rej(new Error(msg.error.message || 'CDP error'));
        else w.res(msg.result);
        return;
      }
      if (typeof msg.method === 'string') {
        for (let idx = waiters.length - 1; idx >= 0; idx--) {
          if (waiters[idx]!.method === msg.method) {
            const w = waiters.splice(idx, 1)[0]!;
            w.res(msg.params);
          }
        }
      }
    });

    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> => {
      const id = nextId++;
      return new Promise((res, rej) => {
        pending.set(id, { res, rej });
        const payload: Record<string, unknown> = { id, method, params };
        if (sessionId) payload.sessionId = sessionId;
        ws!.send(JSON.stringify(payload));
      });
    };

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send(
      'Emulation.setDeviceMetricsOverride',
      { width: vpW, height: vpH, deviceScaleFactor: 2, mobile: false },
      sessionId,
    );

    const loadDone = new Promise<void>((res) => {
      const t = setTimeout(res, 5000);
      waiters.push({
        method: 'Page.loadEventFired',
        res: () => {
          clearTimeout(t);
          res();
        },
      });
    });
    await send('Page.navigate', { url: pageUrl }, sessionId);
    await loadDone;
    // Wait for fonts/images to settle once.
    await send(
      'Runtime.evaluate',
      {
        expression: '(async()=>{if(document.fonts&&document.fonts.ready)await document.fonts.ready;})()',
        awaitPromise: true,
      },
      sessionId,
    );

    for (let i = 0; i < totalFrames; i++) {
      const tSec = i / fps;
      await send(
        'Runtime.evaluate',
        { expression: `window.__koraSeek(${tSec.toFixed(5)}, ${i});` },
        sessionId,
      );
      const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const framePath = join(tmpDir, `frame_${String(i).padStart(4, '0')}.png`);
      writeFileSync(framePath, Buffer.from(shot.data as string, 'base64'));
    }

    return true;
  } catch {
    return false;
  } finally {
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
}

export async function renderMotionClipToMp4(opts: {
  html: string;
  timelineBody?: string;
  durationSec: number;
  fps?: number;
  width?: number;
  height?: number;
  backgroundColor?: string;
  assetFileMap?: Record<string, string>;
}): Promise<{ mp4Path: string; mosaicPath: string; width: number; height: number; durationSec: number; fps: number; tmpDir: string }> {
  const chromeBin = resolveChromeBin();
  if (!chromeBin) throw new Error('No Chrome found for motion clip rendering');
  let clean = sanitizeOverlayHtml(opts.html);
  if (!clean.trim()) throw new Error('html is required for renderMotionClipToMp4');

  // Substitute {{asset:ID}} references with local file:// URLs so generated illustrations/photos render cleanly.
  if (opts.assetFileMap) {
    clean = clean.replace(/\{\{asset:([a-zA-Z0-9_-]+)\}\}/g, (_m, id: string) => {
      const p = opts.assetFileMap?.[id];
      return p ? `file://${p}` : '';
    });
  }

  const durationSec = clamp(opts.durationSec || 3, 0.5, 12);
  const fps = clamp(Math.round(opts.fps ?? 60), 6, 60);
  const width = Math.round(clamp(opts.width ?? 1080, 360, 1080) / 2) * 2;
  const height = Math.round(clamp(opts.height ?? 1920, 360, 1920) / 2) * 2;
  const vpW = Math.round(width / 2);
  const vpH = Math.round(height / 2);
  const bg = (opts.backgroundColor ?? '#F4EFE6').trim() || '#F4EFE6';
  const totalFrames = Math.max(4, Math.round(durationSec * fps));

  const tmpDir = mkdtempSync(join(tmpdir(), 'kora-motion-'));
  const gsapSrc = readGsapDist() ?? '';
  const safeBody = (opts.timelineBody ?? '').trim().replace(/<\/script/gi, '<\\/script');

  const pagePath = join(tmpDir, 'scene.html');
  writeFileSync(
    pagePath,
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${vpW},initial-scale=1">` +
      `<style>html,body{margin:0;padding:0;width:${vpW}px;height:${vpH}px;overflow:hidden;background:${bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}*{box-sizing:border-box}</style>` +
      `</head><body>${clean}` +
      (gsapSrc ? `<script>${gsapSrc}</script>` : '') +
      `<script>(function(){` +
      `var tl=typeof gsap!=='undefined'?gsap.timeline({paused:true}):null;` +
      `var __fn=${safeBody ? `new Function('tl','gsap','t','frame','duration',${JSON.stringify(safeBody)})` : 'null'};` +
      `var __built=false;` +
      `window.__koraSeek=function(t,f){` +
      `window.__KORA_T=t;window.__KORA_FRAME=f;window.__KORA_DURATION=${durationSec};` +
      `try{` +
      `if(tl&&!__built){if(__fn)__fn(tl,gsap,t,f,${durationSec});__built=true;}` +
      `else if(!tl&&__fn){__fn(null,null,t,f,${durationSec});}` +
      `if(tl)tl.seek(t,false);` +
      `if(typeof window.__onKoraFrame==='function')window.__onKoraFrame(t,f,${durationSec});` +
      `}catch(e){console.error(e);}` +
      `};` +
      `var sp=new URLSearchParams(location.search);` +
      `if(sp.has('t')){window.__koraSeek(parseFloat(sp.get('t')||'0')||0,parseInt(sp.get('f')||'0',10)||0);}` +
      `})();</script></body></html>`,
  );

  // Fast path: persistent Chromium over CDP (supports smooth 30–60fps in seconds).
  const cdpOk = await renderFramesViaCdp({
    chromeBin,
    pageUrl: `file://${pagePath}`,
    vpW,
    vpH,
    fps,
    totalFrames,
    tmpDir,
  });

  if (!cdpOk) {
    // Fallback: batch CLI screenshots (capped at 12fps so fallback stays fast).
    const BATCH = 6;
    for (let start = 0; start < totalFrames; start += BATCH) {
      const jobs: Promise<void>[] = [];
      for (let i = start; i < Math.min(totalFrames, start + BATCH); i++) {
        const tSec = (i / fps).toFixed(4);
        const framePath = join(tmpDir, `frame_${String(i).padStart(4, '0')}.png`);
        jobs.push(
          execFileAsync(
            chromeBin,
            [
              '--headless',
              '--disable-gpu',
              '--hide-scrollbars',
              '--no-sandbox',
              '--force-device-scale-factor=2',
              `--window-size=${vpW},${vpH}`,
              '--virtual-time-budget=200',
              `--screenshot=${framePath}`,
              `file://${pagePath}?t=${tSec}&f=${i}`,
            ],
            { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
          ).then(() => undefined),
        );
      }
      await Promise.all(jobs);
    }
  }

  const ffmpeg = resolveFfmpegBin();
  const mp4Path = join(tmpDir, 'motion.mp4');
  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-framerate',
      String(fps),
      '-i',
      join(tmpDir, 'frame_%04d.png'),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(fps),
      '-movflags',
      '+faststart',
      mp4Path,
    ],
    { timeout: 60000 },
  );

  // Build a 3x3 mosaic preview across the motion clip so the agent can visually verify it.
  const mosaicPath = join(tmpDir, 'mosaic.jpg');
  const step = Math.max(1, Math.floor(totalFrames / 9));
  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-i',
      mp4Path,
      '-vf',
      `select='not(mod(n\\,${step}))',scale=320:-2,tile=3x3:padding=4:margin=4:color=0x181818`,
      '-frames:v',
      '1',
      '-q:v',
      '4',
      mosaicPath,
    ],
    { timeout: 30000 },
  ).catch(async () => {
    await execFileAsync(
      ffmpeg,
      ['-y', '-i', join(tmpDir, `frame_${String(Math.min(totalFrames - 1, step)).padStart(4, '0')}.png`), '-vf', 'scale=480:-2', '-q:v', '4', mosaicPath],
      { timeout: 15000 },
    );
  });

  return { mp4Path, mosaicPath, width, height, durationSec, fps, tmpDir };
}

/** Rounded-rect / circle alpha mask via geq. Empty string when no mask needed. */
function alphaMaskFilter(wPx: number, hPx: number, circular: boolean, radiusPx: number): string {
  if (circular) {
    // Circle inscribed in the box (alpha only; chroma passes through untouched).
    return `format=yuva444p,geq=lum='p(X,Y)':a='if(lte(hypot(X-W/2\\,Y-H/2)\\,min(W\\,H)/2)\\,255\\,0)'`;
  }
  const r = clamp(Math.round(radiusPx), 0, Math.floor(Math.min(wPx, hPx) / 2));
  if (r <= 0) return 'format=yuva420p';
  const W = Math.round(wPx);
  const H = Math.round(hPx);
  const XR = W - r;
  const YB = H - r;
  // Rounded rect: opaque unless inside a corner square AND outside the corner arc.
  // (multiplication acts as logical AND; geq has no and() function here)
  return (
    `format=yuva444p,geq=lum='p(X,Y)':a='if(lt(X\\,${r})*lt(Y\\,${r})*gt(hypot(${r}-X\\,${r}-Y)\\,${r})\\,0\\,` +
    `if(gt(X\\,${XR})*lt(Y\\,${r})*gt(hypot(X-${XR}\\,${r}-Y)\\,${r})\\,0\\,` +
    `if(lt(X\\,${r})*gt(Y\\,${YB})*gt(hypot(${r}-X\\,Y-${YB})\\,${r})\\,0\\,` +
    `if(gt(X\\,${XR})*gt(Y\\,${YB})*gt(hypot(X-${XR}\\,Y-${YB})\\,${r})\\,0\\,255))))'`
  );
}

interface OverlayPlan {
  assetPath: string;
  isImage: boolean;
  srcInSec: number;
  durSec: number;
  offSec: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  zoom: number;
  fx: number;
  fy: number;
  circular: boolean;
  radiusPx: number;
  srcAspect: number;
}

/**
 * Renders the full editor timeline — narrative layouts (split/presenter/collage),
 * overlay cells with per-cell framing, hook text, captions and the audio bed —
 * into a vertical H.264 + AAC MP4, matching the WebCodecs preview composition.
 */
export async function renderDocumentToMp4(opts: RenderExportOptions): Promise<{
  outputPath: string;
  sizeBytes: number;
}> {
  const ffmpeg = resolveFfmpegBin();
  const baseRes = RESOLUTION_MAP[opts.resolution];
  const W = opts.qaFast ? 540 : baseRes.width;
  const H = opts.qaFast ? 960 : baseRes.height;
  const crf = opts.qaFast ? '28' : baseRes.crf;
  const effectiveFps = opts.qaFast && !opts.qaNativeFrames ? 10 : opts.fps;
  const doc = opts.document as unknown as AnyRec;
  const fps = num(doc?.canvas?.fps, 30) || 30;
  const tmpTexts = mkdtempSync(join(tmpdir(), 'kora-export-'));
  const textFiles: string[] = [];
  let textIdx = 0;

  const writeTextFile = (text: string): string => {
    const p = join(tmpTexts, `t${textIdx++}.txt`);
    writeFileSync(p, text);
    textFiles.push(p);
    return p;
  };

  const fontFile = await resolveFontFile();
  const fontRounded = await resolveFontFrom(FONT_ROUNDED_CANDIDATES);
  const chromeBin = resolveChromeBin();
  const htmlPngCache = new Map<string, string | null>();
  const resScale = W / 1080;

  try {
    const tracks: AnyRec[] = Array.isArray(doc?.timeline?.tracks) ? doc.timeline.tracks : [];
    const assets: AnyRec = doc?.assets ?? {};
    const appearance: AnyRec = doc?.appearance ?? {};
    const captionStyle: AnyRec = appearance?.captionStyle ?? {};

    const primaryId =
      doc?.semantics?.primaryNarrativeTrackId ??
      tracks.find((t) => t?.role === 'primaryNarrative')?.id;
    const narrativeClips = (tracks.find((t) => t?.id === primaryId)?.clips ?? [])
      .filter((c: AnyRec) => c?.enabled !== false && c?.kind === 'narrative')
      .sort((a: AnyRec, b: AnyRec) => num(a?.startFrame, 0) - num(b?.startFrame, 0));

    if (narrativeClips.length === 0) {
      throw new Error('No enabled narrative clips to export');
    }

    const projMeta = await stat(opts.projectDir).catch(() => null);
    if (!projMeta) throw new Error(`Project dir not found: ${opts.projectDir}`);

    const dimsCache = new Map<string, { w: number; h: number }>();
    // Stock/broll clips often ship with NO audio stream; referencing [N:a]
    // on them kills the whole filter graph ("matches no streams"), so probe
    // once per file and fall back to silence.
    const audioCache = new Map<string, boolean>();
    const fileHasAudio = async (assetPath: string): Promise<boolean> => {
      const hit = audioCache.get(assetPath);
      if (hit !== undefined) return hit;
      try {
        const probed = await probeMediaFile(assetPath);
        audioCache.set(assetPath, probed.hasAudio === true);
        return probed.hasAudio === true;
      } catch {
        audioCache.set(assetPath, true);
        return true;
      }
    };
    const probeDims = async (assetPath: string, asset: AnyRec): Promise<{ w: number; h: number }> => {
      const cached = dimsCache.get(assetPath);
      if (cached) return cached;
      const meta = asset?.metadata ?? {};
      let w = num(meta?.width, 0);
      let h = num(meta?.height, 0);
      if (!(w > 0 && h > 0)) {
        try {
          const probed = await probeMediaFile(assetPath);
          if (probed.width && probed.height) {
            w = probed.width;
            h = probed.height;
          }
        } catch {
          /* fall through to fallback */
        }
      }
      const dims = { w: w > 0 ? w : 16, h: h > 0 ? h : 9 };
      dimsCache.set(assetPath, dims);
      return dims;
    };

    const clipSec = (c: AnyRec) => ({
      start: (num(c?.startFrame, 0) / fps) as number,
      end: ((num(c?.startFrame, 0) + num(c?.durationFrames, 0)) / fps) as number,
    });

    const overlayTracks = tracks.filter((t) => t?.role === 'broll' && t?.hidden !== true);
    const graphicTracks = tracks.filter(
      (t) => (t?.role === 'graphics' || t?.role === 'graphic') && t?.hidden !== true,
    );
    const captionTracks = tracks.filter(
      (t) =>
        (t?.role === 'captions' || t?.role === 'managedCaptions' || t?.role === 'caption') &&
        t?.hidden !== true,
    );
    const audioTracks = tracks.filter((t) => t?.type === 'audio' && t?.hidden !== true);

    const graphicClips: AnyRec[] = graphicTracks.flatMap((t) =>
      (t?.clips ?? []).filter((c: AnyRec) => c?.enabled !== false && c?.kind === 'graphic'),
    );
    const captionClips: AnyRec[] = captionTracks.flatMap((t) =>
      (t?.clips ?? []).filter((c: AnyRec) => c?.enabled !== false && c?.kind === 'caption'),
    );

    // Vivobook-friendly: cap ffmpeg threads (default 2) so un export no
    // se come todos los cores ni la RAM con filter_complex pesados.
    const threadCount = Math.max(1, Math.min(8, Number(process.env.KORA_FFMPEG_THREADS ?? 2) || 2));
    const args: string[] = ['-y', '-threads', String(threadCount)];
    const filterParts: string[] = [];
    const segLabels: string[] = [];
    const segAudioLabels: string[] = [];
    const builtSegs: Array<{ v: string; a: string; dur: number; start: number }> = [];
    const bedLabels: string[] = [];
    const rawTransitions: AnyRec[] = Array.isArray((doc?.timeline as AnyRec)?.transitions)
      ? (doc.timeline as AnyRec).transitions.filter((t: unknown) => t && typeof t === 'object')
      : [];
    let inputIdx = 0;
    const skipped: string[] = [];

    const addInput = (extra: string[], file: string): number => {
      // Our transparent motion renders are VP9 WebM. FFmpeg's native VP9
      // decoder drops the separate alpha plane carried by these files.
      const decoder = /(?:^|[\\/])mot_[\w-]+\.webm$/i.test(file) ? ['-c:v', 'libvpx-vp9'] : [];
      args.push(...extra, ...decoder, '-i', file);
      return inputIdx++;
    };

    for (let seg = 0; seg < narrativeClips.length; seg++) {
      const clip = narrativeClips[seg];
      const { start: segS, end: segE } = clipSec(clip);
      const segDur = Math.max(0.2, segE - segS);
      const asset = assets?.[clip?.assetId];
      // Graphic-card filler: no footage, render a dark color segment so cards
      // keep timing contiguous and carry their graphics/captions.
      const isCardSeg = clip?.assetId === CARD_BG_ASSET_ID;
      const navPath = isCardSeg ? '__card_bg' : assetFilePath(opts.projectDir, '', asset);
      if (!navPath) {
        skipped.push(`narrative clip ${clip?.id} (missing asset)`);
        continue;
      }
      const props: AnyRec = clip?.properties ?? {};
      const layoutMode = String(props?.layoutMode ?? 'full');
      const splitRatio =
        layoutMode === 'split_top'
          ? clamp(num(props?.splitRatio, 0.42), 0.25, 0.75)
          : clamp(num(props?.splitRatio, 0.5), 0.25, 0.75);
      const framing: AnyRec = (props?.framing ?? {}) as AnyRec;
      const navZoom = clamp(num(framing?.zoom, 1), 0.4, 3);
      const navOffXPx = (num(framing?.x, 0) / 100) * W;
      const navOffYPx = (num(framing?.y, 0) / 100) * H;
      const personMatte = props?.personMatte === true;

      const navSrcIn = Math.max(0, num(clip?.sourceInSec, 0));
      // Overlays active during this segment (needed ahead of the matte decision).
      const segOverlays: Array<{ clip: AnyRec; ovS: number; ovE: number; behind: boolean }> = [];
      for (const t of overlayTracks) {
        for (const c of t?.clips ?? []) {
          if (!c || c?.enabled === false || c?.kind !== 'media') continue;
          const { start: ovS, end: ovE } = clipSec(c);
          if (ovE <= segS || ovS >= segE) continue;
          const layer = c?.pipLayout?.layer ?? (c?.pipLayout?.layout === 'presenter' ? 'behind_person' : 'front');
          segOverlays.push({ clip: c, ovS: Math.max(ovS, segS), ovE: Math.min(ovE, segE), behind: layer === 'behind_person' });
        }
      }

      // Clip speed: the timeline stores post-speed frames, so the source span
      // is longer — decode it fully, then re-time to the segment duration.
      const navSpeed = clamp(num(props?.speed, 1), 0.25, 4);
      const srcSpan = Math.max(0.2, num(clip?.sourceOutSec, segDur) - navSrcIn);
      // One input feeds both picture and sound (halves decode + RAM vs dual inputs).
      // Card segments use a lavfi color source; muted narrative uses silence.
      const navMuted = clip?.muted === true || props?.audioMuted === true;
      const navIn = isCardSeg
        ? addInput(['-f', 'lavfi', '-t', String(f2(segDur))], `color=c=0x0e0e11:s=${W}x${H}:r=${fps}`)
        : addInput(['-ss', String(navSrcIn), '-t', String(f2(srcSpan))], navPath);
      const navAudIn = navIn;

      // Narrative cover into its layout rect (split-aware), with manual framing.
      const even = (v: number): number => Math.max(2, Math.round(v) & ~1);
      let navRect = { x: 0, y: 0, w: W, h: H };
      if (layoutMode === 'split_bottom') {
        const y = even(H * splitRatio);
        navRect = { x: 0, y, w: W, h: even(H - y) };
      } else if (layoutMode === 'split_top') {
        navRect = { x: 0, y: 0, w: W, h: even(H * splitRatio) };
      }
      const rw = navRect.w;
      const rh = navRect.h;
      // The cutout path needs the raw narrative twice (cover + masked cutout),
      // so pre-split it. Pads feed a single consumer each in ffmpeg.
      let matteProbePath: string | null =
        personMatte && asset?.matteUrl ? matteFilePath(opts.projectDir, '', asset.matteUrl) : null;
      if (matteProbePath) {
        try {
          await stat(matteProbePath);
        } catch {
          matteProbePath = null;
        }
      }
      // Arm whenever the clip carries a matte (like the preview's hasMainMatte):
      // recorte total applies even with no behind content at all.
      const matteArmed = matteProbePath !== null;
      if (matteArmed) {
        filterParts.push(`[${navIn}:v]split=2[nc_${seg}][nf_${seg}]`);
      }
      const navCoverSrc = matteArmed ? `nc_${seg}` : `${navIn}:v`;
      // Adjacent transitions applied to the narrative only (like the preview):
      // punch-in zoom (scale pulse) and whip-pan (horizontal shake).
      const trAt = (t: number, fx: string) =>
        rawTransitions.find(
          (tr) => String(tr?.effect) === fx && Math.abs(num(tr?.atSec, -1) - t) < 0.15,
        );
      const headZoom = trAt(segS, 'zoom');
      const tailZoom = trAt(segE, 'zoom');
      const headWhip = trAt(segS, 'whip_pan');
      const tailWhip = trAt(segE, 'whip_pan');
      const headShake = trAt(segS, 'shake');
      const tailShake = trAt(segE, 'shake');
      const dHead = Math.min(num((headZoom ?? headWhip ?? headShake)?.durationSec, 0.35) / 2, segDur / 2);
      const dTail = Math.min(num((tailZoom ?? tailWhip ?? tailShake)?.durationSec, 0.35) / 2, segDur / 2);
      const useHeadZoom = headZoom !== undefined && dHead > 0.01;
      const useTailZoom = tailZoom !== undefined && dTail > 0.01;
      const useHeadWhip = !useHeadZoom && !useTailZoom && headWhip !== undefined && dHead > 0.01;
      const useTailWhip =
        !useHeadZoom && !useTailZoom && !useHeadWhip && tailWhip !== undefined && dTail > 0.01;
      const useHeadShake =
        !useHeadZoom && !useTailZoom && !useHeadWhip && !useTailWhip && headShake !== undefined && dHead > 0.01;
      const useTailShake =
        !useHeadZoom && !useTailZoom && !useHeadWhip && !useTailWhip && tailShake !== undefined && dTail > 0.01;
      // Horizontal shake, continuous across the cut (peak at the cut).
      // Sign: crop window moves opposite to the image (image goes left).
      const whipAmp = f2(0.18 * W);
      const xh = useHeadWhip ? `if(lt(t\\,${f3(dHead)})\\,${whipAmp}*sin(PI*(0.5+t/${f3(dHead)}))\\,0)` : '0';
      const xt = useTailWhip
        ? `if(gt(t\\,${f2(segDur - dTail)})\\,${whipAmp}*sin(PI*0.5*(t-${f2(segDur - dTail)})/${f3(dTail)})\\,0)`
        : '0';
      // Handheld shake burst — same closed form as the preview canvas
      // (magnitude 0.035, 3 oscillations, envelope peaking at the cut).
      const shx = f2(0.035 * W);
      const shy = f2(0.035 * H);
      const xsh = useHeadShake
        ? `if(lt(t\\,${f3(dHead)})\\,${shx}*sin(PI*(0.5+t/(2*${f3(dHead)})))*cos(6*PI*(0.5+t/(2*${f3(dHead)})))\\,0)`
        : '0';
      const xst = useTailShake
        ? `if(gt(t\\,${f2(segDur - dTail)})\\,${shx}*sin(PI*(0.5-(${f2(segDur)}-t)/(2*${f3(dTail)})))*cos(6*PI*(0.5-(${f2(segDur)}-t)/(2*${f3(dTail)})))\\,0)`
        : '0';
      const ysh = useHeadShake
        ? `if(lt(t\\,${f3(dHead)})\\,0.7*${shy}*sin(PI*(0.5+t/(2*${f3(dHead)})))*cos(6*PI*(0.5+t/(2*${f3(dHead)}))+PI/2)\\,0)`
        : '0';
      const yst = useTailShake
        ? `if(gt(t\\,${f2(segDur - dTail)})\\,0.7*${shy}*sin(PI*(0.5-(${f2(segDur)}-t)/(2*${f3(dTail)})))*cos(6*PI*(0.5-(${f2(segDur)}-t)/(2*${f3(dTail)}))+PI/2)\\,0)`
        : '0';
      const setptsV = navSpeed !== 1 ? `setpts=(PTS-STARTPTS)/${f2(navSpeed)},` : '';
      // Whip shakes up to 0.18W sideways: pre-scale ~1.4x so the crop never
      // hits the edge (matches the preview translate range). Shake peaks at
      // 0.035W: 1.12x margin covers it.
      const animMargin = useHeadWhip || useTailWhip ? 1.4 : useHeadShake || useTailShake ? 1.12 : 1;
      // Cover + zoom via one scale, then crop with manual offsets (+ whip shake).
      // All sizes here are STATIC per frame (no animated resizes mid-stream).
      const navCovered = `ncover_${seg}`;
      // NOTE: scale outputs are truncated to even dims (yuv420p requirement).
      // pad-then-crop supports zoom-out (<1x) with pillarbox instead of an invalid crop.
      const navCoverFilters = (padColor: string, outFormat: string): string =>
        // Normalize timestamps FIRST so every `t`/enable/fade below is segment-relative.
        `setpts=PTS-STARTPTS,` +
        `scale=w='trunc(max(${rw}\\,${rh}*dar)*${f2(navZoom)}*${f2(animMargin)}/2)*2':h='trunc(max(${rh}\\,${rw}/dar)*${f2(navZoom)}*${f2(animMargin)}/2)*2',` +
        `pad='max(iw\\,${rw})':'max(ih\\,${rh})':x='(ow-iw)/2':y='(oh-ih)/2':color=${padColor},` +
        `crop=${rw}:${rh}:x='min(max((in_w-${rw})/2-(${f2(navOffXPx)})-(${xh})-(${xt})-(${xsh})-(${xst})\\,0)\\,in_w-${rw})':y='min(max((in_h-${rh})/2-(${f2(navOffYPx)})-(${ysh})-(${yst})\\,0)\\,in_h-${rh})',` +
        `${setptsV}setsar=1,fps=${opts.fps},format=${outFormat}`;
      // Zoom punch 1 -> 1.14 -> 1 across the cut, as a static 1.14x layer
      // fading in/out over the head/tail (constant frame sizes throughout).
      // Output label is always `${tagBase}p`.
      const punchFd = f2(Math.min(0.167, segDur / 2));
      const applyPunch = (tagIn: string, tagBase: string): string => {
        let cur = tagIn;
        if (useHeadZoom) {
          filterParts.push(
            `[${cur}]split[${tagBase}b][${tagBase}z];` +
              `[${tagBase}z]scale=w='trunc(${rw}*1.14/2)*2':h='trunc(${rh}*1.14/2)*2',` +
              `crop=${rw}:${rh},format=yuva420p,` +
              `fade=t=out:st=0:d=${punchFd}:alpha=1[${tagBase}f];` +
              `[${tagBase}b][${tagBase}f]overlay=0:0[${tagBase}h]`,
          );
          cur = `${tagBase}h`;
        }
        if (useTailZoom) {
          filterParts.push(
            `[${cur}]split[${tagBase}tb][${tagBase}tz];` +
              `[${tagBase}tz]scale=w='trunc(${rw}*1.14/2)*2':h='trunc(${rh}*1.14/2)*2',` +
              `crop=${rw}:${rh},format=yuva420p,` +
              `fade=t=in:st=${f2(segDur - Number(punchFd))}:d=${punchFd}:alpha=1[${tagBase}tf];` +
              `[${tagBase}tb][${tagBase}tf]overlay=0:0[${tagBase}t]`,
          );
          cur = `${tagBase}t`;
        }
        if (cur !== tagIn) {
          filterParts.push(`[${cur}]null[${tagBase}p]`);
          return `${tagBase}p`;
        }
        return tagIn;
      };
      filterParts.push(`[${navCoverSrc}]${navCoverFilters('black', 'yuv420p')}[${navCovered}]`);
      // Punched label replaces the plain cover downstream (base, split canvas,
      // cutout split). The cutout gets the same punch right after its chain.
      let navFinal = navCovered;
      if (useHeadZoom || useTailZoom) {
        navFinal = applyPunch(navCovered, `punch_${seg}`);
      }
      const atempo = navSpeed !== 1 ? `,${atempoChain(navSpeed)}` : '';
      // Card segments carry no audio and muted narrative stays silent:
      // the voice (VO takes, beds, SFX) lives on the audio track instead.
      // Same for video files with no audio stream (typical for stock/broll).
      const navHasAudio = isCardSeg ? false : await fileHasAudio(navPath);
      filterParts.push(
        isCardSeg || navMuted || !navHasAudio
          ? `anullsrc=r=48000:cl=stereo:d=${f2(segDur)}[aseg_${seg}]`
          : `[${navAudIn}:a]aresample=48000,aformat=channel_layouts=stereo${atempo}[aseg_${seg}]`,
      );
      segAudioLabels.push(`[aseg_${seg}]`);

      // Helpers to plan + build one overlay branch.
      const planOverlay = async (c: AnyRec, ovS: number, ovE: number): Promise<OverlayPlan | null> => {
        const ovAsset = assets?.[c?.assetId];
        const ovPath = assetFilePath(opts.projectDir, '', ovAsset);
        if (!ovPath) return null;
        const box: AnyRec = c?.box ?? {};
        const pip: AnyRec = c?.pipLayout ?? {};
        const dims = await probeDims(ovPath, ovAsset);
        const isImage = ovAsset?.kind === 'image';
        const srcIn = num(c?.sourceInSec, 0) + Math.max(0, ovS - clipSec(c).start);
        return {
          assetPath: ovPath,
          isImage,
          srcInSec: Math.max(0, srcIn),
          durSec: Math.max(0.2, ovE - ovS),
          offSec: Math.max(0, ovS - segS),
          boxX: num(box?.x, pip?.x ?? 0.62),
          boxY: num(box?.y, pip?.y ?? 0.62),
          boxW: num(box?.w, pip?.width ?? 0.32),
          boxH: num(box?.h, pip?.height ?? 0.28),
          zoom: clamp(num(box?.zoom, 1), 1, 3),
          fx: clamp(num(box?.focusX, 0.5), 0, 1),
          fy: clamp(num(box?.focusY, 0.5), 0, 1),
          circular: pip?.circularMask === true,
          radiusPx: num(pip?.borderRadius, 16) * 1.5 * resScale,
          srcAspect: dims.w / dims.h,
        };
      };

      const buildOverlayBranch = (plan: OverlayPlan, inputIdx: number, tag: string): { ox: number; oy: number } => {
        const ox = Math.round(plan.boxX * W);
        const oy = Math.round(plan.boxY * H);
        const ow = Math.max(2, Math.round(plan.boxW * W) & ~1);
        const oh = Math.max(2, Math.round(plan.boxH * H) & ~1);
        const dstAspect = ow / oh;
        const mismatch = plan.srcAspect / dstAspect;
        const severe = mismatch >= 2.5 || mismatch <= 0.4;
        const mask = alphaMaskFilter(ow, oh, plan.circular, plan.radiusPx);
        const masked = mask ? `,${mask}` : ',format=yuva420p';
        const shifted = `,setpts=PTS+${plan.offSec.toFixed(9)}/TB`;
        if (severe && plan.zoom <= 1.001) {
          // Blurred backdrop + sharp contain-fit: nothing important gets cropped.
          filterParts.push(
            `[${inputIdx}:v]setpts=PTS-STARTPTS,split[${tag}a][${tag}b];` +
              `[${tag}a]scale=${ow}:${oh}:force_original_aspect_ratio=increase,crop=${ow}:${oh},gblur=sigma=40:steps=2[${tag}bg];` +
              `[${tag}b]scale=${ow}:${oh}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2[${tag}fg];` +
              `[${tag}bg][${tag}fg]overlay=(W-w)/2:(H-h)/2:shortest=1,fps=${opts.fps}${masked}${shifted}[${tag}done]`,
          );
        } else {
          // Cover + manual zoom/focus: focal point lands on the box center.
          const z = f2(plan.zoom);
          filterParts.push(
            `[${inputIdx}:v]setpts=PTS-STARTPTS,scale=w='trunc(max(${ow}\\,${oh}*dar)*${z}/2)*2':h='trunc(max(${oh}\\,${ow}/dar)*${z}/2)*2',` +
              `crop=${ow}:${oh}:x='min(max(${f3(plan.fx)}*in_w-${ow}/2\\,0)\\,in_w-${ow})':y='min(max(${f3(plan.fy)}*in_h-${oh}/2\\,0)\\,in_h-${oh})',` +
              `fps=${opts.fps}${masked}${shifted}[${tag}done]`,
          );
        }
        return { ox, oy };
      };

      // Cutout path (decided above): mask the raw narrative FIRST so
      // transparency is real, then frame the cutout exactly like the video.
      // Mirrors the preview: video → behind content → masked subject on top.
      let matteIn: number | null = null;
      let cutoutFull: string | null = null;
      if (matteArmed && matteProbePath) {
        // Matte follows the SOURCE timeline (pre-speed): same window, same re-time.
        matteIn = addInput(['-ss', String(navSrcIn), '-t', String(f2(srcSpan))], matteProbePath);
        filterParts.push(
          `[${matteIn}:v]setpts=PTS-STARTPTS,setsar=1,fps=${opts.fps}[matteSrc_${seg}];` +
            `[matteSrc_${seg}][nf_${seg}]scale2ref[mS_${seg}][nfS_${seg}];` +
            `[mS_${seg}]format=gray[mSg_${seg}];` +
            `[nfS_${seg}]format=yuva420p[nfA_${seg}];` +
            `[nfA_${seg}][mSg_${seg}]alphamerge[cutRaw_${seg}];` +
            `[cutRaw_${seg}]${navCoverFilters('black@0', 'yuva420p')}[cutoutFull_${seg}]`,
        );
        cutoutFull = `cutoutFull_${seg}`;
        if (useHeadZoom || useTailZoom) {
          cutoutFull = applyPunch(cutoutFull, `punchcut_${seg}`);
        }
      }

      // Behind-person graphics (texto detrás) — needed before the base decision.
      const segBehindGfx = graphicClips.filter((g) => {
        const { start, end } = clipSec(g);
        // Custom HTML elements own their pixels: never draw their fallback text.
        return end > segS && start < segE && (g?.block?.personLayer === 'behind') && !g?.block?.html;
      });

      // Recorte total (matches the preview): matte ON without a behind overlay
      // means NO room — the subject floats over a dark backdrop, never video.
      const matteNoBehind = matteIn !== null && !segOverlays.some((o) => o.behind);
      let base = navFinal;
      if (matteNoBehind && layoutMode !== 'split_bottom' && layoutMode !== 'split_top') {
        filterParts.push(`color=c=0x101014:s=${W}x${H}:d=${f2(segDur)},format=yuv420p,fps=${opts.fps}[dark_${seg}]`);
        base = `dark_${seg}`;
      }
      if (layoutMode === 'split_bottom' || layoutMode === 'split_top') {
        // Canvas starts black; narrative occupies its sub-rect (dark when recorte total).
        filterParts.push(`color=c=black:s=${W}x${H}:d=${f2(segDur)},format=yuv420p[canvas_${seg}]`);
        if (matteNoBehind) {
          filterParts.push(
            `color=c=0x101014:s=${rw}x${rh}:d=${f2(segDur)},format=yuv420p,fps=${opts.fps}[darkrect_${seg}]`,
          );
          filterParts.push(
            `[canvas_${seg}][darkrect_${seg}]overlay=${navRect.x}:${navRect.y}:shortest=1,format=yuv420p[base_${seg}]`,
          );
        } else {
          filterParts.push(
            `[canvas_${seg}][${navFinal}]overlay=${navRect.x}:${navRect.y}:shortest=1,format=yuv420p[base_${seg}]`,
          );
        }
        base = `base_${seg}`;
        const lineY = Math.round(H * splitRatio);
        filterParts.push(
          `[${base}]drawbox=x=0:y=${lineY - 2}:w=iw:h=4:color=black@0.65:t=fill[basebox_${seg}]`,
        );
        base = `basebox_${seg}`;
      }

      // Behind-person overlays (presenter backdrop).
      const behindOvs = segOverlays.filter((o) => o.behind);
      if (behindOvs.length > 0 && matteIn !== null) {
        for (let bi = 0; bi < behindOvs.length; bi++) {
          const o = behindOvs[bi]!;
          const plan = await planOverlay(o.clip, o.ovS, o.ovE);
          if (!plan) continue;
          const tag = `s${seg}b${bi}`;
          const extra = plan.isImage ? ['-loop', '1', '-t', String(plan.durSec)] : ['-ss', String(plan.srcInSec), '-t', String(plan.durSec)];
          const inp = addInput(extra, plan.assetPath);
          buildOverlayBranch({ ...plan, boxX: 0, boxY: 0, boxW: 1, boxH: 1 }, inp, tag);
          const a = plan.offSec.toFixed(9);
          const b = (plan.offSec + plan.durSec).toFixed(9);
          filterParts.push(
            `[${base}][${tag}done]overlay=0:0:enable='between(t\\,${a}\\,${b})'[baseb_${seg}_${bi}]`,
          );
          base = `baseb_${seg}_${bi}`;
        }
      }

      // Behind-person graphics (texto detrás) before the cutout merge
      // (segBehindGfx was computed above, ahead of the matte decision).
      const textFilter = (text: string, o: {
        size: number; color: string; box?: string; border?: string; xOff: number; yBase: number; a: string; b: string; font?: string; endExclusive?: boolean;
      }): string | null => {
        const ff = o.font ?? fontFile;
        if (!ff) return null;
        const p = writeTextFile(text);
        const parts = [
          `fontfile=${ff}`,
          `textfile='${p}'`,
          `fontsize=${Math.max(12, Math.round(o.size * resScale))}`,
          `fontcolor=${o.color}`,
          `x='(w-text_w)/2+(${f2(o.xOff)})'`,
          `y='${f2(o.yBase)}-text_h/2'`,
          o.endExclusive
          ? `enable='gte(t\\,${o.a})*lt(t\\,${o.b})'`
          : `enable='between(t\\,${o.a}\\,${o.b})'`,
        ];
        if (o.box) parts.push(o.box);
        if (o.border) parts.push(o.border);
        return `drawtext=${parts.join(':')}`;
      };

      // Front graphics (hooks) filter lives up here.
      const segFrontGfx = graphicClips.filter((g) => {
        const { start, end } = clipSec(g);
        return end > segS && start < segE && (g?.block?.personLayer !== 'behind') && !g?.block?.html;
      });
      // Graphic y is % from screen center; omitting y lands in the default
      // top-center hook slot. No implicit stacking (mirrors the preview).
      const gfxY = (b: AnyRec): number =>
        H * (0.5 + (typeof b?.y === 'number' ? b.y : -32) / 100);
      for (const g of segBehindGfx) {
        const b = (g?.block ?? {}) as AnyRec;
        const text = String(b?.text ?? '').trim();
        if (!text) continue;
        const { start, end } = clipSec(g);
        const dt = textFilter(text, {
          size: 76 * num(b?.scale, 1),
          color: typeof b?.color === 'string' ? b.color : 'white',
          box: 'box=1:boxcolor=black@0.55:boxborderw=14',
          xOff: (num(b?.x, 0) / 100) * W,
          yBase: gfxY(b),
          a: f2(Math.max(start, segS) - segS),
          b: f2(Math.min(end, segE) - segS),
        });
        if (dt) {
          filterParts.push(`[${base}]${dt}[baseg_${seg}_${g?.id ?? 'x'}]`);
          base = `baseg_${seg}_${g?.id ?? 'x'}`;
        }
      }

      // Cutout merge with real transparency (matches the preview): the
      // pre-framed cutout (cutoutFull) is alpha-composited over the background.
      if (cutoutFull !== null) {
        const isSplitMatte = layoutMode === 'split_bottom' || layoutMode === 'split_top';
        const atX = isSplitMatte ? navRect.x : 0;
        const atY = isSplitMatte ? navRect.y : 0;
        filterParts.push(`[${base}][${cutoutFull}]overlay=${atX}:${atY}[vmerge_${seg}]`);
        base = `vmerge_${seg}`;
      }

      // Front overlays.
      const frontOvs = segOverlays.filter((o) => !o.behind);
      for (let fi = 0; fi < frontOvs.length; fi++) {
        const o = frontOvs[fi]!;
        const plan = await planOverlay(o.clip, o.ovS, o.ovE);
        if (!plan) continue;
        const tag = `s${seg}f${fi}`;
        const extra = plan.isImage
          ? ['-loop', '1', '-t', String(plan.durSec)]
          : ['-ss', String(plan.srcInSec), '-t', String(plan.durSec)];
        const inp = addInput(extra, plan.assetPath);
        buildOverlayBranch(plan, inp, tag);
        const ox = Math.round(plan.boxX * W);
        const oy = Math.round(plan.boxY * H);
        const a = plan.offSec.toFixed(9);
        const b = (plan.offSec + plan.durSec).toFixed(9);
        filterParts.push(
          `[${base}][${tag}done]overlay=${ox}:${oy}:enable='between(t\\,${a}\\,${b})'[basef_${seg}_${fi}]`,
        );
        base = `basef_${seg}_${fi}`;
      }

      // (segFrontGfx is declared above, ahead of the stacking index helper.)
      const styleSize: Record<string, number> = { bold: 88, pop: 88, editorial: 76, outline: 88, caps: 80 };
      for (const g of segFrontGfx) {
        const b = (g?.block ?? {}) as AnyRec;
        const text = String(b?.text ?? '').trim();
        if (!text) continue;
        const { start, end } = clipSec(g);
        const styleId = String(b?.style ?? 'bold');
        const dt = textFilter(text, {
          size: (styleSize[styleId] ?? 76) * num(b?.scale, 1),
          color: typeof b?.color === 'string' ? b.color : styleId === 'pop' ? 'white' : 'white',
          box: styleId === 'pop' ? 'box=1:boxcolor=#FF7833:boxborderw=22' : 'box=1:boxcolor=black@0.55:boxborderw=14',
          border: 'borderw=2:bordercolor=black@0.8',
          font: styleId === 'pop' || styleId === 'caps' ? fontRounded ?? undefined : undefined,
          xOff: (num(b?.x, 0) / 100) * W,
          yBase: gfxY(b),
          a: f2(Math.max(start, segS) - segS),
          b: f2(Math.min(end, segE) - segS),
        });
        if (dt) {
          filterParts.push(`[${base}]${dt}[baset_${seg}_${g?.id ?? 'x'}]`);
          base = `baset_${seg}_${g?.id ?? 'x'}`;
        }
      }

      // Captions. Karaoke with word timings renders through libass for a real
      // highlight sweep (TikTok-style); other presets keep drawtext boxes.
      const preset = String(captionStyle?.preset ?? 'classic');
      const karaokeSet = new Set<AnyRec>();
      if (preset === 'karaoke') {
        for (const c of captionClips) {
          const { start, end } = clipSec(c);
          if (end <= segS || start >= segE) continue;
          const words = (c?.block as AnyRec | undefined)?.words;
          if (Array.isArray(words) && words.length > 0) karaokeSet.add(c);
        }
      }
      if (karaokeSet.size > 0) {
        const karaokeEvents: KaraokeEvent[] = [...karaokeSet].flatMap((c) => {
          const cStart = num((c as AnyRec)?.startFrame, 0) / fps;
          const cDur = num((c as AnyRec)?.durationFrames, 0) / fps;
          const cEnd = cStart + cDur;
          const a = Math.max(cStart, segS) - segS;
          const b = Math.min(cEnd, segE) - segS;
          if (!(b > a)) return [];
          const shift = Math.max(0, segS - cStart);
          const rawWords = ((c as AnyRec)?.block as AnyRec | undefined)?.words;
          if (!Array.isArray(rawWords)) return [];
          const words = rawWords.flatMap((rw) => {
            const r = (rw ?? {}) as AnyRec;
            const t = String(r?.w ?? '').trim();
            if (!t) return [];
            const s = Math.max(0, num(r?.s, 0) - shift);
            const e = Math.max(0.01, num(r?.e, 0) - shift);
            if (!(e > s)) return [];
            return [{ t, s, e }];
          });
          if (words.length === 0) return [];
          return [{ a, b, words }];
        });
        if (karaokeEvents.length === 0) {
          karaokeSet.clear();
        } else {
          const karaokeScale = clamp(num(captionStyle?.scale, 1), 0.5, 2.5);
          const assPath = writeTextFile(buildKaraokeAss(karaokeEvents, {
            W, H,
            fontSize: Math.max(12, Math.round(58 * karaokeScale * resScale)),
            cx: W / 2 + (num(captionStyle?.x, 0) / 100) * W,
            cy: 0.87 * H + (num(captionStyle?.y, 0) / 100) * H,
          }));
          const escAss = assPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:').replace(/,/g, '\\,').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
          filterParts.push(`[${base}]ass='${escAss}'[basec_${seg}_karaoke]`);
          base = `basec_${seg}_karaoke`;
        }
      }
      const capColor = typeof captionStyle?.color === 'string' ? captionStyle.color : 'white';
      const capScale = clamp(num(captionStyle?.scale, 1), 0.5, 2.5);
      const look = captionPresetLook(preset, capColor);
      for (const c of captionClips) {
        const { start, end } = clipSec(c);
        if (end <= segS || start >= segE) continue;
        if (karaokeSet.has(c)) continue;
        const rawText = String(c?.block?.text ?? '').trim();
        if (!rawText) continue;
        const text = look.upper ? rawText.toUpperCase() : rawText;
        const dt = textFilter(text, {
          size: 58 * capScale,
          color: look.fontColor,
          box: look.box || undefined,
          border: look.border,
          font: look.roundedFont ? fontRounded ?? undefined : undefined,
          xOff: (num(captionStyle?.x, 0) / 100) * W,
          yBase: 0.87 * H + (num(captionStyle?.y, 0) / 100) * H,
          a: (Math.max(start, segS) - segS).toFixed(9),
          b: (Math.min(end, segE) - segS).toFixed(9),
          endExclusive: true,
        });
        if (dt) {
          filterParts.push(`[${base}]${dt}[basec_${seg}_${c?.id ?? 'x'}]`);
          base = `basec_${seg}_${c?.id ?? 'x'}`;
        }
      }
      if (!fontFile && (segFrontGfx.length > 0 || captionClips.length > 0)) {
        skipped.push('text (no system font found)');
      }

      // HTML overlays (comment bubbles, stickers, hand-drawn arrows): rasterized
      // with headless Chrome at preview scale, then composited like the preview
      // (centered at the same anchor, entrance animation resolved to rest state).
      const segHtmlGfx = graphicClips
        .filter((g) => {
          const { start, end } = clipSec(g);
          return (
            end > segS &&
            start < segE &&
            (typeof g?.block?.lottieJson === 'string' ||
              (typeof g?.block?.html === 'string' && g.block.html.trim()))
          );
        })
        .sort((a, b) => num(a?.startFrame, 0) - num(b?.startFrame, 0));
      if (segHtmlGfx.length > 0 && !chromeBin) {
        skipped.push('html overlays (no Chrome found)');
      }
      for (let hi = 0; hi < segHtmlGfx.length; hi++) {
        const g = segHtmlGfx[hi]!;
        if (!chromeBin) break;
        const b = (g?.block ?? {}) as AnyRec;
        const { start, end } = clipSec(g);
        const full = typeof b?.libraryItemId === 'string' && (b.libraryItemId as string).length > 0;
        const hKey = createHash('sha1').update(full ? `full|${W}x${H}|` : 'box|').update(String(b.html)).update(String((b as AnyRec)?.timelineBody ?? '')).update(String((b as AnyRec)?.lottieJson ?? '')).digest('hex').slice(0, 16);
        const png = await rasterizeHtmlOverlay(chromeBin, String(b.html), hKey, tmpTexts, htmlPngCache, { fullBleed: full, timelineBody: typeof (b as AnyRec)?.timelineBody === 'string' ? String((b as AnyRec).timelineBody) : '', frameW: W, frameH: H, lottieJson: typeof (b as AnyRec)?.lottieJson === 'string' ? String((b as AnyRec).lottieJson) : '' });
        if (!png) {
          skipped.push(`html overlay ${g?.id ?? hi} (raster failed)`);
          continue;
        }
        const overlapS = Math.max(start, segS);
        const overlapE = Math.min(end, segE);
        const hIn = addInput(['-loop', '1', '-t', String(Math.max(0.2, overlapE - overlapS))], png);
        const hTag = `s${seg}h${hi}`;
        if (full) {
          filterParts.push(`[${hIn}:v]format=yuva420p,fps=${opts.fps},format=yuva420p[${hTag}]`);
          filterParts.push(
            `[${base}][${hTag}]overlay=x=0:y=0:enable='between(t\\,${f2(overlapS - segS)}\\,${f2(overlapE - segS)})'[baseh_${seg}_${hi}]`,
          );
          base = `baseh_${seg}_${hi}`;
          continue;
        }
        const hScale = num(b?.scale, 1);
        const hRot = num(b?.rotation, 0);
        // Screenshot is 360 CSS px wide at DSF 3; K maps it to export pixels.
        const K = (hScale * W) / (HTML_DESIGN_WIDTH * HTML_DSF);
        const rotPart =
          hRot !== 0
            ? `,rotate=${f3((hRot * Math.PI) / 180)}:fillcolor=none:ow='rotw(${f3((hRot * Math.PI) / 180)})':oh='roth(${f3((hRot * Math.PI) / 180)})'`
            : '';
        filterParts.push(
          `[${hIn}:v]format=yuva420p,scale=trunc(iw*${f3(K)}/2)*2:trunc(ih*${f3(K)}/2)*2${rotPart},fps=${opts.fps},format=yuva420p[${hTag}]`,
        );
        const hCx = W * (0.5 + num(b?.x, 0) / 100);
        const hCy = H * (0.5 + (typeof b?.y === 'number' ? b.y : -32) / 100);
        filterParts.push(
          `[${base}][${hTag}]overlay=x='${f2(hCx)}-w/2':y='${f2(hCy)}-h/2':enable='between(t\\,${f2(overlapS - segS)}\\,${f2(overlapE - segS)})'[baseh_${seg}_${hi}]`,
        );
        base = `baseh_${seg}_${hi}`;
      }

      filterParts.push(`[${base}]trim=duration=${f2(segDur)},setpts=PTS-STARTPTS[vseg_${seg}]`);
      segLabels.push(`[vseg_${seg}]`);
      builtSegs.push({ v: `vseg_${seg}`, a: `aseg_${seg}`, dur: segDur, start: segS });
    }

    // Stitch segments: hard cuts concatenate; dissolve/flash boundaries blend
    // with xfade (+acrossfade for audio) exactly like the preview transitions.
    const xfRuns: Array<typeof builtSegs> = [];
    {
      let cur: typeof builtSegs = [];
      const flushRun = () => {
        if (cur.length > 0) xfRuns.push(cur);
        cur = [];
      };
      const matchBlend = (t: number): AnyRec | undefined =>
        rawTransitions.find(
          (tr) =>
            (String(tr?.effect) === 'dissolve' || String(tr?.effect) === 'flash') &&
            Math.abs(num(tr?.atSec, -1) - t) < 0.15,
        );
      for (const s of builtSegs) {
        const tr = cur.length > 0 ? matchBlend(s.start) : undefined;
        if (tr) {
          const d = Math.min(num(tr?.durationSec, 0.35), cur[cur.length - 1]!.dur, s.dur);
          if (d >= 0.05) {
            (s as AnyRec).__blend = {
              effect: String(tr.effect) === 'flash' ? 'fadewhite' : 'dissolve',
              d,
            };
            cur.push(s);
            continue;
          }
        }
        flushRun();
        cur.push(s);
      }
      flushRun();
    }
    const runV: string[] = [];
    const runA: string[] = [];
    xfRuns.forEach((run, ri) => {
      let vv = run[0]!.v;
      let aa = run[0]!.a;
      let runDur = run[0]!.dur;
      for (let k = 1; k < run.length; k++) {
        const cur = run[k]!;
        const blend = (cur as AnyRec).__blend as { effect: string; d: number };
        const O = Math.max(0, runDur - blend.d);
        filterParts.push(
          `[${vv}][${cur.v}]xfade=transition=${blend.effect}:duration=${f3(blend.d)}:offset=${f3(O)}[runv_${ri}_${k}]`,
        );
        filterParts.push(
          `[${aa}][${cur.a}]acrossfade=duration=${f3(blend.d)}[arun_${ri}_${k}]`,
        );
        vv = `runv_${ri}_${k}`;
        aa = `arun_${ri}_${k}`;
        runDur = runDur + cur.dur - blend.d;
      }
      runV.push(`[${vv}]`);
      runA.push(`[${aa}]`);
    });
    filterParts.push(`${runV.join('')}concat=n=${runV.length}:v=1:a=0[vcat]`);

    // Audio bed: narrative concat + timeline music/voiceover mixed (sunk in qaFast video-only mode).
    let audioOut = '[amain]';
    if (opts.qaFast) {
      filterParts.push(`${runA.join('')}concat=n=${runA.length}:v=0:a=1,anullsink`);
    } else {
      filterParts.push(`${runA.join('')}concat=n=${runA.length}:v=0:a=1[amain]`);
      const bedClips: AnyRec[] = [];
      for (const t of audioTracks) {
        if (t?.muted === true) continue;
        for (const c of t?.clips ?? []) {
          if (!c || c?.enabled === false || c?.muted === true || c?.kind !== 'audio') continue;
          bedClips.push(c);
        }
      }
      if (bedClips.length > 0) {
        const duckingTags: string[] = [];
        for (const c of bedClips) {
          const asset = assets?.[c?.assetId];
          const p = assetFilePath(opts.projectDir, '', asset);
          if (!p) continue;
          const { start, end } = clipSec(c);
          const srcIn = Math.max(0, num(c?.sourceInSec, 0));
          const dur = Math.max(0.2, end - start);
          const props: AnyRec = c?.properties ?? {};
          const db = typeof props?.volumeDb === 'number' ? props.volumeDb : num(c?.volumeDb, -8);
          const fadeIn = Math.max(0, num(props?.fadeInSec, 0));
          const fadeOut = Math.max(0, num(props?.fadeOutSec, 0));
          const inp = addInput(['-ss', String(srcIn), '-t', String(dur)], p);
          const delayMs = Math.round(start * 1000);
          let chain = `[${inp}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${f2(db)}dB,adelay=${delayMs}|${delayMs}`;
          if (fadeIn > 0) chain += `,afade=t=in:st=0:d=${f2(fadeIn)}`;
          if (fadeOut > 0 && dur > fadeOut) chain += `,afade=t=out:st=${f2(dur - fadeOut)}:d=${f2(fadeOut)}`;
          const tag = `bed_${bedLabels.length}`;
          chain += `[${tag}]`;
          filterParts.push(chain);
          bedLabels.push(`[${tag}]`);
          // Music beds duck under the voice; SFX stay untouched.
          if (props?.ducking === true) duckingTags.push(tag);
        }
        if (bedLabels.length > 0) {
          const ducked = new Set(duckingTags);
          let mixMain = '[amain]';
          let mixBeds = bedLabels;
          if (duckingTags.length > 0) {
            const scLabels = duckingTags.map((_, i) => `sc${i}`);
            filterParts.push(
              `[amain]asplit=${1 + scLabels.length}[amain_mix]${scLabels.map((l) => `[${l}]`).join('')}`,
            );
            mixMain = '[amain_mix]';
            duckingTags.forEach((tag, i) => {
              filterParts.push(
                `[${tag}][sc${i}]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=400:makeup=1[${tag}d]`,
              );
            });
            mixBeds = bedLabels.map((b) => {
              const bare = b.replace(/^\[|\]$/g, '');
              return ducked.has(bare) ? `[${bare}d]` : b;
            });
          }
          const total = mixBeds.length + 1;
          filterParts.push(`${mixMain}${mixBeds.join('')}amix=inputs=${total}:normalize=0:dropout_transition=0[aout]`);
          audioOut = '[aout]';
        }
      }
    }

    if (process.env.KORA_EXPORT_DUMP_GRAPH) {
      writeFileSync(
        `${opts.outputPath}.graph.txt`,
        args.join(' ').replace(/ -/g, '\n-') + '\n\n' + filterParts.join(';\n'),
      );
    }
    if (opts.qaFast) {
      args.push(
        '-filter_complex',
        filterParts.join(';'),
        '-map',
        '[vcat]',
        '-an',
        '-r',
        String(effectiveFps),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        crf,
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        opts.outputPath,
      );
    } else {
      args.push(
        '-filter_complex',
        filterParts.join(';'),
        '-map',
        '[vcat]',
        '-map',
        audioOut,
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
    }

    try {
      if (!opts.onProgress) {
        await execFileAsync(ffmpeg, args, { maxBuffer: 32 * 1024 * 1024 });
      } else {
        const duration = builtSegs.reduce((sum, segment) => sum + segment.dur, 0);
        await new Promise<void>((resolveRender, rejectRender) => {
          const child = execFile(ffmpeg, ['-progress', 'pipe:1', ...args], {
            maxBuffer: 32 * 1024 * 1024,
          }, (error) => error ? rejectRender(error) : resolveRender());
          let pending = '';
          child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
            const lines = (pending + chunk).split('\n');
            pending = lines.pop() ?? '';
            for (const line of lines) {
              if (!line.startsWith('out_time_us=') || duration <= 0) continue;
              const seconds = Number(line.slice('out_time_us='.length)) / 1_000_000;
              if (Number.isFinite(seconds)) opts.onProgress?.(Math.min(99, Math.floor(seconds / duration * 100)));
            }
          });
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Export render failed: ${message}${skipped.length > 0 ? ` (skipped: ${[...new Set(skipped)].join('; ')})` : ''}`);
    }
    const info = await stat(opts.outputPath);
    return { outputPath: opts.outputPath, sizeBytes: info.size };
  } finally {
    await rm(tmpTexts, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Helper to locate an exported MP4 safely inside a project's exports dir. */
export function resolveExportFilePath(exportsDir: string, exportId: string): string {
  const safeId = exportId.replace(/[^a-zA-Z0-9_-]/g, '');
  return join(exportsDir, `${safeId}.mp4`);
}
