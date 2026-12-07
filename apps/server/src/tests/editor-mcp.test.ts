import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EditorDocumentV2 } from '@pireel/studio-engine/editor-document/types';
import type { WsEvent } from '@kora/shared';
import { recordDraftEvidence } from '../agent/draft-audit';
import { runMultiAgentDraftPipeline } from '../agent/draft-pipeline';
import { InProcessMcpAgentAdapter } from '../agent/codex-adapter';
import { createApp, type KoraServerInstance } from '../app';
import { DocumentService } from '../engine/document-service';
import { KoraMcpToolExecutor } from '../mcp/tool-handlers';
import type { AsrProvider } from '../providers/asr-groq';
import { LocalFsStore } from '../storage/fs-store';
import { ProjectWsHub } from '../ws/hub';

const mockAsr: AsrProvider = {
  async transcribe() {
    return {
      text: 'Hice esto en diez minutos sin cámara',
      words: [
        { word: 'Hice', startSec: 0.9, endSec: 1.15 },
        { word: 'esto', startSec: 1.16, endSec: 1.4 },
        { word: 'en', startSec: 1.41, endSec: 1.55 },
        { word: 'diez', startSec: 1.56, endSec: 1.8 },
        { word: 'minutos', startSec: 1.81, endSec: 2.2 },
      ],
    };
  },
};

