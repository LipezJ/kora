import { writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { ManualEditorCommandSchema } from '@kora/shared';
import type { AgentAdapter } from '../agent/codex-adapter';
import type { DocumentService } from '../engine/document-service';
import type { AsrProvider } from '../providers/asr-groq';
import { probeMediaFile } from '../providers/media-probe';
import type { LocalFsStore } from '../storage/fs-store';
import type { ProjectWsHub } from '../ws/hub';

export interface EditorRoutesDeps {
  store: LocalFsStore;
  docs: DocumentService;
  agent: AgentAdapter;
  asr: AsrProvider;
  ws: ProjectWsHub;
}

export function createEditorRoutes(deps: EditorRoutesDeps): Hono {
  const { store, docs, agent, asr, ws } = deps;
  const app = new Hono();

  // ---------- Script Generation, Adjustment & Hook Variants (Agent-backed) ----------

  app.post('/api/projects/:id/script/generate', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const body = await c.req.json().catch(() => ({}));
    const { regenerate } = z.object({ regenerate: z.boolean().optional() }).parse(body);

    const turnId = `turn_${nanoid(8)}`;
    const undoGroupId = `undo_${nanoid(8)}`;
    const res = await agent.runTurn({
      projectId,
      turnId,
      undoGroupId,
      mode: 'script_generate',
      prompt: regenerate
        ? `Regenera el guión completo para el proyecto ${projectId} a partir del brief.`
        : `Genera el guión por escenas para el proyecto ${projectId} a partir del brief.`,
    });
    const updated = await store.getProjectMeta(projectId);
    return c.json({
      turnId: res.turnId,
      scenes: updated?.scenes ?? [],
      canUndoScript: (updated?.scriptHistory.length ?? 0) > 0,
    });
  });

  app.post('/api/projects/:id/script/adjust', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const { instruction } = z.object({ instruction: z.string().min(1) }).parse(await c.req.json());

    const turnId = `turn_${nanoid(8)}`;
    const undoGroupId = `undo_${nanoid(8)}`;
    const res = await agent.runTurn({
      projectId,
      turnId,
      undoGroupId,
      mode: 'script_adjust',
      prompt: instruction,
    });
    const updated = await store.getProjectMeta(projectId);
    return c.json({
      turnId: res.turnId,
      reply: res.reply,
      scenes: updated?.scenes ?? [],
      canUndoScript: (updated?.scriptHistory.length ?? 0) > 0,
    });
  });

  app.post('/api/projects/:id/scenes/:sceneId/hook/variants', async (c) => {
    const projectId = c.req.param('id');
    const sceneId = c.req.param('sceneId');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const scene = meta.scenes.find((s) => s.id === sceneId);
    if (!scene) return c.json({ error: 'Scene not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const { currentText, styleId } = z
      .object({ currentText: z.string().optional(), styleId: z.string().optional() })
      .parse(body);

    const turnId = `turn_${nanoid(8)}`;
    const undoGroupId = `undo_${nanoid(8)}`;
    await agent.runTurn({
      projectId,
      turnId,
      undoGroupId,
      mode: 'hook_variants',
      prompt: `Propón variantes de hook para escena ${sceneId} (texto actual: "${currentText ?? scene.hook?.text ?? ''}", estilo: ${styleId ?? scene.hook?.styleId ?? 'bold'}).`,
    });

    const refreshed = await store.getProjectMeta(projectId);
    const refreshedScene = refreshed?.scenes.find((s) => s.id === sceneId);
    const variants = refreshedScene?.hook?.variants ?? ['SIN CÁMARA', 'EN 10 MINUTOS', 'NO CREERÁS ESTO'];
    return c.json({ variants });
  });

  // ---------- Draft Assembly, Manual Commands & Undo/Redo ----------

  app.post('/api/projects/:id/draft/build', async (c) => {
    const projectId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const opts = z
      .object({
        removeSilences: z.boolean().optional(),
        silenceThresholdSec: z.number().positive().optional(),
      })
      .parse(body);

    const res = await docs.assembleDraftFromScenes(projectId, opts);
    return c.json({
      document: res.document,
      sceneClipCount: res.sceneClipCount,
      undoId: res.undoId,
    });
  });

  app.post('/api/projects/:id/document/command', async (c) => {
    const projectId = c.req.param('id');
    const cmd = ManualEditorCommandSchema.parse(await c.req.json());
    const res = await docs.applyManualCommand(projectId, cmd, 'manual');
    return c.json({
      document: res.document,
      canUndo: res.canUndo,
      canRedo: res.canRedo,
      card: res.card,
    });
  });

  app.post('/api/projects/:id/document/undo', async (c) => {
    const res = await docs.undo(c.req.param('id'));
    return c.json(res);
  });

  app.post('/api/projects/:id/document/redo', async (c) => {
    const res = await docs.redo(c.req.param('id'));
    return c.json(res);
  });

  // ---------- Copilot Chat & Turn Undo ----------

  app.post('/api/projects/:id/chat', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const body = z
      .object({
        message: z.string().min(1),
        attachmentIds: z.array(z.string()).optional(),
      })
      .parse(await c.req.json());

    const turnId = `turn_${nanoid(8)}`;
    const undoGroupId = `undo_${turnId}`;

    await store.appendChatTurn(projectId, {
      turnId,
      role: 'user',
      message: body.message,
      attachmentIds: body.attachmentIds,
      createdAt: new Date().toISOString(),
    });

    const result = await agent.runTurn({
      projectId,
      turnId,
      undoGroupId,
      mode: 'copilot_chat',
      prompt: body.message,
      attachmentIds: body.attachmentIds,
    });

    await store.appendChatTurn(projectId, {
      turnId,
      role: 'assistant',
      message: result.reply,
      undoGroupId: result.undoGroupId,
      createdAt: new Date().toISOString(),
    });

    return c.json({
      turnId: result.turnId,
      undoGroupId: result.undoGroupId,
      reply: result.reply,
      totalChanges: result.totalChanges,
    });
  });

  app.post('/api/projects/:id/chat/undo/:turnId', async (c) => {
    const projectId = c.req.param('id');
    const turnId = c.req.param('turnId');
    const targetUndoGroup = turnId.startsWith('undo_') ? turnId : `undo_${turnId}`;
    const res = await docs.undo(projectId, targetUndoGroup);
    return c.json({
      document: res.document,
      canUndo: res.canUndo,
      canRedo: res.canRedo,
      undoneTurnId: turnId,
    });
  });

  // ---------- Voiceover Upload ----------

  app.post('/api/projects/:id/voiceover', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);

    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return c.json({ error: 'Missing voiceover audio file' }, 400);

    const startSec = Number(form.get('startSec') ?? 0) || 0;
    const voId = nanoid(8);
    const ext = extname(file.name).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.m4a';
    const filename = `vo_${voId}${ext}`;
    const absPath = join(store.projectMediaDir(projectId), filename);
    await writeFile(absPath, new Uint8Array(await file.arrayBuffer()));
    const probe = await probeMediaFile(absPath);

    const res = await docs.applyManualCommand(
      projectId,
      {
        type: 'add_audio_from_library',
        libraryItemId: `vo_${voId}`,
        startSec,
        volumeDb: 0,
      },
      'manual',
    );

    const jobId = `asr_vo_${voId}`;
    void (async () => {
      try {
        const transcript = await asr.transcribe(absPath);
        ws.emit(projectId, {
          event: 'job:progress',
          payload: {
            jobId,
            kind: 'asr',
            status: 'done',
            progressPct: 100,
            result: { assetId: `vo_${voId}`, wordCount: transcript.words.length },
          },
        });
      } catch (err) {
        ws.emit(projectId, {
          event: 'job:progress',
          payload: {
            jobId,
            kind: 'asr',
            status: 'error',
            progressPct: 0,
            error: err instanceof Error ? err.message : 'ASR failed',
          },
        });
      }
    })();

    return c.json(
      {
        assetId: `vo_${voId}`,
        durationSec: probe.durationSec ?? 0,
        document: res.document,
        jobId,
      },
      201,
    );
  });

  return app;
}
