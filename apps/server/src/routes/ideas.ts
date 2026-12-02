import { createReadStream } from 'node:fs';
import { copyFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import {
  ConvertIdeaToProjectInputSchema,
  CreateIdeaInputSchema,
  IdeaKindSchema,
  UpdateIdeaInputSchema,
  type AttachmentKind,
  type Idea,
  type ProjectAttachment,
  type Scene,
} from '@kora/shared';
import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import {
  extractPdfText,
  generateVideoThumbnail,
  probeMediaFile,
} from '../providers/media-probe';
import type { LocalFsStore } from '../storage/fs-store';
import type { ProjectWsHub } from '../ws/hub';

function inferAssetKind(filename: string, mime: string): AttachmentKind {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || filename.toLowerCase().endsWith('.pdf')) return 'pdf';
  const ext = extname(filename).toLowerCase();
  if (['.mp4', '.mov', '.webm', '.m4v', '.mkv'].includes(ext)) return 'video';
  if (['.png', '.jpg', '.jpeg', '.webp', '.heic', '.svg'].includes(ext)) return 'image';
  return 'pdf';
}

function safeExt(filename: string, fallback: string): string {
  const ext = extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '');
  return ext || fallback;
}

async function copyReferenceIntoProject(
  store: LocalFsStore,
  projectId: string,
  idea: Idea,
): Promise<ProjectAttachment> {
  if (idea.url && !idea.filePath) {
    return {
      id: `att_${nanoid(8)}`,
      kind: 'link',
      role: 'reference',
      label: idea.title,
      url: idea.url,
      extractedText: idea.notes || undefined,
    };
  }

  if (idea.filePath) {
    const srcFilename = basename(idea.filePath);
    const srcAbs = resolve(store.ideasAssetsDir, srcFilename);
    const dstFilename = `ref_${nanoid(8)}${safeExt(srcFilename, '.bin')}`;
    const dstAbs = join(store.projectMediaDir(projectId), dstFilename);
    await copyFile(srcAbs, dstAbs);

    let thumbnailPath: string | undefined;
    if (idea.thumbnailPath) {
      const thumbName = basename(idea.thumbnailPath);
      const srcThumb = resolve(store.ideasAssetsDir, thumbName);
      const dstThumbName = `thumb_${nanoid(8)}.jpg`;
      await copyFile(srcThumb, join(store.projectMediaDir(projectId), dstThumbName)).catch(
        () => undefined,
      );
      thumbnailPath = `media/${dstThumbName}`;
    }

    const kind = inferAssetKind(srcFilename, idea.mimeType ?? '');
    return {
      id: `att_${nanoid(8)}`,
      kind,
      role: kind === 'pdf' ? 'brand_guideline' : 'reference',
      label: idea.title,
      filePath: `media/${dstFilename}`,
      thumbnailPath: thumbnailPath ?? (kind === 'image' ? `media/${dstFilename}` : undefined),
      extractedText: idea.extractedText ?? (idea.notes || undefined),
    };
  }

  return {
    id: `att_${nanoid(8)}`,
    kind: 'link',
    role: 'reference',
    label: idea.title,
    url: idea.url ?? '',
    extractedText: idea.notes || undefined,
  };
}

function buildScenesFromIdea(idea: Idea): Scene[] {
  return idea.scenes.map((draft, idx) => ({
    id: `scene_${nanoid(6)}`,
    order: idx,
    title: draft.title,
    spokenText: draft.spokenText,
    recordingHint: draft.recordingHint,
    targetDurationSec: draft.targetDurationSec,
    requiresRecording: draft.requiresRecording,
    layout: 'fullscreen',
    cutoutEnabled: false,
    captionsEnabled: true,
    deliveredClipIds: [],
    takes: [],
  }));
}

