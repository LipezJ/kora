import { createReadStream } from 'node:fs';
import { copyFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import {
  AttachmentRoleSchema,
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
import { z } from 'zod';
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

async function copyAttachmentIntoProject(
  store: LocalFsStore,
  projectId: string,
  att: ProjectAttachment,
): Promise<ProjectAttachment> {
  if (att.kind === 'link' || !att.filePath) {
    return {
      ...att,
      id: `att_${nanoid(8)}`,
    };
  }

  const srcFilename = basename(att.filePath);
  const srcAbs = resolve(store.ideasAssetsDir, srcFilename);
  const dstFilename = `ref_${nanoid(8)}${safeExt(srcFilename, '.bin')}`;
  const dstAbs = join(store.projectMediaDir(projectId), dstFilename);
  await copyFile(srcAbs, dstAbs).catch(() => undefined);

  let thumbnailPath: string | undefined;
  if (att.thumbnailPath) {
    const thumbName = basename(att.thumbnailPath);
    const srcThumb = resolve(store.ideasAssetsDir, thumbName);
    const dstThumbName = `thumb_${nanoid(8)}.jpg`;
    await copyFile(srcThumb, join(store.projectMediaDir(projectId), dstThumbName)).catch(
      () => undefined,
    );
    thumbnailPath = `media/${dstThumbName}`;
  }

  return {
    ...att,
    id: `att_${nanoid(8)}`,
    filePath: `media/${dstFilename}`,
    thumbnailPath: thumbnailPath ?? (att.kind === 'image' ? `media/${dstFilename}` : undefined),
  };
}

async function resolveAttachmentsForIdea(
  store: LocalFsStore,
  idea: Idea,
): Promise<ProjectAttachment[]> {
  const collected: ProjectAttachment[] = [];

  if (idea.kind === 'brief') {
    for (const refId of idea.referenceIds) {
      const refIdea = await store.getIdea(refId);
      if (refIdea) {
        collected.push(...(await resolveAttachmentsForIdea(store, refIdea)));
      }
    }
    collected.push(...idea.attachments);
    return collected;
  }

  if (idea.kind === 'reference') {
    if (idea.items.length > 0) {
      return [...idea.items];
    }
    if (idea.url && !idea.filePath) {
      return [
        {
          id: `att_${nanoid(8)}`,
          kind: 'link',
          role: 'reference',
          label: idea.title,
          url: idea.url,
          extractedText: idea.notes || undefined,
        },
      ];
    }
    if (idea.filePath) {
      const kind = inferAssetKind(idea.filePath, idea.mimeType ?? '');
      return [
        {
          id: `att_${nanoid(8)}`,
          kind,
          role: kind === 'pdf' ? 'brand_guideline' : 'reference',
          label: idea.title,
          filePath: idea.filePath,
          thumbnailPath: idea.thumbnailPath,
          extractedText: idea.extractedText ?? (idea.notes || undefined),
        },
      ];
    }
  }

  return collected;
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

async function saveUploadedIdeaFile(
  store: LocalFsStore,
  file: File,
  opts: { label?: string; role?: ProjectAttachment['role'] },
): Promise<ProjectAttachment> {
  const kind = inferAssetKind(file.name, file.type);
  const filename = `idea_${nanoid(8)}${safeExt(file.name, kind === 'pdf' ? '.pdf' : '.bin')}`;
  const absPath = join(store.ideasAssetsDir, filename);
  const buffer = Buffer.from(await file.arrayBuffer());
  await writeFile(absPath, buffer);

  let extractedText: string | undefined;
  let thumbnailPath: string | undefined;
  let durationSec: number | undefined;
  let width: number | undefined;
  let height: number | undefined;

  if (kind === 'pdf') {
    extractedText = await extractPdfText(absPath);
  } else if (kind === 'video') {
    const probed = await probeMediaFile(absPath);
    durationSec = probed.durationSec;
    width = probed.width;
    height = probed.height;
    const thumbFilename = `thumb_${nanoid(8)}.jpg`;
    const thumbOk = await generateVideoThumbnail(
      absPath,
      join(store.ideasAssetsDir, thumbFilename),
    );
    if (thumbOk) thumbnailPath = `ideas/assets/${thumbFilename}`;
  } else if (kind === 'image') {
    thumbnailPath = `ideas/assets/${filename}`;
  }

  return {
    id: `att_${nanoid(8)}`,
    kind,
    role: opts.role ?? (kind === 'pdf' ? 'brand_guideline' : 'reference'),
    label: opts.label?.trim() || file.name,
    filePath: `ideas/assets/${filename}`,
    thumbnailPath,
    extractedText,
    durationSec,
    width,
    height,
  };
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

    const attachment = await saveUploadedIdeaFile(store, file, { label: title });

    const idea = await store.createIdea({
      kind: 'reference',
      title,
      brandId,
      notes,
      items: [attachment],
      filePath: attachment.filePath,
      thumbnailPath: attachment.thumbnailPath,
      mimeType: file.type || undefined,
      extractedText: attachment.extractedText,
    });
    return c.json({ idea }, 201);
  });

  /**
   * Add a link or file item into a Reference Set (`idea.items`) or Brief (`idea.attachments`)
   */
  app.post('/api/ideas/:id/items', async (c) => {
    const ideaId = c.req.param('id');
    const idea = await store.getIdea(ideaId);
    if (!idea) return c.json({ error: 'Idea not found' }, 404);

    const contentType = c.req.header('content-type') ?? '';
    let newItem: ProjectAttachment;

    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: 'Missing file' }, 400);
      }
      const label = String(form.get('label') ?? '').trim() || undefined;
      const rawRole = form.get('role');
      const role = rawRole ? AttachmentRoleSchema.parse(String(rawRole)) : undefined;
      newItem = await saveUploadedIdeaFile(store, file, { label, role });
    } else {
      const body = z
        .object({
          url: z.string().min(1),
          label: z.string().optional(),
          role: AttachmentRoleSchema.optional(),
          notes: z.string().optional(),
        })
        .parse(await c.req.json());

      newItem = {
        id: `att_${nanoid(8)}`,
        kind: 'link',
        role: body.role ?? 'reference',
        label: body.label?.trim() || body.url,
        url: body.url.trim(),
        extractedText: body.notes?.trim() || undefined,
      };
    }

    const updated =
      idea.kind === 'brief'
        ? await store.updateIdea(ideaId, { attachments: [...idea.attachments, newItem] })
        : await store.updateIdea(ideaId, { items: [...idea.items, newItem] });

    return c.json({ item: newItem, idea: updated }, 201);
  });

  app.delete('/api/ideas/:id/items/:itemId', async (c) => {
    const ideaId = c.req.param('id');
    const itemId = c.req.param('itemId');
    const idea = await store.getIdea(ideaId);
    if (!idea) return c.json({ error: 'Idea not found' }, 404);

    const updated =
      idea.kind === 'brief'
        ? await store.updateIdea(ideaId, {
            attachments: idea.attachments.filter((a) => a.id !== itemId),
          })
        : await store.updateIdea(ideaId, {
            items: idea.items.filter((a) => a.id !== itemId),
          });

    return c.json({ ok: true, idea: updated });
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
   * - brief     -> creates project at step 1 with Brief + all linked Reference Sets copied into attachments
   * - script    -> creates project at step 2 with scenes loaded (Brief stays optional!)
   * - reference -> creates project at step 1 with all items of the Reference Set attached
   */
  app.post('/api/ideas/:id/to-project', async (c) => {
    const idea = await store.getIdea(c.req.param('id'));
    if (!idea) return c.json({ error: 'Idea not found' }, 404);
    const body = ConvertIdeaToProjectInputSchema.parse(await c.req.json().catch(() => ({})));

    const linkedBrief =
      idea.kind === 'script' && idea.briefId ? await store.getIdea(idea.briefId) : null;
    const brandId = body.brandId ?? idea.brandId ?? linkedBrief?.brandId;
    const title = body.title?.trim() || idea.title;

    const briefSource = idea.kind === 'brief' ? idea : linkedBrief;

    const created = await store.createProject({
      title,
      brandId,
      brief: briefSource
        ? {
            text: briefSource.text,
            targetDurationSec: briefSource.targetDurationSec ?? 30,
            formatTags: briefSource.formatTags,
          }
        : undefined,
    });

    if (idea.kind === 'script') {
      const scenes = buildScenesFromIdea(idea);
      if (scenes.length > 0) {
        await store.replaceScenesWithRevision(
          created.id,
          scenes,
          `Guión desde idea: ${idea.title}`,
        );
        if (!linkedBrief?.targetDurationSec) {
          const totalDur = scenes.reduce((acc, s) => acc + s.targetDurationSec, 0);
          await store.updateBrief(created.id, { targetDurationSec: Math.max(5, totalDur) });
        }
      }
      if (linkedBrief) {
        const linkedAttachments = await resolveAttachmentsForIdea(store, linkedBrief);
        for (const att of linkedAttachments) {
          const copied = await copyAttachmentIntoProject(store, created.id, att);
          await store.addAttachment(created.id, copied);
        }
      }
      const meta = await store.getProjectMeta(created.id);
      const updated = await store
        .listProjects()
        .then((l) => l.find((p) => p.id === created.id) ?? created);
      return c.json(
        {
          project: updated,
          scenes: meta?.scenes ?? scenes,
          startStep: 2 as const,
        },
        201,
      );
    }

    // Copy all resolved attachments (Reference Set items + brief attachments)
    const sourceAttachments = await resolveAttachmentsForIdea(store, idea);
    for (const att of sourceAttachments) {
      const copied = await copyAttachmentIntoProject(store, created.id, att);
      await store.addAttachment(created.id, copied);
    }

    const updated = await store
      .listProjects()
      .then((l) => l.find((p) => p.id === created.id) ?? created);
    return c.json({ project: updated, startStep: 1 as const }, 201);
  });

  /**
   * Reverse bridge: pull a saved Idea (Brief, Script, or Reference Set) into an EXISTING project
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
      let updatedMeta = await store.updateBrief(projectId, {
        text: mergedText,
        targetDurationSec: idea.targetDurationSec ?? meta.brief.targetDurationSec,
        formatTags:
          idea.formatTags.length > 0
            ? Array.from(new Set([...meta.brief.formatTags, ...idea.formatTags]))
            : meta.brief.formatTags,
      });
      const sourceAttachments = await resolveAttachmentsForIdea(store, idea);
      for (const att of sourceAttachments) {
        const copied = await copyAttachmentIntoProject(store, projectId, att);
        updatedMeta = await store.addAttachment(projectId, copied);
      }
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

    const sourceAttachments = await resolveAttachmentsForIdea(store, idea);
    let updatedMeta = meta;
    const added: ProjectAttachment[] = [];
    for (const att of sourceAttachments) {
      const copied = await copyAttachmentIntoProject(store, projectId, att);
      const next = await store.addAttachment(projectId, copied);
      if (next) updatedMeta = next;
      added.push(copied);
    }
    return c.json({ brief: updatedMeta.brief, attachments: added, kind: 'reference' as const });
  });

  return app;
}
