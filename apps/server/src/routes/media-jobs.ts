import { serveFileResponse } from '../lib/serve-file';
import { stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { ExportResolutionSchema, type ExportJob } from '@kora/shared';
import type { DocumentService } from '../engine/document-service';
import type { CutoutService } from '../providers/cutout-provider';
import { denoiseMediaAudio } from '../providers/denoise-provider';
import { renderDocumentToMp4, resolveExportFilePath } from '../providers/export-ffmpeg';
import type { LocalFsStore } from '../storage/fs-store';
import type { ProjectWsHub } from '../ws/hub';

export interface MediaJobsRoutesDeps {
  store: LocalFsStore;
  docs: DocumentService;
  cutout: CutoutService;
  ws: ProjectWsHub;
}

export function createMediaJobsRoutes(deps: MediaJobsRoutesDeps): Hono {
  const { store, docs, cutout, ws } = deps;
  const app = new Hono();
  const exportJobs = new Map<string, ExportJob>();

  async function resolveProjectAssetFile(
    projectId: string,
    input: { assetId?: string; clipId?: string },
  ): Promise<{ assetId: string; absPath: string } | null> {
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return null;

    let resolvedAssetId = input.assetId;
    const doc = await docs.ensureDocument(projectId);

    if (!resolvedAssetId && input.clipId) {
      for (const track of doc.timeline.tracks) {
        const clip = track.clips.find((cl) => cl.id === input.clipId);
        if (clip && (clip.kind === 'narrative' || clip.kind === 'media' || clip.kind === 'audio')) {
          resolvedAssetId = clip.assetId;
          break;
        }
      }
    }
    if (!resolvedAssetId) return null;

    let relPath: string | undefined;
    const att = meta.brief.attachments.find((a) => a.id === resolvedAssetId);
    if (att?.filePath) relPath = att.filePath;

    if (!relPath) {
      for (const s of meta.scenes) {
        const take = s.takes.find(
          (t) => t.assetId === resolvedAssetId || `take_${t.id}` === resolvedAssetId,
        );
        if (take) {
          relPath = take.filePath;
          break;
        }
      }
    }

    if (!relPath) {
      const docAsset = doc.assets[resolvedAssetId];
      const loc = docAsset?.locator as unknown as Record<string, unknown> | undefined;
      if (typeof loc?.localPath === 'string') {
        relPath = loc.localPath;
      } else if (typeof loc?.path === 'string') {
        relPath = loc.path;
      }
    }

    if (!relPath) return null;
    return {
      assetId: resolvedAssetId,
      absPath: resolve(store.projectDir(projectId), relPath),
    };
  }

  // ---------- Video Cutout (Apple Vision / RVM / serverless GPU with local mattes/ cache) ----------

  app.post('/api/projects/:id/cutout', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);

    const body = z
      .object({
        assetId: z.string().min(1).optional(),
        clipId: z.string().min(1).optional(),
      })
      .refine((v) => Boolean(v.assetId || v.clipId), 'assetId or clipId is required')
      .parse(await c.req.json());

    const resolved = await resolveProjectAssetFile(projectId, body);
    if (!resolved) return c.json({ error: 'Asset not found in project' }, 404);

    const { assetId, absPath: absInput } = resolved;
    const jobId = `cutout_${nanoid(8)}`;
    ws.emit(projectId, {
      event: 'job:progress',
      payload: { jobId, kind: 'cutout', status: 'running', progressPct: 15 },
    });

    try {
      const result = await cutout.getOrCreateMatte(
        store.projectMattesDir(projectId),
        assetId,
        absInput,
      );
      const matteFilename = basename(result.mattePath);
      const matteUrl = `/api/projects/${encodeURIComponent(projectId)}/mattes/${encodeURIComponent(matteFilename)}`;

      await docs.commitMutation(projectId, 'attach_asset_matte', 'manual', (doc) => {
        const asset = doc.assets[assetId] as unknown as Record<string, unknown> | undefined;
        if (asset) {
          asset.matteUrl = matteUrl;
        }
      });

      ws.emit(projectId, {
        event: 'job:progress',
        payload: {
          jobId,
          kind: 'cutout',
          status: 'done',
          progressPct: 100,
          result: { assetId, matteUrl, cached: result.cached, provider: result.provider },
        },
      });
      return c.json({ jobId, matteUrl, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Cutout failed';
      ws.emit(projectId, {
        event: 'job:progress',
        payload: { jobId, kind: 'cutout', status: 'error', progressPct: 0, error: message },
      });
      return c.json({ error: message, jobId }, 500);
    }
  });

  app.get('/api/projects/:id/mattes/:filename', async (c) => {
    const projectId = c.req.param('id');
    const filename = basename(c.req.param('filename'));
    const filePath = join(store.projectMattesDir(projectId), filename);
    const contentType = filename.endsWith('.webm') ? 'video/webm' : 'video/mp4';
    try {
      return await serveFileResponse(filePath, c.req.header('range'), contentType);
    } catch {
      return c.json({ error: 'Matte file not found' }, 404);
    }
  });

  // ---------- Audio Denoise (🎙️✨ track button) ----------

  app.post('/api/projects/:id/audio/denoise', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);

    const body = z
      .object({
        assetId: z.string().min(1).optional(),
        clipId: z.string().min(1).optional(),
      })
      .refine((v) => Boolean(v.assetId || v.clipId), 'assetId or clipId is required')
      .parse(await c.req.json());

    const resolved = await resolveProjectAssetFile(projectId, body);
    if (!resolved) return c.json({ error: 'Asset not found in project' }, 404);

    const { assetId, absPath: absInput } = resolved;
    const ext = extname(absInput) || '.mp4';
    const outName = `${basename(absInput, ext)}.denoised${ext}`;
    const absOutput = join(store.projectMediaDir(projectId), outName);
    const jobId = `denoise_${nanoid(8)}`;

    ws.emit(projectId, {
      event: 'job:progress',
      payload: { jobId, kind: 'denoise', status: 'running', progressPct: 20 },
    });

    try {
      await denoiseMediaAudio(absInput, absOutput);
      ws.emit(projectId, {
        event: 'job:progress',
        payload: {
          jobId,
          kind: 'denoise',
          status: 'done',
          progressPct: 100,
          result: { assetId, outputFile: `media/${outName}` },
        },
      });
      return c.json({ jobId, outputFile: `media/${outName}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Denoise failed';
      ws.emit(projectId, {
        event: 'job:progress',
        payload: { jobId, kind: 'denoise', status: 'error', progressPct: 0, error: message },
      });
      return c.json({ error: message, jobId }, 500);
    }
  });

  // ---------- MP4 Export (1080p / 2K / 4K) ----------

  app.get('/api/projects/:id/exports', (c) => {
    const projectId = c.req.param('id');
    const jobs = [...exportJobs.values()].filter((j) => j.projectId === projectId);
    return c.json({ exports: jobs });
  });

  app.post('/api/projects/:id/export', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        resolution: ExportResolutionSchema.default('1080p'),
        fps: z.union([z.literal(30), z.literal(60)]).default(60),
      })
      .parse(body);

    // Un solo export a la vez: dos ffmpeg en paralelo matan una Vivobook.
    const busy = [...exportJobs.values()].some((j) => j.status === 'rendering');
    if (busy) return c.json({ error: 'Ya hay un export en curso, espera a que termine' }, 409);

    const doc = await docs.ensureDocument(projectId);
    const exportId = `exp_${nanoid(8)}`;
    const outputPath = resolveExportFilePath(store.projectExportsDir(projectId), exportId);
    const job: ExportJob = {
      id: exportId,
      projectId,
      resolution: parsed.resolution,
      fps: parsed.fps,
      format: 'mp4',
      status: 'rendering',
      progressPct: 0,
    };
    exportJobs.set(exportId, job);

    ws.emit(projectId, {
      event: 'job:progress',
      payload: { jobId: exportId, kind: 'export', status: 'running', progressPct: 0 },
    });

    try {
      const rendered = await renderDocumentToMp4({
        projectDir: store.projectDir(projectId),
        document: doc,
        resolution: parsed.resolution,
        fps: parsed.fps,
        outputPath,
        onProgress(progressPct) {
          if (progressPct <= job.progressPct) return;
          job.progressPct = progressPct;
          ws.emit(projectId, {
            event: 'job:progress',
            payload: { jobId: exportId, kind: 'export', status: 'running', progressPct },
          });
        },
      });
      job.status = 'done';
      job.progressPct = 100;
      job.outputPath = `exports/${exportId}.mp4`;
      const currentMeta = await store.getProjectMeta(projectId);
      if (currentMeta) {
        currentMeta.status = 'exported';
        await store.saveProjectMeta(currentMeta);
      }

      ws.emit(projectId, {
        event: 'job:progress',
        payload: {
          jobId: exportId,
          kind: 'export',
          status: 'done',
          progressPct: 100,
          result: { exportId, sizeBytes: rendered.sizeBytes },
        },
      });
      return c.json({ job, sizeBytes: rendered.sizeBytes }, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Export failed';
      job.status = 'error';
      job.error = message;
      ws.emit(projectId, {
        event: 'job:progress',
        payload: { jobId: exportId, kind: 'export', status: 'error', progressPct: 0, error: message },
      });
      return c.json({ error: message, job }, 500);
    }
  });

  app.get('/api/projects/:id/exports/:exportId', async (c) => {
    const projectId = c.req.param('id');
    const exportId = c.req.param('exportId');
    const filePath = resolveExportFilePath(store.projectExportsDir(projectId), exportId);
    try {
      const res = await serveFileResponse(filePath, c.req.header('range'), 'video/mp4');
      res.headers.set('Content-Disposition', `attachment; filename="${exportId}.mp4"`);
      return res;
    } catch {
      return c.json({ error: 'Export file not found' }, 404);
    }
  });

  return app;
}
