import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type KoraServerInstance } from '../app';
import type { AsrProvider } from '../providers/asr-groq';
import type { CutoutProvider } from '../providers/cutout-provider';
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
    expect(job.status).toBe('done');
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
