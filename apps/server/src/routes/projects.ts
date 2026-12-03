import { serveFileResponse } from '../lib/serve-file';
import { stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import {
  AttachmentRoleSchema,
  ProjectBriefSchema,
  ProjectStatusSchema,
  SceneSchema,
  type AttachmentKind,
  type ProjectAttachment,
  type SceneTake,
} from '@kora/shared';
import type { DocumentService } from '../engine/document-service';
import type { AsrProvider } from '../providers/asr-groq';
import {
  extractAudioPeaks,
  extractPdfText,
  generateVideoThumbnail,
  normalizeRecordedMp4,
  probeMediaFile,
} from '../providers/media-probe';
import { LocalFsStore, buildProjectSummary } from '../storage/fs-store';
import type { ProjectWsHub } from '../ws/hub';

export interface ProjectRoutesDeps {
  store: LocalFsStore;
  asr: AsrProvider;
  ws: ProjectWsHub;
  docs?: DocumentService;
}

function inferAttachmentKind(filename: string, mimeType: string): AttachmentKind {
  const lower = filename.toLowerCase();
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/.test(lower)) return 'image';
  return 'video';
}

function safeExt(filename: string, fallback: string): string {
  const ext = extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '');
  return ext && ext.length <= 6 ? ext : fallback;
}