export function createIdeaRoutes(deps: { store: LocalFsStore; ws: ProjectWsHub }): Hono {
  const { store, ws } = deps;
  const app = new Hono();

  app.get('/api/ideas', async (c) => {
    const rawKind = c.req.query('kind');
    const kind = rawKind ? IdeaKindSchema.parse(rawKind) : undefined;
    const brandId = c.req.query('brandId') || undefined;
    const q = c.req.query('q') || undefined;
    const ideas = await store.listIdeas({ kind, brandId, q });
    return c.json({ ideas });
  });

  app.post('/api/ideas', async (c) => {
    const body = CreateIdeaInputSchema.parse(await c.req.json());
    const idea = await store.createIdea(body);
    return c.json({ idea }, 201);
  });

  app.post('/api/ideas/upload', async (c) => {
    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing file' }, 400);
    }

    const title = String(form.get('title') ?? '').trim() || file.name;
    const brandId = String(form.get('brandId') ?? '').trim() || undefined;
    const notes = String(form.get('notes') ?? '').trim();

    const kind = inferAssetKind(file.name, file.type);
    const filename = `idea_${nanoid(8)}${safeExt(file.name, kind === 'pdf' ? '.pdf' : '.bin')}`;
    const absPath = join(store.ideasAssetsDir, filename);
    const buffer = Buffer.from(await file.arrayBuffer());
    await writeFile(absPath, buffer);

    let extractedText: string | undefined;
    let thumbnailPath: string | undefined;

    if (kind === 'pdf') {
      extractedText = await extractPdfText(absPath);
    } else if (kind === 'video') {
      await probeMediaFile(absPath);
      const thumbFilename = `thumb_${nanoid(8)}.jpg`;
      const thumbOk = await generateVideoThumbnail(
        absPath,
        join(store.ideasAssetsDir, thumbFilename),
      );
      if (thumbOk) thumbnailPath = `ideas/assets/${thumbFilename}`;
    } else if (kind === 'image') {
      thumbnailPath = `ideas/assets/${filename}`;
    }

    const idea = await store.createIdea({
      kind: 'reference',
      title,
      brandId,
      notes,
      filePath: `ideas/assets/${filename}`,
      thumbnailPath,
      mimeType: file.type || undefined,
      extractedText,
    });
    return c.json({ idea }, 201);
  });

  app.get('/api/ideas/assets/:filename', async (c) => {
    const filename = c.req.param('filename');
    if (filename.includes('..') || filename.includes('/')) {
      return c.json({ error: 'Invalid filename' }, 400);
    }
    const abs = resolve(store.ideasAssetsDir, filename);
    try {
      const st = await stat(abs);
      const ext = extname(filename).toLowerCase();
      const mime =
        ext === '.mp4' || ext === '.m4v'
          ? 'video/mp4'
          : ext === '.mov'
            ? 'video/quicktime'
            : ext === '.webm'
              ? 'video/webm'
              : ext === '.png'
                ? 'image/png'
                : ext === '.jpg' || ext === '.jpeg'
                  ? 'image/jpeg'
                  : ext === '.webp'
                    ? 'image/webp'
                    : ext === '.pdf'
                      ? 'application/pdf'
                      : 'application/octet-stream';

      const stream = createReadStream(abs);
      return new Response(stream as unknown as ReadableStream, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(st.size),
          'Cache-Control': 'public, max-age=3600',
        },
      });
    } catch {
      return c.json({ error: 'Asset not found' }, 404);
    }
  });

  app.get('/api/ideas/:id', async (c) => {
    const idea = await store.getIdea(c.req.param('id'));
    if (!idea) return c.json({ error: 'Idea not found' }, 404);
    return c.json({ idea });
  });

  app.patch('/api/ideas/:id', async (c) => {
    const body = UpdateIdeaInputSchema.parse(await c.req.json());
    const idea = await store.updateIdea(c.req.param('id'), body);
    if (!idea) return c.json({ error: 'Idea not found' }, 404);
    return c.json({ idea });
  });

  app.delete('/api/ideas/:id', async (c) => {
    const deleted = await store.deleteIdea(c.req.param('id'));
    if (!deleted) return c.json({ error: 'Idea not found' }, 404);
    return c.json({ ok: true });
  });

  /**
   * 1-tap bridge: Ideas -> New Project
   * - brief     -> creates project at step 1 (Brief prefilled)
   * - script    -> creates project at step 2 (Guion loaded, Brief stays optional!)
   * - reference -> creates project at step 1 with reference already attached
   */
  app.post('/api/ideas/:id/to-project', async (c) => {
    const idea = await store.getIdea(c.req.param('id'));
    if (!idea) return c.json({ error: 'Idea not found' }, 404);
    const body = ConvertIdeaToProjectInputSchema.parse(await c.req.json().catch(() => ({})));

    const brandId = body.brandId ?? idea.brandId;
    const title = body.title?.trim() || idea.title;

    const created = await store.createProject({
      title,
      brandId,
      brief:
        idea.kind === 'brief'
          ? {
              text: idea.text,
              targetDurationSec: idea.targetDurationSec ?? 30,
              formatTags: idea.formatTags,
            }
          : undefined,
    });

    if (idea.kind === 'script') {
      const scenes = buildScenesFromIdea(idea);
      if (scenes.length > 0) {
        await store.replaceScenesWithRevision(created.id, scenes, `Guión desde idea: ${idea.title}`);
        const totalDur = scenes.reduce((acc, s) => acc + s.targetDurationSec, 0);
        await store.updateBrief(created.id, { targetDurationSec: Math.max(5, totalDur) });
      }
      const meta = await store.getProjectMeta(created.id);
      return c.json(
        {
          project: meta ? await store.listProjects().then((l) => l.find((p) => p.id === created.id)) : created,
          scenes: meta?.scenes ?? scenes,
          startStep: 2 as const,
        },
        201,
      );
    }

    if (idea.kind === 'reference') {
      const attachment = await copyReferenceIntoProject(store, created.id, idea);
      await store.addAttachment(created.id, attachment);
      const updated = await store
        .listProjects()
        .then((l) => l.find((p) => p.id === created.id) ?? created);
      return c.json({ project: updated, startStep: 1 as const }, 201);
    }

    return c.json({ project: created, startStep: 1 as const }, 201);
  });

  /**
   * Reverse bridge: pull a saved Idea into an EXISTING project ("De Ideas")
   */
  app.post('/api/projects/:projectId/apply-idea/:ideaId', async (c) => {
    const projectId = c.req.param('projectId');
    const ideaId = c.req.param('ideaId');
    const [meta, idea] = await Promise.all([
      store.getProjectMeta(projectId),
      store.getIdea(ideaId),
    ]);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    if (!idea) return c.json({ error: 'Idea not found' }, 404);

    if (idea.kind === 'brief') {
      const mergedText = meta.brief.text
        ? `${meta.brief.text}\n\n${idea.text}`.trim()
        : idea.text;
      const updatedMeta = await store.updateBrief(projectId, {
        text: mergedText,
        targetDurationSec: idea.targetDurationSec ?? meta.brief.targetDurationSec,
        formatTags:
          idea.formatTags.length > 0
            ? Array.from(new Set([...meta.brief.formatTags, ...idea.formatTags]))
            : meta.brief.formatTags,
      });
      return c.json({ brief: updatedMeta?.brief, kind: 'brief' as const });
    }

    if (idea.kind === 'script') {
      const scenes = buildScenesFromIdea(idea);
      const updatedMeta = await store.replaceScenesWithRevision(
        projectId,
        scenes,
        `Guión desde idea: ${idea.title}`,
      );
      if (updatedMeta) {
        ws.emit(projectId, {
          event: 'script:updated',
          payload: {
            scenes: updatedMeta.scenes,
            canUndoScript: updatedMeta.scriptHistory.length > 0,
          },
        });
      }
      return c.json({
        scenes: updatedMeta?.scenes ?? scenes,
        canUndoScript: (updatedMeta?.scriptHistory.length ?? 0) > 0,
        kind: 'script' as const,
      });
    }

    const attachment = await copyReferenceIntoProject(store, projectId, idea);
    const updatedMeta = await store.addAttachment(projectId, attachment);
    return c.json({ brief: updatedMeta?.brief, attachment, kind: 'reference' as const });
  });

  return app;
}
