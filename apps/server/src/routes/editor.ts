import { readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { ManualEditorCommandSchema } from '@kora/shared';
import { CodexAppServerAdapter, type AgentAdapter } from '../agent/codex-adapter';
import { runMultiAgentDraftPipeline } from '../agent/draft-pipeline';
import { draftEditCoverageGaps, type DocumentService } from '../engine/document-service';
import { takeTurnTools } from '../mcp/tool-handlers';
import type { EditorDocumentV2 } from '@pireel/studio-engine/editor-document/types';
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
  //
  // Un turno de guion tarda minutos: el POST responde 202 al instante y el
  // turno corre en segundo plano con un job por proyecto. Si la pestaña muere
  // (RAM) o se recarga, el frontend reanuda con GET .../script/job en vez de
  // lanzar un turno duplicado que coma más RAM/CPU.

  interface ScriptJob {
    jobId: string;
    projectId: string;
    turnId: string;
    mode: 'script_generate' | 'script_adjust' | 'draft_edit';
    status: 'running' | 'done' | 'error' | 'interrupted';
    reply?: string;
    error?: string;
    startedAt: number;
  }

  const scriptJobs = new Map<string, ScriptJob>();

  // Jobs survive server restarts (tsx watch, deploys): the map is backed by
  // disk. A job still marked running after a restart belongs to a dead
  // process, so readers report it as interrupted instead of pretending it
  // finished — the frontend then retries instead of showing stale state.
  const jobsFilePath = join(store.rootDir, 'script-jobs.json');
  async function persistJob(job: ScriptJob): Promise<void> {
    try {
      const raw = await readFile(jobsFilePath, 'utf8').catch(() => '{}');
      const all = JSON.parse(raw) as Record<string, ScriptJob>;
      all[job.projectId] = job;
      await writeFile(jobsFilePath, JSON.stringify(all));
    } catch {
      /* best-effort: memory map stays authoritative */
    }
  }
  async function readStoredJob(projectId: string): Promise<ScriptJob | null> {
    try {
      const raw = await readFile(jobsFilePath, 'utf8');
      const all = JSON.parse(raw) as Record<string, ScriptJob>;
      return all[projectId] ?? null;
    } catch {
      return null;
    }
  }
  async function snapshotScenes(projectId: string) {
    const updated = await store.getProjectMeta(projectId);
    return {
      scenes: updated?.scenes ?? [],
      canUndoScript: (updated?.scriptHistory.length ?? 0) > 0,
    };
  }

  async function runScriptJob(
    job: ScriptJob,
    opts: { undoGroupId: string; prompt: string },
  ): Promise<void> {
    ws.emit(job.projectId, {
      event: 'job:progress',
      payload: { jobId: job.jobId, kind: 'script', status: 'running', progressPct: 10 },
    });
    try {
      let reply: string;
      if (job.mode === 'draft_edit' && agent instanceof CodexAppServerAdapter) {
        // Production 4-Agent Pipeline: reference_analyst -> scene_artist -> timeline_editor -> visual_qa
        const pipelineRes = await runMultiAgentDraftPipeline({
          projectId: job.projectId,
          jobId: job.jobId,
          undoGroupId: opts.undoGroupId,
          agent,
          store,
          docs,
          ws,
        });
        reply = pipelineRes.reply;
      } else {
        const res = await agent.runTurn({
          projectId: job.projectId,
          turnId: job.turnId,
          undoGroupId: opts.undoGroupId,
          mode: job.mode,
          prompt: opts.prompt,
        });
        reply = res.reply;
        if (job.mode === 'draft_edit') {
          try {
            for (let round = 0; round < 3; round++) {
              const doc = await docs.ensureDocument(job.projectId);
              const metaGap = await store.getProjectMeta(job.projectId);
              const hasImageRefs = (metaGap?.brief.attachments ?? []).some(
                (a) => a.kind === 'image',
              );
              const gaps = draftEditCoverageGaps(doc as unknown as EditorDocumentV2, { hasImageRefs });
              if (gaps.length === 0) break;
              const fix = await agent.runTurn({
                projectId: job.projectId,
                turnId: `turn_${nanoid(8)}`,
                undoGroupId: opts.undoGroupId,
                mode: 'copilot_chat',
                prompt:
                  `The draft edit is incomplete (round ${round + 1}/3). Fix ONLY these gaps, preserving everything that already works:\n- ${gaps.join('\n- ')}\n` +
                  'Call get_timeline_state first, apply the missing pieces, then reply in 1 sentence.',
              });
              reply = `${reply} Remate: ${fix.reply}`;
            }
          } catch (followErr) {
            reply = `${reply} (remate omitido: ${followErr instanceof Error ? followErr.message : 'falló'})`;
          }
        }
      }
      const snap = await snapshotScenes(job.projectId);
      job.status = 'done';
      job.reply = reply;
      await persistJob(job);
      ws.emit(job.projectId, {
        event: 'job:progress',
        payload: {
          jobId: job.jobId,
          kind: 'script',
          status: 'done',
          progressPct: 100,
          result: { scenes: snap.scenes, canUndoScript: snap.canUndoScript, reply },
        },
      });
    } catch (err) {
      job.status = 'error';
      job.error = err instanceof Error ? err.message : 'Script job failed';
      await persistJob(job);
      ws.emit(job.projectId, {
        event: 'job:progress',
        payload: {
          jobId: job.jobId,
          kind: 'script',
          status: 'error',
          progressPct: 0,
          error: job.error,
        },
      });
    }
  }

  function startScriptJob(
    projectId: string,
    mode: 'script_generate' | 'script_adjust' | 'draft_edit',
    prompt: string,
  ) {
    const job: ScriptJob = {
      jobId: `job_${nanoid(8)}`,
      projectId,
      turnId: `turn_${nanoid(8)}`,
      mode,
      status: 'running',
      startedAt: Date.now(),
    };
    scriptJobs.set(projectId, job);
    void persistJob(job);
    void runScriptJob(job, { undoGroupId: `undo_${nanoid(8)}`, prompt });
    return job;
  }

  // Estado del último job de guion: el frontend lo usa para reanudar tras
  // una recarga en vez de generar dos veces.
  app.get('/api/projects/:id/script/job', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const live = scriptJobs.get(projectId) ?? null;
    // A stored running job with no live turn died with an old server process.
    const stored = live ? null : await readStoredJob(projectId);
    const job =
      live ?? (stored && stored.status === 'running' ? { ...stored, status: 'interrupted' as const } : stored);
    const snap = await snapshotScenes(projectId);
    return c.json({
      job,
      scenes: snap.scenes,
      canUndoScript: snap.canUndoScript,
    });
  });

  app.post('/api/projects/:id/script/generate', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const body = await c.req.json().catch(() => ({}));
    const { regenerate } = z.object({ regenerate: z.boolean().optional() }).parse(body);

    const existing = scriptJobs.get(projectId);
    if (existing && existing.status === 'running') {
      const snap = await snapshotScenes(projectId);
      return c.json(
        {
          jobId: existing.jobId,
          turnId: existing.turnId,
          status: 'running' as const,
          scenes: snap.scenes,
          canUndoScript: snap.canUndoScript,
        },
        200,
      );
    }

    const job = startScriptJob(
      projectId,
      'script_generate',
      regenerate
        ? `Regenera el guión completo para el proyecto ${projectId} a partir del brief.`
        : `Genera el guión por escenas para el proyecto ${projectId} a partir del brief.`,
    );
    const snap = await snapshotScenes(projectId);
    return c.json(
      {
        jobId: job.jobId,
        turnId: job.turnId,
        status: 'running' as const,
        scenes: snap.scenes,
        canUndoScript: snap.canUndoScript,
      },
      202,
    );
  });

  app.post('/api/projects/:id/script/adjust', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);
    const { instruction } = z.object({ instruction: z.string().min(1) }).parse(await c.req.json());

    const existing = scriptJobs.get(projectId);
    if (existing && existing.status === 'running') {
      const snap = await snapshotScenes(projectId);
      return c.json(
        {
          jobId: existing.jobId,
          turnId: existing.turnId,
          status: 'running' as const,
          reply: '',
          scenes: snap.scenes,
          canUndoScript: snap.canUndoScript,
        },
        200,
      );
    }

    const job = startScriptJob(projectId, 'script_adjust', instruction);
    const snap = await snapshotScenes(projectId);
    return c.json(
      {
        jobId: job.jobId,
        turnId: job.turnId,
        status: 'running' as const,
        reply: '',
        scenes: snap.scenes,
        canUndoScript: snap.canUndoScript,
      },
      202,
    );
  });

  // Borrador con IA: arma la base desde escenas/tomas y aplica la edición
  // UGC completa (brief, marca, referencias). Un job por proyecto; si ya hay
  // uno corriendo se reusa en vez de duplicar.
  app.post('/api/projects/:id/draft/generate', async (c) => {
    const projectId = c.req.param('id');
    const meta = await store.getProjectMeta(projectId);
    if (!meta) return c.json({ error: 'Project not found' }, 404);

    const existing = scriptJobs.get(projectId);
    if (existing && existing.status === 'running') {
      const snap = await snapshotScenes(projectId);
      return c.json(
        {
          jobId: existing.jobId,
          turnId: existing.turnId,
          status: 'running' as const,
          scenes: snap.scenes,
          canUndoScript: snap.canUndoScript,
        },
        200,
      );
    }

    const job = startScriptJob(
      projectId,
      'draft_edit',
      `Genera el borrador editado del proyecto ${projectId}: arma la base desde las escenas y aplica la edición UGC completa.`,
    );
    const snap = await snapshotScenes(projectId);
    return c.json(
      {
        jobId: job.jobId,
        turnId: job.turnId,
        status: 'running' as const,
        scenes: snap.scenes,
        canUndoScript: snap.canUndoScript,
      },
      202,
    );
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

    // A chat turn that rebuilt the draft gets the same enforcement as the
    // draft button: verify coverage once and complete the gaps in place
    // (the base is already built — never assemble again here).
    let reply = result.reply;
    const usedTools = takeTurnTools(turnId);
    if (usedTools.has('assemble_draft_from_scenes')) {
      try {
        const doc = await docs.ensureDocument(projectId);
        const metaGap = await store.getProjectMeta(projectId);
        const hasImageRefs = (metaGap?.brief.attachments ?? []).some((a) => a.kind === 'image');
        const gaps = draftEditCoverageGaps(doc as unknown as EditorDocumentV2, { hasImageRefs });
        if (gaps.length > 0) {
          const fix = await agent.runTurn({
            projectId,
            turnId: `turn_${nanoid(8)}`,
            undoGroupId,
            mode: 'copilot_chat',
            prompt:
              `Complete ONLY these gaps in place on the current timeline (do NOT call assemble_draft_from_scenes again):\n- ${gaps.join('\n- ')}\n` +
              'Call get_timeline_state first, apply the missing pieces, then reply in 1 sentence.',
          });
          reply = `${reply} Remate: ${fix.reply}`;
        }
      } catch (followErr) {
        reply = `${reply} (remate omitido: ${followErr instanceof Error ? followErr.message : 'falló'})`;
      }
    }

    await store.appendChatTurn(projectId, {
      turnId,
      role: 'assistant',
      message: reply,
      undoGroupId: result.undoGroupId,
      createdAt: new Date().toISOString(),
    });

    return c.json({
      turnId: result.turnId,
      undoGroupId: result.undoGroupId,
      reply,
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

    await docs.commitMutation(projectId, 'Voz en off registrada', 'manual', (doc) => {
      doc.assets[`vo_${voId}`] = {
        id: `vo_${voId}`,
        kind: 'audio',
        label: file.name || `Voz en off`,
        locator: { remoteUrl: `/api/projects/${projectId}/media/${filename}` },
        metadata: {
          durationSec: probe.durationSec ?? 10,
          hasAudio: true,
        },
      };
    });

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
        await docs.commitMutation(projectId, 'Transcripción de voz en off', 'manual', (doc) => {
          const asset = doc.assets[`vo_${voId}`];
          if (asset) {
            asset.metadata.transcriptText = transcript.text;
          }
        });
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