export function createProjectRoutes(deps: ProjectRoutesDeps): Hono {
  const { store, asr, ws, docs } = deps;
  const app = new Hono();

  // ---------- Projects CRUD ----------

  app.get('/api/projects', async (c) => {
    const statusParam = c.req.query('status');
    const q = c.req.query('q');
    const status = statusParam ? ProjectStatusSchema.parse(statusParam) : undefined;
    const projects = await store.listProjects({ status, q });
    return c.json({ projects });
  });

  app.post('/api/projects', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
      title: z.string().optional(),
      brandId: z.string().min(1).optional(),
      brand: z.string().optional(),
      brief: ProjectBriefSchema.partial().optional(),
    });
    const parsed = schema.parse(body);
    const meta = await store.createProject(parsed);
    return c.json({ project: meta, summary: buildProjectSummary(meta) }, 201);
  });

  app.get('/api/projects/:id', async (c) => {
    const id = c.req.param('id');
    const meta = await store.getProjectMeta(id);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const [document, undoStack, chat] = await Promise.all([
      store.getDocument(id),
      store.getUndoStack(id),
      store.getChatHistory(id),
    ]);
    return c.json({
      summary: buildProjectSummary(meta),
      brief: meta.brief,
      scenes: meta.scenes,
      canUndoScript: meta.scriptHistory.length > 0,
      document,
      canUndoDoc: undoStack.past.length > 0,
      canRedoDoc: undoStack.future.length > 0,
      chat,
    });
  });

  app.patch('/api/projects/:id', async (c) => {
    const id = c.req.param('id');
    const meta = await store.getProjectMeta(id);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const body = z
      .object({
        title: z.string().min(1).optional(),
        brandId: z.string().min(1).nullable().optional(),
        brand: z.string().optional(),
        status: ProjectStatusSchema.optional(),
      })
      .parse(await c.req.json());
    if (body.title !== undefined) meta.title = body.title;
    if (body.brandId !== undefined) {
      meta.brandId = body.brandId ?? undefined;
      if (body.brandId) {
        const brandRecord = await store.getBrand(body.brandId);
        if (brandRecord) meta.brand = brandRecord.name;
      }
    }
    if (body.brand !== undefined) meta.brand = body.brand;
    if (body.status !== undefined) meta.status = body.status;
    await store.saveProjectMeta(meta);
    return c.json({ summary: buildProjectSummary(meta) });
  });

  app.delete('/api/projects/:id', async (c) => {
    const ok = await store.deleteProject(c.req.param('id'));
    if (!ok) return c.json({ error: 'Project not found' }, 404);
    return c.json({ ok: true });
  });

  // ---------- Brief & Attachments ----------

  app.patch('/api/projects/:id/brief', async (c) => {
    const patch = ProjectBriefSchema.partial().parse(await c.req.json());
    const meta = await store.updateBrief(c.req.param('id'), patch);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    return c.json({ brief: meta.brief, summary: buildProjectSummary(meta) });
  });

  app.post('/api/projects/:id/attachments', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);

    const contentType = c.req.header('content-type') ?? '';

    if (contentType.includes('application/json')) {
      const body = z
        .object({
          kind: z.literal('link'),
          role: AttachmentRoleSchema.default('reference'),
          label: z.string().min(1),
          url: z.string().url(),
        })
        .parse(await c.req.json());

      const attachment: ProjectAttachment = {
        id: nanoid(8),
        kind: 'link',
        role: body.role,
        label: body.label,
        url: body.url,
      };
      await store.addAttachment(projectId, attachment);
      return c.json({ attachment }, 201);
    }

    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing file in multipart form-data' }, 400);
    }

    const attId = nanoid(8);
    const kind = inferAttachmentKind(file.name, file.type);
    const roleRaw = form.get('role');
    const defaultRole = kind === 'pdf' ? 'brand_guideline' : kind === 'image' ? 'reference' : 'delivered_clip';
    const role = AttachmentRoleSchema.parse(typeof roleRaw === 'string' && roleRaw ? roleRaw : defaultRole);
    const labelRaw = form.get('label');
    const label = typeof labelRaw === 'string' && labelRaw.trim() ? labelRaw.trim() : file.name;

    const ext = safeExt(file.name, kind === 'pdf' ? '.pdf' : kind === 'image' ? '.jpg' : '.mp4');
    const filename = `${attId}${ext}`;
    const absPath = join(store.projectMediaDir(projectId), filename);
    const bytes = new Uint8Array(await file.arrayBuffer());
    await writeFile(absPath, bytes);

    const attachment: ProjectAttachment = {
      id: attId,
      kind,
      role,
      label,
      filePath: `media/${filename}`,
    };

    if (kind === 'video') {
      const probe = await probeMediaFile(absPath);
      attachment.durationSec = probe.durationSec;
      attachment.width = probe.width;
      attachment.height = probe.height;
      const thumbName = `${attId}.thumb.jpg`;
      const ok = await generateVideoThumbnail(absPath, join(store.projectMediaDir(projectId), thumbName));
      if (ok) attachment.thumbnailPath = `media/${thumbName}`;
    } else if (kind === 'image') {
      attachment.thumbnailPath = `media/${filename}`;
    } else if (kind === 'pdf') {
      attachment.extractedText = await extractPdfText(absPath);
    }

    await store.addAttachment(projectId, attachment);
    return c.json({ attachment }, 201);
  });

  app.patch('/api/projects/:id/attachments/:attId', async (c) => {
    const patch = z
      .object({
        label: z.string().min(1).optional(),
        role: AttachmentRoleSchema.optional(),
      })
      .parse(await c.req.json());
    const updated = await store.updateAttachment(c.req.param('id'), c.req.param('attId'), patch);
    if (!updated) return c.json({ error: 'Attachment not found' }, 404);
    return c.json({ attachment: updated });
  });

  app.delete('/api/projects/:id/attachments/:attId', async (c) => {
    const ok = await store.deleteAttachment(c.req.param('id'), c.req.param('attId'));
    if (!ok) return c.json({ error: 'Attachment not found' }, 404);
    return c.json({ ok: true });
  });

  // ---------- Script & Scenes ----------

  app.post('/api/projects/:id/script/undo', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.undoScriptRevision(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    ws.emit(projectId, {
      event: 'script:updated',
      payload: { scenes: meta.scenes, canUndoScript: meta.scriptHistory.length > 0 },
    });
    return c.json({ scenes: meta.scenes, canUndoScript: meta.scriptHistory.length > 0 });
  });

  app.post('/api/projects/:id/scenes', async (c) => {
    const projectId = c.req.param('id');
    const body = SceneSchema.partial().parse(await c.req.json());
    const scene = await store.addScene(projectId, body);
    if (!scene) return c.json({ error: 'Project not found' }, 404);
    const meta = await store.getProjectMeta(projectId);
    if (meta) {
      ws.emit(projectId, {
        event: 'script:updated',
        payload: { scenes: meta.scenes, canUndoScript: meta.scriptHistory.length > 0 },
      });
    }
    return c.json({ scene }, 201);
  });

  app.patch('/api/projects/:id/scenes/reorder', async (c) => {
    const projectId = c.req.param('id');
    const { sceneIds } = z.object({ sceneIds: z.array(z.string().min(1)) }).parse(await c.req.json());
    const scenes = await store.reorderScenes(projectId, sceneIds);
    if (!scenes) return c.json({ error: 'Project not found' }, 404);
    const meta = await store.getProjectMeta(projectId);
    ws.emit(projectId, {
      event: 'script:updated',
      payload: { scenes, canUndoScript: (meta?.scriptHistory.length ?? 0) > 0 },
    });
    return c.json({ scenes });
  });

  app.patch('/api/projects/:id/scenes/:sceneId', async (c) => {
    const projectId = c.req.param('id');
    const sceneId = c.req.param('sceneId');
    const patch = SceneSchema.partial().parse(await c.req.json());
    const scene = await store.updateScene(projectId, sceneId, patch);
    if (!scene) return c.json({ error: 'Scene not found' }, 404);
    return c.json({ scene });
  });

  app.delete('/api/projects/:id/scenes/:sceneId', async (c) => {
    const ok = await store.deleteScene(c.req.param('id'), c.req.param('sceneId'));
    if (!ok) return c.json({ error: 'Scene not found' }, 404);
    return c.json({ ok: true });
  });

  // ---------- Scene Takes + Background ASR ----------

  app.post('/api/projects/:id/scenes/:sceneId/takes', async (c) => {
    const projectId = c.req.param('id');
    const sceneId = c.req.param('sceneId');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const scene = meta.scenes.find((s) => s.id === sceneId);
    if (!scene) return c.json({ error: 'Scene not found' }, 404);

    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing video file in multipart form-data' }, 400);
    }

    const takeId = nanoid(8);
    const assetId = `take_${takeId}`;
    const isAudioOnly =
      file.type.startsWith('audio/') ||
      /\.(m4a|mp3|wav|ogg|aac)$/i.test(file.name) ||
      (scene.voiceover === true && /\.webm$/i.test(file.name));
    const ext = safeExt(file.name, isAudioOnly ? '.m4a' : '.mov');
    const filename = `${assetId}${ext}`;
    const absPath = join(store.projectMediaDir(projectId), filename);
    await writeFile(absPath, new Uint8Array(await file.arrayBuffer()));
    if (!isAudioOnly) {
      await normalizeRecordedMp4(absPath);
    }

    const probe = await probeMediaFile(absPath);
    const thumbName = `${assetId}.thumb.jpg`;
    const thumbOk = isAudioOnly
      ? false
      : await generateVideoThumbnail(absPath, join(store.projectMediaDir(projectId), thumbName));

    const take: SceneTake = {
      id: takeId,
      assetId,
      filePath: `media/${filename}`,
      thumbnailPath: thumbOk ? `media/${thumbName}` : undefined,
      durationSec: probe.durationSec ?? 0,
      selected: true,
      transcriptStatus: 'processing',
    };

    await store.addTake(projectId, sceneId, take);

    // Sync newly recorded take into existing Editor timeline immediately
    if (docs) {
      const synced = await docs.syncSceneSelectedTake(projectId, sceneId);
      if (synced) {
        ws.emit(projectId, {
          event: 'document:updated',
          payload: { ...synced, source: 'manual' },
        });
      }
    }

    // Kick off ASR asynchronously and notify via WebSocket
    const jobId = `asr_${takeId}`;
    ws.emit(projectId, {
      event: 'job:progress',
      payload: { jobId, kind: 'asr', status: 'running', progressPct: 10 },
    });

    void (async () => {
      try {
        const result = await asr.transcribe(absPath);
        await store.updateTake(projectId, sceneId, takeId, {
          transcriptStatus: 'done',
          transcriptText: result.text,
          words: result.words,
        });
        if (docs) {
          const synced = await docs.syncSceneSelectedTake(projectId, sceneId);
          if (synced) {
            ws.emit(projectId, {
              event: 'document:updated',
              payload: { ...synced, source: 'manual' },
            });
          }
        }
        ws.emit(projectId, {
          event: 'job:progress',
          payload: {
            jobId,
            kind: 'asr',
            status: 'done',
            progressPct: 100,
            result: { takeId, sceneId, wordCount: result.words.length },
          },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'ASR failed';
        await store.updateTake(projectId, sceneId, takeId, { transcriptStatus: 'error' });
        ws.emit(projectId, {
          event: 'job:progress',
          payload: { jobId, kind: 'asr', status: 'error', progressPct: 0, error: message },
        });
      }
    })();

    return c.json({ take, jobId }, 201);
  });

  app.patch('/api/projects/:id/scenes/:sceneId/takes/:takeId', async (c) => {
    const projectId = c.req.param('id');
    const sceneId = c.req.param('sceneId');
    const body = z.object({ selected: z.literal(true) }).parse(await c.req.json());
    if (!body.selected) return c.json({ error: 'Invalid take update' }, 400);
    const scene = await store.selectTake(projectId, sceneId, c.req.param('takeId'));
    if (!scene) return c.json({ error: 'Take not found' }, 404);

    // Sync selected take into existing Editor timeline immediately
    if (docs) {
      const synced = await docs.syncSceneSelectedTake(projectId, sceneId);
      if (synced) {
        ws.emit(projectId, {
          event: 'document:updated',
          payload: { ...synced, source: 'manual' },
        });
      }
    }

    return c.json({ scene });
  });

  app.delete('/api/projects/:id/scenes/:sceneId/takes/:takeId', async (c) => {
    const ok = await store.deleteTake(
      c.req.param('id'),
      c.req.param('sceneId'),
      c.req.param('takeId'),
    );
    if (!ok) return c.json({ error: 'Take not found' }, 404);
    return c.json({ ok: true });
  });

  // ---------- Audio Peaks & Static Media Serving ----------

  app.get('/api/projects/:id/media/:filename/peaks', async (c) => {
    const projectId = c.req.param('id');
    const filename = c.req.param('filename');
    const mediaDir = store.projectMediaDir(projectId);
    const absPath = resolve(mediaDir, filename);
    if (!absPath.startsWith(mediaDir)) return c.json({ error: 'Invalid path' }, 400);
    try {
      await stat(absPath);
    } catch {
      return c.json({ error: 'Media not found' }, 404);
    }
    const peaks = await extractAudioPeaks(absPath);
    return c.json(peaks);
  });

  app.get('/api/projects/:id/media/:filename', async (c) => {
    const projectId = c.req.param('id');
    const filename = c.req.param('filename');
    const mediaDir = store.projectMediaDir(projectId);
    const absPath = resolve(mediaDir, filename);
    if (!absPath.startsWith(mediaDir)) return c.json({ error: 'Invalid path' }, 400);
    try {
      return await serveFileResponse(absPath, c.req.header('range'));
    } catch {
      return c.json({ error: 'Media not found' }, 404);
    }
  });

  return app;
}
