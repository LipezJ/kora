import { createReadStream } from 'node:fs';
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

  // ---------- Video Cutout (RVM / serverless GPU with local mattes/ cache) ----------

  app.post('/api/projects/:id/cutout', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);

    const { assetId } = z.object({ assetId: z.string().min(1) }).parse(await c.req.json());

    // Locate asset file from brief attachments or scene takes
    const att = meta.brief.attachments.find((a) => a.id === assetId);
    let relPath = att?.filePath;
    if (!relPath) {
      for (const s of meta.scenes) {
        const take = s.takes.find((t) => t.assetId === assetId);
        if (take) {
          relPath = take.filePath;
          break;
        }
      }
    }
    if (!relPath) return c.json({ error: 'Asset not found in project' }, 404);

    const absInput = resolve(store.projectDir(projectId), relPath);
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
      ws.emit(projectId, {
        event: 'job:progress',
        payload: {
          jobId,
          kind: 'cutout',
          status: 'done',
          progressPct: 100,
          result: { assetId, cached: result.cached, provider: result.provider },
        },
      });
      return c.json({ jobId, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Cutout failed';
      ws.emit(projectId, {
        event: 'job:progress',
        payload: { jobId, kind: 'cutout', status: 'error', progressPct: 0, error: message },
      });
      return c.json({ error: message, jobId }, 500);
    }
  });

  // ---------- Audio Denoise (🎙️✨ track button) ----------

  app.post('/api/projects/:id/audio/denoise', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);

    const { assetId } = z.object({ assetId: z.string().min(1) }).parse(await c.req.json());
    let relPath: string | undefined;
    for (const s of meta.scenes) {
      const take = s.takes.find((t) => t.assetId === assetId);
      if (take) {
        relPath = take.filePath;
        break;
      }
    }
    if (!relPath) {
      relPath = meta.brief.attachments.find((a) => a.id === assetId)?.filePath;
    }
    if (!relPath) return c.json({ error: 'Asset not found' }, 404);

    const absInput = resolve(store.projectDir(projectId), relPath);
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
        fps: z.union([z.literal(30), z.literal(60)]).default(30),
      })
      .parse(body);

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
      progressPct: 10,
    };
    exportJobs.set(exportId, job);

    ws.emit(projectId, {
      event: 'job:progress',
      payload: { jobId: exportId, kind: 'export', status: 'running', progressPct: 10 },
    });

    try {
      const rendered = await renderDocumentToMp4({
        projectDir: store.projectDir(projectId),
        document: doc,
        resolution: parsed.resolution,
        fps: parsed.fps,
        outputPath,
      });
      job.status = 'done';
      job.progressPct = 100;
      job.outputPath = `exports/${exportId}.mp4`;
      meta.status = 'exported';
      await store.saveProjectMeta(meta);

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
      const info = await stat(filePath);
      const stream = createReadStream(filePath);
      return new Response(stream as unknown as ReadableStream, {
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Length': String(info.size),
          'Content-Disposition': `attachment; filename="${exportId}.mp4"`,
        },
      });
    } catch {
      return c.json({ error: 'Export file not found' }, 404);
    }
  });

  return app;
}