describe('Paso 3: @pireel/studio-engine + 19 MCP tools + Agent turn & atomic undo', () => {
  let tmpDir: string;
  let instance: KoraServerInstance;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'kora-mcp-test-'));
    const store = new LocalFsStore(tmpDir);
    await store.init();
    const ws = new ProjectWsHub();
    const docs = new DocumentService(store, ws);
    const executor = new KoraMcpToolExecutor(store, docs, ws);
    const agent = new InProcessMcpAgentAdapter(executor, ws);
    instance = await createApp({ dataDir: tmpDir, asr: mockAsr, ws, agent });
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('runs full flow: Brief -> Script Generate -> Takes -> Draft Build -> Copilot Chat -> Atomic Turn Undo', async () => {
    // 1. Create Higgsfield project + upload delivered clip
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Higgsfield · Showcase',
        brand: 'Higgsfield',
        brief: {
          kind: 'app',
          text: 'Mostrar 3 resultados de Higgsfield, mi reacción y cómo lo hice.',
          targetDurationSec: 45,
          formatTags: ['showcase', 'review', 'tutorial'],
        },
      }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };

    const clipForm = new FormData();
    clipForm.append('file', new File([new Uint8Array([1, 2, 3, 4])], 'showcase.mp4', { type: 'video/mp4' }));
    clipForm.append('role', 'delivered_clip');
    clipForm.append('label', 'Showcase');
    await instance.app.request(`/api/projects/${project.id}/attachments`, {
      method: 'POST',
      body: clipForm,
    });

    // 2. Generate script via agent MCP tools (async job: 202 + poll)
    const genRes = await instance.app.request(`/api/projects/${project.id}/script/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect([200, 202]).toContain(genRes.status);
    let scenes: Array<{ id: string; title: string; requiresRecording: boolean; layout: string }> =
      [];
    for (let i = 0; i < 50; i++) {
      const jobRes = await instance.app.request(`/api/projects/${project.id}/script/job`);
      expect(jobRes.status).toBe(200);
      const jobBody = (await jobRes.json()) as {
        job: { status: string } | null;
        scenes: typeof scenes;
      };
      if (!jobBody.job || jobBody.job.status === 'done') {
        scenes = jobBody.scenes;
        break;
      }
      expect(jobBody.job.status).not.toBe('error');
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(scenes).toHaveLength(3);
    expect(scenes[0]!.layout).toBe('text_behind');
    expect(scenes[1]!.requiresRecording).toBe(false);
    expect(scenes[2]!.layout).toBe('presenter_cutout');

    // 3. Upload takes for Hook (scene 0) and Review (scene 2)
    for (const s of [scenes[0]!, scenes[2]!]) {
      const f = new FormData();
      f.append('file', new File([new Uint8Array([5, 6, 7])], `${s.id}.mov`, { type: 'video/quicktime' }));
      await instance.app.request(`/api/projects/${project.id}/scenes/${s.id}/takes`, {
        method: 'POST',
        body: f,
      });
    }
    await new Promise((r) => setTimeout(r, 30));

    // 4. Assemble EditorDocumentV2 draft from scenes
    const draftRes = await instance.app.request(`/api/projects/${project.id}/draft/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ removeSilences: true }),
    });
    expect(draftRes.status).toBe(200);
    const { document } = (await draftRes.json()) as { document: EditorDocumentV2 };
    expect(document.canvas.width).toBe(1080);
    expect(document.canvas.height).toBe(1920);
    expect(document.appearance.personFx?.personFront).toBe(true);

    const graphicsTrack = document.timeline.tracks.find((t) => t.role === 'graphics');
    expect(graphicsTrack?.clips.length).toBeGreaterThanOrEqual(1);
    const captionsTrack = document.timeline.tracks.find((t) => t.role === 'managedCaptions');
    expect(captionsTrack?.clips.length).toBeGreaterThanOrEqual(2);
    const brollTrack = document.timeline.tracks.find((t) => t.role === 'broll');
    expect(brollTrack?.clips.length).toBe(1);

    // 5. Manual command (toggle track visibility) + undo + redo
    const cmdRes = await instance.app.request(`/api/projects/${project.id}/document/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'toggle_track_visibility',
        trackId: captionsTrack!.id,
        hidden: true,
      }),
    });
    expect(cmdRes.status).toBe(200);
    const afterHide = (await cmdRes.json()) as { document: EditorDocumentV2; canUndo: boolean };
    expect(afterHide.document.timeline.tracks.find((t) => t.id === captionsTrack!.id)?.hidden).toBe(true);
    expect(afterHide.canUndo).toBe(true);

    const undoManual = await instance.app.request(`/api/projects/${project.id}/document/undo`, {
      method: 'POST',
    });
    const afterUndo = (await undoManual.json()) as { document: EditorDocumentV2; canRedo: boolean };
    expect(afterUndo.document.timeline.tracks.find((t) => t.id === captionsTrack!.id)?.hidden).toBe(false);
    expect(afterUndo.canRedo).toBe(true);

    // 6. Copilot chat turn -> emits change cards + atomic turn undo
    const wsEvents: WsEvent[] = [];
    const unsub = instance.ws.subscribe(project.id, (ev) => wsEvents.push(ev));

    const chatRes = await instance.app.request(`/api/projects/${project.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Pon el hook detrás de mí y limpia silencios' }),
    });
    unsub();
    expect(chatRes.status).toBe(200);
    const chatData = (await chatRes.json()) as { turnId: string; totalChanges: number };
    expect(chatData.totalChanges).toBe(2);
    expect(wsEvents.filter((e) => e.event === 'agent:change_card')).toHaveLength(2);
    expect(wsEvents.some((e) => e.event === 'agent:turn_done')).toBe(true);

    // Undo entire copilot turn atomically
    const undoTurnRes = await instance.app.request(
      `/api/projects/${project.id}/chat/undo/${chatData.turnId}`,
      { method: 'POST' },
    );
    expect(undoTurnRes.status).toBe(200);
    const undoTurn = (await undoTurnRes.json()) as { undoneTurnId: string };
    expect(undoTurn.undoneTurnId).toBe(chatData.turnId);
  });

  it('generates the AI draft async: POST draft/generate -> 202, poll job -> done', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'AI Draft Test',
        brief: { kind: 'product', text: 'Serum review 20s', targetDurationSec: 20 },
      }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };

    const wsEvents: WsEvent[] = [];
    const unsub = instance.ws.subscribe(project.id, (ev) => wsEvents.push(ev));

    const genRes = await instance.app.request(`/api/projects/${project.id}/draft/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect([200, 202]).toContain(genRes.status);
    const { jobId } = (await genRes.json()) as { jobId: string };
    expect(jobId).toMatch(/^job_/);

    // A reloaded client can look up the same job and its progress without starting it again.
    const resumed = await instance.app.request(`/api/projects/${project.id}/script/job`);
    expect(await resumed.json()).toMatchObject({
      job: { jobId, mode: 'draft_edit', progressPct: expect.any(Number) },
    });

    // Reattach returns the same running job instead of duplicating the turn.
    const againRes = await instance.app.request(`/api/projects/${project.id}/draft/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect((await againRes.json()) as { jobId: string }).toMatchObject({ jobId });

    for (let i = 0; i < 50; i++) {
      const jobRes = await instance.app.request(`/api/projects/${project.id}/script/job`);
      expect(jobRes.status).toBe(200);
      const jobBody = (await jobRes.json()) as { job: { status: string; mode: string } | null };
      if (!jobBody.job || jobBody.job.status === 'done') break;
      expect(jobBody.job.status).not.toBe('error');
      await new Promise((r) => setTimeout(r, 100));
    }
    const finalRes = await instance.app.request(`/api/projects/${project.id}/script/job`);
    const finalBody = (await finalRes.json()) as {
      job: { status: string; mode: string } | null;
    };
    expect(finalBody.job?.status).toBe('done');
    expect(finalBody.job?.mode).toBe('draft_edit');
    unsub();
    expect(wsEvents.some((e) => e.event === 'document:updated')).toBe(true);
  });

  it('places rendered motion before QA even when the artist and editor omit the handoff', async () => {
    const { store, docs, mcpExecutor } = instance;
    const project = await store.createProject({ title: 'Motion handoff' });
    await docs.addProjectVoiceover(project.id, {
      id: 'vo_previous',
      kind: 'audio',
      label: 'Audio de la edición anterior',
      locator: { remoteUrl: `/api/projects/${project.id}/media/previous.wav` },
      metadata: { durationSec: 2, hasAudio: true },
    }, 0);
    const previous = await docs.ensureDocument(project.id);
    expect(previous.timeline.tracks.flatMap((track) => track.clips)).toContainEqual(
      expect.objectContaining({ assetId: 'vo_previous' }),
    );
    const assetId = 'mot_test';
    const label = 'Recorte animado';
    const beat = {
      label, startSec: 1, durationSec: 2, slotBox: { x: 0, y: 0, w: 1, h: 0.5 },
      mediaSlots: [{ label: 'Foto del producto', accepts: 'image', box: { x: 0.2, y: 0.1, w: 0.3, h: 0.3 } }],
    };
    let seenByQa = false;
    await runMultiAgentDraftPipeline({
      projectId: project.id,
      jobId: 'job_motion_test',
      undoGroupId: 'motion_test',
      store, docs, mcpExecutor,
      onProgress: () => {},
      agent: {
        async runTurn(req) {
          let reply = '';
          if (req.mode === 'reference_analyst') {
            expect(req.draftJobId).toBe('job_motion_test');
            const document = await docs.ensureDocument(project.id);
            expect(document.assets.vo_previous).toBeUndefined();
            expect(document.timeline.tracks.filter((track) => track.type === 'audio')).toEqual([]);
            await recordDraftEvidence(store.projectDir(project.id), req.draftJobId!, {
              type: 'tool', tool: 'extract_frame_grid', turnId: req.turnId, output: { frameIndices: [7, 8, 9] },
            }, { mimeType: 'image/jpeg', data: Buffer.from('grid').toString('base64') });
            reply = 'Resumen previo: `{ "notes": [] }`.\n' +
              '```json\n' + JSON.stringify({ motionBeats: [beat] }) + '\n```';
          }
          if (req.mode === 'scene_artist') {
            await writeFile(join(store.projectMediaDir(project.id), `${assetId}.mp4`), 'fixture');
            await docs.commitMutation(project.id, 'Render', 'agent', (doc) => {
              doc.assets[assetId] = {
                id: assetId, label, kind: 'video',
                locator: { remoteUrl: `/api/projects/${project.id}/media/${assetId}.mp4` },
                metadata: { durationSec: 2 },
              };
            }, req.undoGroupId);
            throw new Error('La sesión se cerró después del render');
          }
          if (req.mode === 'timeline_editor') reply = 'Montaje listo';
          if (req.mode === 'visual_qa') {
            const document = await docs.ensureDocument(project.id);
            const overlay = document.timeline.tracks.find((track) => track.role === 'broll')?.clips[0];
            expect(overlay).toMatchObject({
              assetId, startFrame: document.canvas.fps, durationFrames: 2 * document.canvas.fps,
              box: beat.slotBox,
            });
            expect(document.timeline.tracks.flatMap((track) => track.clips)).toContainEqual(
              expect.objectContaining({
                assetId: '__slot_empty',
                box: beat.mediaSlots[0]!.box,
                slot: { parentClipId: overlay?.id, label: 'Foto del producto', accepts: 'image' },
              }),
            );
            seenByQa = true;
            reply = '{"pass":true,"reworkTarget":"none","defects":[]}';
          }
          return { turnId: req.turnId, undoGroupId: req.undoGroupId, reply, totalChanges: 0 };
        },
      },
    });
    expect(seenByQa).toBe(true);
    const regenerated = await docs.ensureDocument(project.id);
    expect(regenerated.assets.vo_previous).toBeUndefined();
    expect(regenerated.assets[assetId]).toBeDefined();
    const undone = await docs.undo(project.id);
    expect(undone.document.timeline).toEqual(previous.timeline);
    expect(undone.document.assets).toEqual(previous.assets);
    const path = `/api/projects/${project.id}/draft/audit/job_motion_test`;
    const response = await instance.app.request(path);
    expect(response.status).toBe(200);
    const { evidence } = await response.json() as { evidence: Array<{ type: string; imageFile?: string }> };
    expect(evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'stage_failed', mode: 'scene_artist' }),
      expect.objectContaining({ type: 'stage_finished', mode: 'visual_qa' }),
      expect.objectContaining({ type: 'tool', output: { frameIndices: [7, 8, 9] } }),
    ]));
    const image = await instance.app.request(`${path}/${evidence.find((event) => event.imageFile)?.imageFile}`);
    expect(image.headers.get('Content-Type')).toBe('image/jpeg');
    expect(await image.text()).toBe('grid');
  });

  it('repairs remaining motion findings after the second review and delivers without a third review', async () => {
    const { store, docs, mcpExecutor } = instance;
    const project = await store.createProject({ title: 'QA de movimiento' });
    await store.addAttachment(project.id, {
      id: 'reference', kind: 'video', role: 'reference', label: 'Referencia', filePath: 'media/ref.mp4',
    });
    const jobId = 'job_strict_qa';
    const referenceGrid = {
      type: 'tool', tool: 'inspect_reference_video', ok: true,
      input: { attachmentId: 'reference' },
      output: { motion: { pairGrid: { pairs: [{ fromFrame: 9, toFrame: 10 }] } } },
    };
    const beat = {
      label: 'Relevo', startSec: 0, durationSec: 1, slotBox: { x: 0, y: 0, w: 1, h: 1 },
      refAttachmentId: 'reference',
      motionChecks: [{
        subject: 'Pieza de apoyo', expected: 'Se desplaza hacia la derecha',
        referencePairs: [[9, 10]], outputWindowSec: [0.3, 0.5],
      }],
    };
    const turns: string[] = [];
    const result = await runMultiAgentDraftPipeline({
      projectId: project.id, jobId, undoGroupId: 'qa_group', store, docs, mcpExecutor,
      onProgress: () => {},
      agent: {
        async runTurn(req) {
          turns.push(req.mode);
          const record = (event: Record<string, unknown>) =>
            recordDraftEvidence(store.projectDir(project.id), jobId, { ...event, turnId: req.turnId });
          let reply = '';
          if (req.mode === 'reference_analyst') {
            const firstPlan = turns.filter((mode) => mode === 'reference_analyst').length === 1;
            if (firstPlan) await record({
              type: 'tool', tool: 'extract_frame_grid', ok: true,
              input: { source: 'reference', attachmentId: 'reference' },
              output: { sampling: 'native', frameIndices: [8, 9, 10, 11] },
            });
            reply = JSON.stringify({ motionBeats: [firstPlan ? { ...beat, motionChecks: [] } : beat] });
          } else if (req.mode === 'scene_artist' && turns.filter((mode) => mode === 'scene_artist').length === 1) {
            const assetId = 'mot_relevo';
            await writeFile(join(store.projectMediaDir(project.id), `${assetId}.mp4`), 'fixture');
            await docs.commitMutation(project.id, 'Render', 'agent', (doc) => {
              doc.assets[assetId] = {
                id: assetId, label: beat.label, kind: 'video', locator: {
                  remoteUrl: `/api/projects/${project.id}/media/${assetId}.mp4`,
                }, metadata: { durationSec: 1 },
              };
            }, req.undoGroupId);
            reply = JSON.stringify({ assetId });
          } else if (req.mode === 'scene_artist' && turns.filter((mode) => mode === 'visual_qa').length === 2) {
            expect(req.prompt).toContain('faltan mediciones registradas');
            await docs.commitMutation(project.id, 'Ajuste final', 'agent', (doc) => {
              doc.assets.mot_relevo!.label = 'Relevo corregido';
            }, req.undoGroupId);
          } else if (req.mode === 'visual_qa') {
            await record(referenceGrid);
            const last = turns.filter((mode) => mode === 'visual_qa').length === 2;
            if (!last) await record({
              type: 'tool', tool: 'extract_frame_grid', ok: true, input: { source: 'timeline' },
              output: { frameTimestampsSec: [0.34, 0.38] },
            });
            reply = JSON.stringify({
              pass: last, reworkTarget: last ? 'none' : 'scene_artist', defects: [],
              checks: [{ id: '1.1', status: last ? 'pass' : 'fail', evidence: 'Fotogramas 9 y 10' }],
            });
          }
          return { turnId: req.turnId, undoGroupId: req.undoGroupId, reply, totalChanges: 0 };
        },
      },
    });
    expect(turns).toEqual([
      'reference_analyst', 'reference_analyst', 'scene_artist', 'timeline_editor',
      'visual_qa', 'scene_artist', 'visual_qa', 'scene_artist',
    ]);
    expect(result.qaPassed).toBe(false);
    expect(result.reply).toContain('Se entregó el borrador tras la reparación final');
    expect((await docs.ensureDocument(project.id)).assets.mot_relevo?.label).toBe('Relevo corregido');
  });

  it('clamps agent placements inside the frame, styles captions, rejects invented effects', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Placement Guardrails Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };

    // Overlay far outside the frame gets contained (x+w<=1, y+h<=1).
    const ov = await instance.mcpExecutor.execute(
      'place_or_update_overlay',
      { assetId: 'a1', x: 0.9, y: 0.9, w: 0.5, h: 0.5 },
      ctx,
    );
    expect(ov.ok).toBe(true);
    const doc1 = await instance.docs.ensureDocument(project.id);
    const broll = doc1.timeline.tracks.find((t) => t.role === 'broll');
    const box = (broll!.clips[0] as unknown as { box: { x: number; y: number; w: number; h: number } }).box;
    expect(box.x + box.w).toBeLessThanOrEqual(1.0001);
    expect(box.y + box.h).toBeLessThanOrEqual(1.0001);

    // Live slot: declared without assetId, placeholder until she fills it.
    const slotRes = await instance.mcpExecutor.execute(
      'place_or_update_overlay',
      { slotLabel: 'Foto del producto', slotAccepts: 'image', startSec: 1, durationSec: 3, x: 0.1, y: 0.2, w: 0.5, h: 0.4 },
      ctx,
    );
    expect(slotRes.ok).toBe(true);
    const slotData = slotRes.data as { clipId: string; slot?: { empty: boolean; label: string } };
    expect(slotData.slot?.empty).toBe(true);
    const docSlot = await instance.docs.ensureDocument(project.id);
    const slotClip = docSlot.timeline.tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === slotData.clipId) as unknown as {
      assetId: string;
      slot?: { label: string; accepts: string };
    };
    expect(slotClip.assetId).toBe('__slot_empty');
    expect(slotClip.slot?.label).toBe('Foto del producto');
    // Filling swaps the asset and keeps the slot declaration.
    await instance.store.addAttachment(project.id, {
      id: 'prod1',
      kind: 'image',
      role: 'delivered_clip',
      label: 'Crema',
      filePath: 'media/prod1.png',
    } as never);
    const fillRes = await instance.mcpExecutor.execute(
      'place_or_update_overlay',
      { clipId: slotData.clipId, assetId: 'prod1' },
      ctx,
    );
    expect(fillRes.ok).toBe(true);
    const docFilled = await instance.docs.ensureDocument(project.id);
    const filledClip = docFilled.timeline.tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === slotData.clipId) as unknown as { assetId: string; slot?: { label: string } };
    expect(filledClip.assetId).toBe('prod1');
    expect(filledClip.slot?.label).toBe('Foto del producto');

    // Graphic offsets/scales clamp to the visible range.
    const g = await instance.mcpExecutor.execute(
      'place_graphic_or_hook',
      { text: 'HOLA', x: 90, y: -80, scale: 9 },
      ctx,
    );
    expect(g.ok).toBe(true);
    const doc2 = await instance.docs.ensureDocument(project.id);
    const gfx = doc2.timeline.tracks.find((t) => t.role === 'graphics');
    const block = (gfx!.clips[0] as unknown as { block: Record<string, unknown> }).block;
    expect(block.x).toBe(44);
    expect(block.y).toBe(-44);
    expect(block.scale).toBe(3);

    // Caption styles actually apply (previously styleId was dropped).
    const sc = await instance.mcpExecutor.execute(
      'set_captions',
      { enabled: true, styleId: 'karaoke' },
      ctx,
    );
    expect(sc.ok).toBe(true);
    const doc3 = await instance.docs.ensureDocument(project.id);
    const preset = (doc3.appearance.captionStyle as unknown as { preset?: string } | undefined)?.preset;
    expect(preset).toBe('karaoke');

    // Invented styles/effects fail loudly instead of silently degrading.
    await expect(
      instance.mcpExecutor.execute('set_captions', { styleId: 'neon' }, ctx),
    ).rejects.toThrow(/karaoke|classic|minimal|pop_yellow/);
    await expect(
      instance.mcpExecutor.execute('add_transition', { atSec: 1, effect: 'spin' }, ctx),
    ).rejects.toThrow(/whip_pan/);
    const tr = await instance.mcpExecutor.execute(
      'add_transition',
      { atSec: 0, effect: 'whip_pan' },
      ctx,
    );
    expect(tr.ok).toBe(true);
    const sh = await instance.mcpExecutor.execute(
      'add_transition',
      { atSec: 2, effect: 'shake', durationSec: 0.3 },
      ctx,
    );
    expect(sh.ok).toBe(true);
    expect(sh.data).toMatchObject({ effect: 'shake', atSec: 2 });
  });

  it('stores audio fades and ducking flags from the agent tool', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Audio Mix Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };
    await instance.store.createLibraryItem({
      id: 'snd_1',
      name: 'Música de prueba',
      category: 'sound',
      tags: [],
      source: 'user',
      approved: true,
      durationSec: 30,
    });
    const res = await instance.mcpExecutor.execute(
      'add_or_update_audio',
      { libraryItemId: 'snd_1', startSec: 0, volumeDb: -14, fadeInSec: 1, fadeOutSec: 0.5, ducking: true },
      ctx,
    );
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ fadeInSec: 1, fadeOutSec: 0.5, ducking: true });
    const doc = await instance.docs.ensureDocument(project.id);
    const music = doc.timeline.tracks.find((t) => t.type === 'audio');
    const props = (music!.clips[0] as unknown as { properties: Record<string, unknown> }).properties;
    expect(props).toMatchObject({ volumeDb: -14, fadeInSec: 1, fadeOutSec: 0.5, ducking: true });

    // Audio clips use the real asset duration, not a fixed 30s fallback.
    const item = await instance.store.createLibraryItem({
      name: 'Blip corto',
      approved: true,
      category: 'sound',
      tags: ['test'],
      source: 'ai',
      durationSec: 0.5,
    });
    await instance.mcpExecutor.execute('add_or_update_audio', { libraryItemId: item.id, startSec: 0 }, ctx);
    const doc2 = await instance.docs.ensureDocument(project.id);
    const audioTracks2 = doc2.timeline.tracks.filter((t) => t.type === 'audio');
    // Short SFX at t=0 is automatically routed to its own non-overlapping SFX lane.
    expect(audioTracks2.length).toBeGreaterThanOrEqual(2);
    const sfxClip = audioTracks2
      .flatMap((t) => t.clips)
      .find((c) => (c as unknown as { assetId?: string }).assetId === item.id) as unknown as {
      durationFrames: number;
    };
    expect(sfxClip?.durationFrames).toBe(30);
  });

  it('fetches reference media from a direct URL into attachments', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Reference Fetch Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };

    // Tiny 1x1 PNG served locally: deterministic, no outside network.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const { createServer } = await import('node:http');
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length });
      res.end(png);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await instance.mcpExecutor.execute(
        'fetch_reference_media',
        { url: `http://127.0.0.1:${port}/ref.png`, label: 'Ref test' },
        ctx,
      );
      expect(res.ok).toBe(true);
      const data = res.data as { attachmentId: string; kind: string; thumbnailPath: string };
      expect(data.kind).toBe('image');
      const meta = await instance.store.getProjectMeta(project.id);
      const att = meta!.brief.attachments.find((a) => a.id === data.attachmentId);
      expect(att?.role).toBe('reference');
      expect(att?.filePath).toMatch(/^media\//);
    } finally {
      server.close();
    }

    const bad = await instance.mcpExecutor.execute(
      'fetch_reference_media',
      { url: 'notaurl' },
      ctx,
    );
    expect(bad.ok).toBe(false);
  });

  it('renders native species without agent-written HTML', async () => {
    const { buildSpeciesHtml, isSpeciesStyleId, SPECIES_STYLE_IDS } = await import('../mcp/species');
    expect(SPECIES_STYLE_IDS).toContain('comment_reply');
    expect(isSpeciesStyleId('bold')).toBe(false);
    for (const id of SPECIES_STYLE_IDS) {
      const html = buildSpeciesHtml(id, 'Mira esto <b>');
      expect(html).toContain('Mira esto &lt;b&gt;');
      expect(html).not.toMatch(/<script/i);
    }
    expect(buildSpeciesHtml('hand_arrow', '')).toContain('<svg');

    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Species Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };
    const res = await instance.mcpExecutor.execute(
      'place_graphic_or_hook',
      { text: 'Resultado en 10 minutos', styleId: 'comment_reply' },
      ctx,
    );
    expect(res.ok).toBe(true);
    const doc = await instance.docs.ensureDocument(project.id);
    const gfx = doc.timeline.tracks.find((t) => t.role === 'graphics');
    const block = (gfx!.clips[0] as unknown as { block: Record<string, unknown> }).block;
    expect(String(block.html)).toContain('Responder al comentario');
    expect(String(block.html)).toContain('Resultado en 10 minutos');
  });

  it('attaches brand clips into the project as delivered clips', async () => {
    const { writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const brand = await instance.store.createBrand({
      name: 'Higgsfield',
      kind: 'app',
      colors: [],
      fonts: [],
      notes: '',
      assets: [],
    });
    const srcName = `${brand.id}_tut1.mp4`;
    await writeFile(join(instance.store.brandsAssetsDir, srcName), new Uint8Array([1, 2, 3, 4]));
    await instance.store.addBrandAsset(brand.id, {
      id: 'tut1',
      kind: 'video',
      role: 'reference',
      label: 'Tutorial WF1',
      filePath: `brands/assets/${srcName}`,
      durationSec: 12,
    } as never);

    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Brand Clips Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const patchRes = await instance.app.request(`/api/projects/${project.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandId: brand.id }),
    });
    expect(patchRes.status).toBe(200);
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };

    // The agent sees brand clips in context.
    const pctx = await instance.mcpExecutor.execute('get_project_context', {}, ctx);
    expect(pctx.ok).toBe(true);
    expect((pctx.data as { brandKit: { assets: unknown[] } }).brandKit.assets).toHaveLength(1);

    // Attach copies the file into the project as a delivered clip.
    const res = await instance.mcpExecutor.execute(
      'attach_brand_asset',
      { brandAssetId: 'tut1' },
      ctx,
    );
    expect(res.ok).toBe(true);
    const data = res.data as { attachmentId: string; kind: string };
    expect(data.kind).toBe('video');
    const meta = await instance.store.getProjectMeta(project.id);
    const att = meta!.brief.attachments.find((a) => a.id === data.attachmentId);
    expect(att?.role).toBe('delivered_clip');
    expect(att?.filePath).toMatch(/^media\//);
    expect(att?.label).toBe('Tutorial WF1');

    const bad = await instance.mcpExecutor.execute(
      'attach_brand_asset',
      { brandAssetId: 'nope' },
      ctx,
    );
    expect(bad.ok).toBe(false);
  });

  it('inspects reference images as pixels, not just metadata', async () => {
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { resolveFfmpegBin } = await import('../providers/ffmpeg-bin');
    const execFileAsync = promisify(execFile);

    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Inspect Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const mediaDir = instance.store.projectMediaDir(project.id);
    // Real JPEG via ffmpeg (verifies the downscale path too).
    await execFileAsync(resolveFfmpegBin(), [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=800x600:rate=1:duration=1',
      '-frames:v', '1', join(mediaDir, 'ref.jpg'),
    ]);
    await instance.store.addAttachment(project.id, {
      id: 'ref1',
      kind: 'image',
      role: 'reference',
      label: 'Poster amarillo',
      filePath: 'media/ref.jpg',
    } as never);
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };

    const res = await instance.mcpExecutor.execute(
      'inspect_reference',
      { attachmentId: 'ref1' },
      ctx,
    );
    expect(res.ok).toBe(true);
    expect(res.image?.mimeType).toBe('image/jpeg');
    expect(res.image!.data.length).toBeGreaterThan(1000);
    const raw = Buffer.from(res.image!.data, 'base64');
    expect(raw.slice(0, 2).toString('hex')).toBe('ffd8');
    const roundtrip = await readFile(join(mediaDir, 'ref.jpg'));
    expect(roundtrip.length).toBeGreaterThan(0);

    const bad = await instance.mcpExecutor.execute(
      'inspect_reference',
      { attachmentId: 'missing' },
      ctx,
    );
    expect(bad.ok).toBe(false);
  });

  it('auto-slots simultaneous graphics and clamps captions on screen', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Slot Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };

    // Three simultaneous graphics without y land on three distinct slots.
    const ys: unknown[] = [];
    for (const text of ['A', 'B', 'C']) {
      const r = await instance.mcpExecutor.execute(
        'place_graphic_or_hook',
        { text, startSec: 0, durationSec: 5, styleId: 'bold' },
        ctx,
      );
      expect(r.ok).toBe(true);
      ys.push((r.data as { y: number; slotAuto: boolean }).y);
      expect((r.data as { slotAuto: boolean }).slotAuto).toBe(true);
    }
    expect(new Set(ys).size).toBe(3);
    for (const y of ys as number[]) expect([-32, -14, 4]).toContain(y);

    // Explicit y wins, but stacking warns.
    const stacked = await instance.mcpExecutor.execute(
      'place_graphic_or_hook',
      { text: 'D', startSec: 1, durationSec: 2, styleId: 'bold', y: -32 },
      ctx,
    );
    expect(stacked.ok).toBe(true);
    expect((stacked.data as { y: number }).y).toBe(-32);
    expect((stacked.data as { overlapWarning?: string }).overlapWarning).toMatch(/overlap/i);

    // Captions can never leave the frame, even at y=27.
    const sc = await instance.mcpExecutor.execute(
      'set_captions',
      { enabled: true, y: 27 },
      ctx,
    );
    expect(sc.ok).toBe(true);
    const doc = await instance.docs.ensureDocument(project.id);
    const cy = (doc.appearance.captionStyle as unknown as { y?: number } | undefined)?.y;
    expect(cy).toBeLessThanOrEqual(8);
  });

  it('reports orphaned running jobs as interrupted instead of pretending completion', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Interrupted Job Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const { writeFile } = await import('node:fs/promises');
    // Simulate a job file left behind by a dead server process.
    const store = instance.store as unknown as { rootDir: string };
    await writeFile(
      `${store.rootDir}/script-jobs.json`,
      JSON.stringify({
        [project.id]: {
          jobId: 'job_orphan',
          projectId: project.id,
          turnId: 'turn_orphan',
          mode: 'draft_edit',
          status: 'running',
          startedAt: Date.now(),
        },
      }),
    );
    const jobRes = await instance.app.request(`/api/projects/${project.id}/script/job`);
    expect(jobRes.status).toBe(200);
    const body = (await jobRes.json()) as { job: { status: string } | null };
    expect(body.job?.status).toBe('interrupted');
  });

  it('flags bare assemblies and clears full drafts in coverage gaps', async () => {
    const { draftEditCoverageGaps } = await import('../engine/document-service');
    const bare = {
      timeline: {
        tracks: [
          { role: 'primaryNarrative', clips: [{ kind: 'narrative', enabled: true, properties: {} }] },
        ],
        transitions: [],
      },
    };
    const bareGaps = draftEditCoverageGaps(bare as never);
    expect(bareGaps.length).toBe(4);
    const full = {
      assets: {},
      timeline: {
        tracks: [
          {
            role: 'primaryNarrative',
            clips: [{ kind: 'narrative', enabled: true, properties: { layoutMode: 'text_behind' } }],
          },
          { role: 'broll', clips: [{ kind: 'media', enabled: true }] },
          { role: 'music', clips: [{ kind: 'audio', enabled: true, durationFrames: 900 }] },
          {
            role: 'graphics',
            clips: [{ kind: 'graphic', enabled: true, block: { text: 'hola' } }],
          },
          { role: 'captions', clips: [{ kind: 'caption', enabled: true }] },
        ],
        transitions: [
          { id: 't1', atSec: 1, durationSec: 0.3, effect: 'whip_pan' },
          { id: 't2', atSec: 5, durationSec: 0.3, effect: 'flash' },
        ],
      },
    };
    expect(draftEditCoverageGaps(full as never)).toEqual([]);

    // Species preset boxed cards are banned, and uncovered audio-only voiceover scenes are flagged.
    const withBannedSpecies = {
      assets: {
        vo_1: { kind: 'audio' },
      },
      timeline: {
        tracks: [
          {
            role: 'primaryNarrative',
            clips: [{ kind: 'narrative', assetId: 'vo_1', startFrame: 0, durationFrames: 120, enabled: true, properties: { layoutMode: 'fullscreen' } }],
          },
          { role: 'music', clips: [{ kind: 'audio', enabled: true, durationFrames: 900 }] },
          {
            role: 'graphics',
            clips: [{ kind: 'graphic', enabled: true, block: { text: 'hola', species: 'editorial_badge' } }],
          },
          { role: 'captions', clips: [{ kind: 'caption', enabled: true }] },
        ],
        transitions: [
          { id: 't1', atSec: 1, durationSec: 0.3, effect: 'whip_pan' },
          { id: 't2', atSec: 5, durationSec: 0.3, effect: 'flash' },
        ],
      },
    };
    const gaps = draftEditCoverageGaps(withBannedSpecies as never);
    expect(gaps.some((g) => g.includes('boxed text-card presets are banned'))).toBe(true);
    expect(gaps.some((g) => g.includes('voiceover scene(s) have no visual clip'))).toBe(true);
    // A black card filler with no library composition over it is dead air.
    const bareCard = {
      assets: {},
      canvas: { fps: 30 },
      timeline: {
        tracks: [
          {
            role: 'primaryNarrative',
            clips: [
              { kind: 'narrative', enabled: true, assetId: '__card_bg', startFrame: 0, durationFrames: 90, properties: {} },
            ],
          },
        ],
        transitions: [],
      },
    };
    expect(
      draftEditCoverageGaps(bareCard as never, { hasImageRefs: false }).some((g) =>
        g.includes('designed card'),
      ),
    ).toBe(true);
    const coveredCard = JSON.parse(JSON.stringify(bareCard)) as typeof bareCard;
    (coveredCard.timeline.tracks as unknown[]).push({
      role: 'graphics',
      clips: [
        { kind: 'graphic', enabled: true, startFrame: 0, durationFrames: 90, block: { libraryItemId: 'lib_1' } },
      ],
    });
    expect(
      draftEditCoverageGaps(coveredCard as never, { hasImageRefs: false }).some((g) =>
        g.includes('designed card'),
      ),
    ).toBe(false);
  });

  it('places saved library elements onto the timeline', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Library Place Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const item = await instance.store.createLibraryItem({
      name: 'Test sticker',
      category: 'hook',
      style: 'Editorial',
      tags: ['test'],
      source: 'ai',
      approved: true,
      durationSec: 2.5,
      element: {
        seedId: 'seed1',
        innerHtml: '<div class="sticker">{{msg}}</div>',
        timelineBody: 'tl.from("div",{opacity:0,duration:0.3},0);',
        label: 'Test sticker',
        params: [{ key: 'msg', label: 'Mensaje', defaultValue: 'HOLA' }],
      },
    });
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };
    const res = await instance.mcpExecutor.execute(
      'place_library_element',
      { libraryItemId: item.id, startSec: 2, params: { msg: 'HOLA' } },
      ctx,
    );
    expect(res.ok).toBe(true);
    const doc = await instance.docs.ensureDocument(project.id);
    const gfx = doc.timeline.tracks.find((t) => t.role === 'graphics');
    const clips = (gfx!.clips ?? []) as Array<{ block?: { html?: unknown } }>;
    expect(clips.some((c) => String(c.block?.html ?? '').includes('HOLA'))).toBe(true);

    await expect(
      instance.mcpExecutor.execute('place_library_element', { libraryItemId: 'missing', startSec: 0 }, ctx),
    ).rejects.toThrow(/not found/i);
  });

  it('replaces a text graphic with a library element inheriting its timing', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Library Replace Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const item = await instance.store.createLibraryItem({
      name: 'Test comp',
      category: 'hook',
      tags: ['test'],
      source: 'ai',
      approved: true,
      element: { seedId: 'seed2', innerHtml: '<div>COMP</div>', timelineBody: 'tl.from("div",{opacity:0,duration:0.3},0);', label: 'Test comp' },
    });
    const ctx = { projectId: project.id, turnId: 'turn_test2', undoGroupId: 'undo_test2' };
    const placed = await instance.mcpExecutor.execute(
      'place_graphic_or_hook',
      { text: 'viejo', startSec: 4, durationSec: 2.5 },
      ctx,
    );
    expect(placed.ok).toBe(true);
    let doc = await instance.docs.ensureDocument(project.id);
    let gfx = doc.timeline.tracks.find((t) => t.role === 'graphics')!.clips;
    const oldId = (gfx.find((c) => c.kind === 'graphic') as { id: string }).id;
    const rep = await instance.mcpExecutor.execute(
      'place_library_element',
      { libraryItemId: item.id, startSec: 0, replaceClipId: oldId },
      ctx,
    );
    expect(rep.ok).toBe(true);
    doc = await instance.docs.ensureDocument(project.id);
    gfx = doc.timeline.tracks.find((t) => t.role === 'graphics')!.clips;
    const graphics = gfx.filter((c) => c.kind === 'graphic') as Array<{
      id: string;
      startFrame: number;
      durationFrames: number;
      block: { libraryItemId?: string; timelineBody?: string };
    }>;
    expect(graphics.length).toBe(1);
    expect(graphics[0]!.block.libraryItemId).toBe(item.id);
    expect(graphics[0]!.block.timelineBody).toContain('tl.from');
    // Timing inherited from the replaced clip (4s @60fps, 2.5s long), not startSec: 0.
    expect(graphics[0]!.startFrame).toBe(240);
    expect(graphics[0]!.durationFrames).toBe(150);

    const lot = await instance.store.createLibraryItem({
      name: 'Star sticker',
      category: 'hook',
      tags: ['lottie'],
      source: 'ai',
      approved: true,
      element: { seedId: 'lot1', innerHtml: '', timelineBody: '', label: 'Star', lottieJson: '{"v":"5.6.5"}' },
    });
    const lotRes = await instance.mcpExecutor.execute(
      'place_library_element',
      { libraryItemId: lot.id, startSec: 1 },
      ctx,
    );
    expect(lotRes.ok).toBe(true);
    doc = await instance.docs.ensureDocument(project.id);
    const lotClips = doc.timeline.tracks.find((t) => t.role === 'graphics')!.clips.filter(
      (c) => c.kind === 'graphic',
    ) as Array<{ block: { lottieJson?: string } }>;
    expect(lotClips.some((c) => c.block.lottieJson === '{"v":"5.6.5"}')).toBe(true);
  });

  it('unhides tracks and flags hidden tracks with clips as gaps', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Visibility Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const ctx = { projectId: project.id, turnId: 'turn_vis', undoGroupId: 'undo_vis' };
    await instance.mcpExecutor.execute(
      'place_graphic_or_hook',
      { text: 'hola', startSec: 0 },
      ctx,
    );
    const hide = await instance.mcpExecutor.execute(
      'toggle_track_visibility',
      { trackId: 'track_graphics', hidden: true },
      ctx,
    );
    expect(hide.ok).toBe(true);
    const { draftEditCoverageGaps } = await import('../engine/document-service');
    const hiddenDoc = await instance.docs.ensureDocument(project.id);
    expect(
      draftEditCoverageGaps(hiddenDoc as never).some((g) => g.includes('HIDDEN')),
    ).toBe(true);
    const show = await instance.mcpExecutor.execute(
      'toggle_track_visibility',
      { trackId: 'track_graphics', hidden: false },
      ctx,
    );
    expect(show.ok).toBe(true);
    const shownDoc = await instance.docs.ensureDocument(project.id);
    expect(
      draftEditCoverageGaps(shownDoc as never).some((g) => g.includes('HIDDEN')),
    ).toBe(false);
  });

  it('renders element previews to PNG for agent self-review', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Preview Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const ctx = { projectId: project.id, turnId: 'turn_prev', undoGroupId: 'undo_prev' };
    const res = await instance.mcpExecutor.execute(
      'preview_element',
      { html: '<div style="color:#fff">HOLA</div>', label: 'test' },
      ctx,
    );
    expect(res.ok).toBe(true);
    const data = res.data as { attachmentId: string };
    expect(data.attachmentId).toMatch(/^pv_/);
    const meta = await instance.store.getProjectMeta(project.id);
    const att = meta!.brief.attachments.find((a) => a.id === data.attachmentId);
    expect(att?.kind).toBe('image');
    expect(att?.role).toBe('reference');
  }, 60000);

  it('cuts out photo backgrounds into transparent PNG attachments', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Cutout Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    const ctx = { projectId: project.id, turnId: 'turn_cut', undoGroupId: 'undo_cut' };
    const bad = await instance.mcpExecutor.execute('make_cutout', { attachmentId: 'nope' }, ctx);
    expect(bad.ok).toBe(false);
  }, 60000);

  it('assembles voice-over and graphic-card scenes structurally', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'VO Card Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };
    await instance.store.addAttachment(project.id, {
      id: 'demo1',
      kind: 'video',
      role: 'delivered_clip',
      label: 'Demo 1',
      filePath: 'media/demo1.mp4',
      durationSec: 10,
    } as never);
    const meta = (await instance.store.getProjectMeta(project.id))!;
    meta.scenes = [
      {
        id: 'sc_vo',
        order: 0,
        title: 'VO demo',
        targetDurationSec: 6,
        requiresRecording: true,
        spokenText: 'Mira este demo por favor',
        recordingHint: '',
        layout: 'fullscreen',
        cutoutEnabled: false,
        captionsEnabled: true,
        deliveredClipIds: ['demo1'],
        takes: [
          {
            id: 'take1',
            assetId: 'take_vo1',
            filePath: 'media/take_vo1.mp4',
            durationSec: 5,
            selected: true,
            transcriptStatus: 'none',
          },
        ],
        voiceover: true,
        graphicCard: false,
      },
      {
        id: 'sc_card',
        order: 1,
        title: 'Tarjeta',
        targetDurationSec: 3,
        requiresRecording: false,
        spokenText: 'Pausa para mirar',
        recordingHint: '',
        layout: 'fullscreen',
        cutoutEnabled: false,
        captionsEnabled: true,
        deliveredClipIds: [],
        takes: [],
        voiceover: false,
        graphicCard: true,
        hook: { text: 'MIRA ESTO', layer: 'front', styleId: 'bold' },
      },
    ] as never;
    await instance.store.saveProjectMeta(meta);
    const ctx = { projectId: project.id, turnId: 'turn_test', undoGroupId: 'undo_test' };
    const res = await instance.mcpExecutor.execute(
      'assemble_draft_from_scenes',
      { removeSilences: false },
      ctx,
    );
    expect(res.ok).toBe(true);

    const doc = await instance.docs.ensureDocument(project.id);
    const byId = new Map(
      doc.timeline.tracks.flatMap((t) => t.clips.map((c) => [c.id, c] as const)),
    );
    // VO: delivered visuals muted + take voice on the audio track.
    const voMain = byId.get('clip_sc_vo_main') as unknown as {
      assetId: string;
      properties: Record<string, unknown>;
    };
    expect(voMain.assetId).toBe('demo1');
    expect(voMain.properties.audioMuted).toBe(true);
    const voAudio = byId.get('clip_sc_vo_vo') as unknown as {
      assetId: string;
      properties: Record<string, unknown>;
    };
    expect(voAudio.assetId).toBe('take_vo1');
    expect(voAudio.properties.volumeDb).toBe(0);
    // Card: filler clip keeps timing + hook graphic placed.
    const cardMain = byId.get('clip_sc_card_main') as unknown as { assetId: string };
    expect(cardMain.assetId).toBe('__card_bg');
    const hook = byId.get('clip_sc_card_hook') as unknown as {
      block: { text: string };
    };
    expect(hook.block.text).toBe('MIRA ESTO');
    // Captions exist on both scenes (fallback pacing without Whisper).
    const caps = doc.timeline.tracks
      .filter((t) => t.role === 'managedCaptions')
      .flatMap((t) => t.clips);
    expect(caps.length).toBeGreaterThanOrEqual(2);
  });

  it('tracks per-turn tool usage and warns on repeat assembles', async () => {
    const { recordTurnToolCall, countTurnTool, takeTurnTools } = await import(
      '../mcp/tool-handlers'
    );
    const tid = `turn_test_${Date.now()}`;
    expect(countTurnTool(tid, 'get_project_context')).toBe(0);
    recordTurnToolCall(tid, 'get_project_context');
    recordTurnToolCall(tid, 'assemble_draft_from_scenes');
    recordTurnToolCall(tid, 'assemble_draft_from_scenes');
    expect(countTurnTool(tid, 'assemble_draft_from_scenes')).toBe(2);
    const used = takeTurnTools(tid);
    expect(used.has('assemble_draft_from_scenes')).toBe(true);
    expect(used.has('get_project_context')).toBe(true);
    // Consumed once: second take is empty.
    expect(takeTurnTools(tid).size).toBe(0);
  });

  it('executes MCP library & transition tools directly via KoraMcpToolExecutor', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'MCP Direct Test' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };

    const saveHook = await instance.mcpExecutor.execute(
      'save_hook_to_library',
      {
        name: 'Título Pop',
        style: 'Pop',
        brand: 'Higgsfield',
        label: 'MIRA ESTO',
        innerHtml: '<div class="pill">MIRA ESTO</div>',
        timelineBody: 'tl.from(".pill",{scale:0.8,opacity:0,duration:0.3},0);',
      },
      { projectId: project.id },
    );
    expect(saveHook.ok).toBe(true);
    const savedId = (saveHook.data as { item: { id: string } }).item.id;

    // Unapproved hooks are hidden from AI search_library until explicitly approved
    const searchPending = await instance.mcpExecutor.execute(
      'search_library',
      { q: 'titulo', category: 'hook', source: 'ai' },
      { projectId: project.id },
    );
    expect(searchPending.ok).toBe(true);
    expect((searchPending.data as { items: unknown[] }).items).toHaveLength(0);

    await instance.store.updateLibraryItem(savedId, { approved: true });
    const search = await instance.mcpExecutor.execute(
      'search_library',
      { q: 'titulo', category: 'hook', source: 'ai' },
      { projectId: project.id },
    );
    expect(search.ok).toBe(true);
    expect((search.data as { items: unknown[] }).items).toHaveLength(1);

    const tr = await instance.mcpExecutor.execute(
      'add_transition',
      { atSec: 3, effect: 'dissolve', durationSec: 0.4 },
      { projectId: project.id },
    );
    expect(tr.ok).toBe(true);

    const state = await instance.mcpExecutor.execute('get_timeline_state', {}, { projectId: project.id });
    expect(state.ok).toBe(true);

    const blind = await instance.mcpExecutor.execute(
      'save_hook_to_library',
      { name: 'Blind', innerHtml: '<div>x</div>', timelineBody: 'tl.from("div",{opacity:0,duration:0.3},0);' },
      { projectId: project.id, turnId: 'turn_blind', undoGroupId: 'undo_blind' },
    );
    expect(blind.ok).toBe(false);
    expect((state.data as { width: number; height: number }).height).toBe(1920);
  });
});
