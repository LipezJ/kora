import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type KoraServerInstance } from '../app';
import type { AsrProvider } from '../providers/asr-groq';
import type { CutoutProvider } from '../providers/cutout-provider';
import { extractNativeFrameGrid, inspectMotionEvidence } from '../providers/hyperframes-engine';
import { renderDocumentToMp4 } from '../providers/export-ffmpeg';
import { resolveFfmpegBin } from '../providers/ffmpeg-bin';

const execFileAsync = promisify(execFile);

/**
 * Generates a real 2-second 9:16 H.264 + AAC MP4 fixture on the fly using ffmpeg-static
 * (avoids committing binary video fixtures to git while testing real FFmpeg pipelines).
 */
async function createSyntheticMp4Fixture(
  outputPath: string,
  durationSec = 2,
): Promise<Uint8Array<ArrayBuffer>> {
  const ffmpeg = resolveFfmpegBin();
  await execFileAsync(ffmpeg, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=360x640:rate=30:duration=${durationSec}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:sample_rate=48000:duration=${durationSec}`,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    outputPath,
  ]);
  return Uint8Array.from(await readFile(outputPath));
}

const mockAsr: AsrProvider = {
  async transcribe() {
    return {
      text: 'Prueba real de video',
      words: [
        { word: 'Prueba', startSec: 0.1, endSec: 0.4 },
        { word: 'real', startSec: 0.45, endSec: 0.8 },
        { word: 'de', startSec: 0.85, endSec: 1.0 },
        { word: 'video', startSec: 1.05, endSec: 1.5 },
      ],
    };
  },
};

describe('Paso 4: Real FFmpeg E2E (thumbnail, peaks, denoise, cutout cache, MP4 export)', () => {
  let tmpDir: string;
  let fixtureDir: string;
  let instance: KoraServerInstance;
  let cutoutCalls = 0;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'kora-media-e2e-'));
    fixtureDir = await mkdtemp(join(tmpdir(), 'kora-fixtures-'));
    cutoutCalls = 0;

    const mockCutout: CutoutProvider = {
      name: 'mock-rvm',
      async generateMatte(_in, outPath) {
        cutoutCalls += 1;
        await writeFile(outPath, new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02])); // WebM EBML header
      },
    };

    instance = await createApp({
      dataDir: tmpDir,
      asr: mockAsr,
      cutoutProvider: mockCutout,
    });
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
    await rm(fixtureDir, { recursive: true, force: true });
  });

  it('extracts consecutive frame indices with decoded timestamps near the end', async () => {
    const fixture = join(fixtureDir, 'native-frames.mp4');
    await createSyntheticMp4Fixture(fixture, 1);
    const grid = await extractNativeFrameGrid(fixture, 27, 6);
    try {
      expect(grid.frameIndices).toEqual([27, 28, 29]);
      expect(grid.count).toBe(3);
      expect(grid.frameTimestampsSec[0]).toBeCloseTo(27 / 30, 5);
      expect(grid.frameTimestampsSec[2]).toBeCloseTo(29 / 30, 5);
      expect((await readFile(grid.gridPath)).byteLength).toBeGreaterThan(0);
    } finally {
      await rm(grid.tmpDir, { recursive: true, force: true });
    }
  });

  it.skipIf(spawnSync('python3', ['-c', 'import cv2, numpy']).status !== 0)(
    'keeps the next frame out of a motion window that ends immediately before it',
    async () => {
      const videoPath = join(fixtureDir, 'motion-window.mp4');
      await createSyntheticMp4Fixture(videoPath, 1);
      const { report } = await inspectMotionEvidence({
        videoPath, startSec: 0, endSec: 0.399, regions: { action: '0,0,360,640' },
      });
      const track = (report.regions as { action: { samples: Array<{ time: number }> } }).action;
      expect(track.samples.length).toBeGreaterThan(8);
      expect(track.samples.at(-1)?.time).toBeCloseTo(11 / 30, 5);
    },
  );

  it.skipIf(spawnSync('python3', ['-c', 'import cv2, numpy']).status !== 0)(
    'marks two small coherent translations alongside a larger one in exact full-frame pairs',
    async () => {
      const videoPath = join(fixtureDir, 'pair-motion.avi');
      await execFileAsync('python3', ['-c', `
import cv2, numpy as np, sys
rng = np.random.default_rng(8)
patch = rng.integers(15, 240, (100, 96), dtype=np.uint8)
writer = cv2.VideoWriter(sys.argv[1], cv2.VideoWriter_fourcc(*'MJPG'), 24, (720, 1280))
assert writer.isOpened()
for frame_idx in range(3):
    frame = np.full((1280, 720), 35, np.uint8)
    for x, speed in [(95, .8), (245, 1.5), (395, 0), (545, 18)]:
        shifted = cv2.warpAffine(patch, np.float32([[1, 0, speed * frame_idx], [0, 1, 0]]),
                                 (136, 100), borderValue=35)
        frame[600:700, x:x+136] = shifted
    writer.write(cv2.cvtColor(frame, cv2.COLOR_GRAY2BGR))
writer.release()
`, videoPath]);
      const { report, image } = await inspectMotionEvidence({
        videoPath, startSec: 0, endSec: 1, regions: {}, framePairs: [[0, 1], [0, 2], [1, 2]],
      });
      const grid = report.pairGrid as {
        width: number; height: number;
        pairs: Array<{
          fromFrame: number; toFrame: number;
          regions: Array<{ center: [number, number]; vector: [number, number] }>;
        }>;
      };
      expect([grid.width, grid.height]).toEqual([720, 1280]);
      expect(grid.pairs.map(({ fromFrame, toFrame }) => [fromFrame, toFrame])).toEqual([[0, 1], [0, 2], [1, 2]]);
      const measure = (index: number, min: number, max: number) =>
        grid.pairs[index]!.regions.find(({ center }) => center[0] >= min && center[0] <= max)?.vector[0];
      expect(measure(0, 95, 205)).toBeCloseTo(.8, 0);
      expect(measure(1, 95, 205)).toBeCloseTo(1.6, 0);
      expect(measure(0, 245, 355)).toBeCloseTo(1.5, 0);
      expect(measure(0, 545, 675)).toBeCloseTo(18, 0);
      expect(measure(1, 395, 505)).toBeUndefined();
      expect(image?.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    },
  );

  it('starts a delayed overlay from its first frame in the native QA render', async () => {
    const project = await instance.store.createProject({ title: 'Delayed overlay' });
    await instance.store.addScene(project.id, { title: 'Base', targetDurationSec: 2 });
    await instance.docs.assembleDraftFromScenes(project.id);
    const fileName = 'red-then-blue.mp4';
    const ffmpeg = resolveFfmpegBin();
    await execFileAsync(ffmpeg, [
      '-y', '-f', 'lavfi', '-i', 'color=red:s=180x320:r=60:d=1',
      '-vf', "drawbox=color=blue:t=fill:enable='gte(t,0.4)'",
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      join(instance.store.projectMediaDir(project.id), fileName),
    ]);
    await instance.docs.commitMutation(project.id, 'Register fixture', 'manual', (doc) => {
      doc.assets.delayed = {
        id: 'delayed', kind: 'video',
        locator: { remoteUrl: `/api/projects/${project.id}/media/${fileName}` },
        metadata: { durationSec: 1, width: 180, height: 320 },
      };
    });
    const placement = await instance.mcpExecutor.execute('place_or_update_overlay', {
      assetId: 'delayed', startSec: 1, durationSec: 1, x: 0, y: 0, w: 1, h: 1, borderRadius: 0,
    }, { projectId: project.id });
    expect(placement.ok).toBe(true);
    const outputPath = join(fixtureDir, 'delayed-overlay.mp4');
    await renderDocumentToMp4({
      projectDir: instance.store.projectDir(project.id), document: await instance.docs.ensureDocument(project.id),
      outputPath, resolution: '1080p', fps: 60, qaFast: true, qaNativeFrames: true,
    });
    const { stdout } = await execFileAsync(ffmpeg, [
      '-v', 'error', '-ss', '1.1', '-i', outputPath, '-frames:v', '1',
      '-vf', 'scale=2:2', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
    ], { encoding: 'buffer' });
    expect(stdout[0]).toBeGreaterThan(200);
    expect(stdout[2]).toBeLessThan(30);
  });

  it('runs real video fixture through upload -> thumbnail -> peaks -> denoise -> cutout cache -> MP4 export', async () => {
    const mp4Bytes = await createSyntheticMp4Fixture(join(fixtureDir, 'sample.mp4'), 2);
    expect(mp4Bytes.byteLength).toBeGreaterThan(2000);

    // 1. Create project + scene
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'E2E Real Video' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };

    const sceneRes = await instance.app.request(`/api/projects/${project.id}/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Hook Real',
        targetDurationSec: 2,
        requiresRecording: true,
        layout: 'text_behind',
        cutoutEnabled: true,
      }),
    });
    const { scene } = (await sceneRes.json()) as { scene: { id: string } };

    // 2. Upload real MP4 take (triggers real ffmpeg thumbnail generation + mock ASR)
    const takeForm = new FormData();
    takeForm.append('file', new File([mp4Bytes], 'real_take.mp4', { type: 'video/mp4' }));
    const takeRes = await instance.app.request(`/api/projects/${project.id}/scenes/${scene.id}/takes`, {
      method: 'POST',
      body: takeForm,
    });
    expect(takeRes.status).toBe(201);
    const { take } = (await takeRes.json()) as {
      take: { assetId: string; filePath: string; thumbnailPath?: string };
    };
    expect(take.thumbnailPath).toMatch(/^media\/take_.*\.thumb\.jpg$/);

    // 3. Extract real audio waveform peaks via FFmpeg
    const filename = take.filePath.replace(/^media\//, '');
    const peaksRes = await instance.app.request(`/api/projects/${project.id}/media/${filename}/peaks`);
    expect(peaksRes.status).toBe(200);
    const { peaks } = (await peaksRes.json()) as { peaks: number[] };
    expect(peaks).toHaveLength(80);
    expect(Math.max(...peaks)).toBeGreaterThan(0.1);

    // 4. Real FFmpeg voice denoise
    const denoiseRes = await instance.app.request(`/api/projects/${project.id}/audio/denoise`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetId: take.assetId }),
    });
    expect(denoiseRes.status).toBe(200);
    const { outputFile } = (await denoiseRes.json()) as { outputFile: string };
    expect(outputFile).toContain('.denoised.mp4');

    // 5. Cutout + cache verification on 2nd call
    const c1 = await instance.app.request(`/api/projects/${project.id}/cutout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetId: take.assetId }),
    });
    expect(c1.status).toBe(200);
    expect(((await c1.json()) as { cached: boolean }).cached).toBe(false);
    expect(cutoutCalls).toBe(1);

    const c2 = await instance.app.request(`/api/projects/${project.id}/cutout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetId: take.assetId }),
    });
    expect(c2.status).toBe(200);
    expect(((await c2.json()) as { cached: boolean }).cached).toBe(true);
    expect(cutoutCalls).toBe(1);

    // 5b. Voice-over + graphic-card scenes share the same export render.
    const delForm = new FormData();
    delForm.append('file', new File([mp4Bytes], 'demo.mp4', { type: 'video/mp4' }));
    delForm.append('role', 'delivered_clip');
    const delRes = await instance.app.request(`/api/projects/${project.id}/attachments`, {
      method: 'POST',
      body: delForm,
    });
    expect(delRes.status).toBe(201);
    const { attachment: demoAtt } = (await delRes.json()) as { attachment: { id: string } };

    const voSceneRes = await instance.app.request(`/api/projects/${project.id}/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'VO demo',
        targetDurationSec: 2,
        requiresRecording: true,
        voiceover: true,
        deliveredClipIds: [demoAtt.id],
      }),
    });
    expect(voSceneRes.status).toBe(201);
    const { scene: voScene } = (await voSceneRes.json()) as { scene: { id: string } };
    const voTakeForm = new FormData();
    voTakeForm.append('file', new File([mp4Bytes], 'voice.mp4', { type: 'video/mp4' }));
    const voTakeRes = await instance.app.request(
      `/api/projects/${project.id}/scenes/${voScene.id}/takes`,
      { method: 'POST', body: voTakeForm },
    );
    expect(voTakeRes.status).toBe(201);

    const cardSceneRes = await instance.app.request(`/api/projects/${project.id}/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Tarjeta',
        targetDurationSec: 2,
        requiresRecording: false,
        graphicCard: true,
        spokenText: 'Mira esto',
        hook: { text: 'MIRA', layer: 'front', styleId: 'bold' },
      }),
    });
    expect(cardSceneRes.status).toBe(201);

    // 6. Assemble draft & run REAL FFmpeg MP4 Export (1080p)
    const draftRes = await instance.app.request(`/api/projects/${project.id}/draft/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ removeSilences: false }),
    });
    expect(draftRes.status).toBe(200);

    // Hormozi captions ride the same render (yellow outline caps, no box).
    const capRes = await instance.app.request(`/api/projects/${project.id}/document/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'set_caption_style', styleId: 'hormozi' }),
    });
    expect(capRes.status).toBe(200);

    const exportProgress: number[] = [];
    const unsubscribe = instance.ws.subscribe(project.id, (event) => {
      if (event.event === 'job:progress' && event.payload.kind === 'export') {
        exportProgress.push(event.payload.progressPct);
      }
    });
    const exportRes = await instance.app.request(`/api/projects/${project.id}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolution: '1080p', fps: 30 }),
    });
    expect(exportRes.status).toBe(201);
    const { job, sizeBytes } = (await exportRes.json()) as {
      job: { id: string; status: string };
      sizeBytes: number;
    };
    unsubscribe();
    expect(job.status).toBe('done');
    expect(exportProgress[0]).toBe(0);
    expect(exportProgress.some((value) => value > 0 && value < 100)).toBe(true);
    expect(exportProgress.at(-1)).toBe(100);
    expect(sizeBytes).toBeGreaterThan(5000);

    // 7. Download exported MP4 and verify valid ISO BMFF / MP4 `ftyp` signature
    const dlRes = await instance.app.request(`/api/projects/${project.id}/exports/${job.id}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-type')).toBe('video/mp4');
    const exportedBytes = new Uint8Array(await dlRes.arrayBuffer());
    const ftyp = String.fromCharCode(...exportedBytes.slice(4, 8));
    expect(ftyp).toBe('ftyp');
  }, 30000);
});
