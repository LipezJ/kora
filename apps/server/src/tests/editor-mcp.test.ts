import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EditorDocumentV2 } from '@pireel/studio-engine/editor-document/types';
import type { WsEvent } from '@kora/shared';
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

    // 2. Generate script via agent MCP tools
    const genRes = await instance.app.request(`/api/projects/${project.id}/script/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(genRes.status).toBe(200);
    const { scenes } = (await genRes.json()) as {
      scenes: Array<{ id: string; title: string; requiresRecording: boolean; layout: string }>;
    };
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
    expect((state.data as { width: number; height: number }).height).toBe(1920);
  });
});
