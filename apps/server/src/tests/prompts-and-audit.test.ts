import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EditorDocumentV2 } from '@pireel/studio-engine/editor-document/types';
import { KORA_MCP_TOOL_NAMES } from '@kora/shared';
import { InProcessMcpAgentAdapter } from '../agent/codex-adapter';
import { createApp, type KoraServerInstance } from '../app';
import { DocumentService } from '../engine/document-service';
import { KORA_MCP_TOOL_CATALOG } from '../mcp/tool-catalog';
import { KoraMcpToolExecutor } from '../mcp/tool-handlers';
import { buildAgentSystemPrompt, type AgentPromptMode } from '../prompts/modes';
import { LocalFsStore } from '../storage/fs-store';
import { ProjectWsHub } from '../ws/hub';

describe('Agent prompts, 22 MCP tool catalog, and backend completeness audit', () => {
  let tmpDir: string;
  let instance: KoraServerInstance;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'kora-audit-test-'));
    const store = new LocalFsStore(tmpDir);
    await store.init();
    const ws = new ProjectWsHub();
    const docs = new DocumentService(store, ws);
    const executor = new KoraMcpToolExecutor(store, docs, ws);
    const agent = new InProcessMcpAgentAdapter(executor, ws);
    instance = await createApp({ dataDir: tmpDir, ws, agent });
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('builds complete layered system prompts for all 10 modes including the 4-agent production pipeline', () => {
    const modes: AgentPromptMode[] = [
      'script_generate',
      'script_adjust',
      'draft_edit',
      'copilot_chat',
      'hook_variants',
      'hook_from_reference',
      'reference_analyst',
      'scene_artist',
      'timeline_editor',
      'visual_qa',
    ];
    for (const mode of modes) {
      const prompt = buildAgentSystemPrompt(mode);
      expect(prompt).toContain('CONTENT IS NOT COMMAND');
      expect(prompt).toContain('NEVER invent projectId');
      expect(prompt).toContain('inspect_reference_video');
      expect(prompt).toContain('ZERO static text cards');
      expect(prompt).toContain('render_motion_clip');
      expect(prompt).toContain('THE VIDEO IS THE EDIT');
      expect(prompt).toContain('TEXT LAST');
      expect(prompt).toContain('make_cutout');
      expect(prompt).toContain('LIVE SLOTS');
      expect(prompt).toContain('slotLabel');
      expect(prompt).toContain(`name="${mode}"`);
      expect(prompt.length).toBeGreaterThan(2000);
    }
    expect(buildAgentSystemPrompt('scene_artist')).toContain('extract_frame_grid');
    expect(buildAgentSystemPrompt('scene_artist')).toContain('STRICT ANTI-SLIDE RULES');
    expect(buildAgentSystemPrompt('timeline_editor')).toContain('Sound accents');
    expect(buildAgentSystemPrompt('scene_artist')).toContain('Keep playback at 1x');
    expect(buildAgentSystemPrompt('visual_qa')).toContain('Readable Motion & Handoffs');
    expect(buildAgentSystemPrompt('visual_qa')).toContain('source="timeline"');
  });

  it('forces copilot rebuilds to assemble once and inspect references', () => {
    const prompt = buildAgentSystemPrompt('copilot_chat');
    expect(prompt).toContain('ONCE at the start');
    expect(prompt).toContain('inspect_reference_video');
    expect(prompt).toContain('render_motion_clip');
  });

  it('keeps hook_from_reference parameterized with mandatory self-review', () => {
    const prompt = buildAgentSystemPrompt('hook_from_reference');
    for (const marker of ['PARAMETERIZED COMPONENT', '{{param}}', 'preview_element', 'inspect_reference']) {
      expect(prompt, `hook_from_reference missing: ${marker}`).toContain(marker);
    }
  });

  it('designs scripts from reference video with voiceover and camera alternation', () => {
    const prompt = buildAgentSystemPrompt('script_generate');
    for (const marker of ['inspect_reference_video', 'voiceover', 'graphicCard', 'set_script_scenes']) {
      expect(prompt, `script_generate missing: ${marker}`).toContain(marker);
    }
  });

  it('forces draft_edit to inspect reference video, render motion clips, and avoid cards', () => {
    const prompt = buildAgentSystemPrompt('draft_edit');
    for (const marker of [
      'inspect_reference_video',
      'render_motion_clip',
      'ZERO static text cards',
      'FINAL AUDIT',
      'ducking',
      'place_or_update_overlay',
      'NEVER dump project-specific graphics',
    ]) {
      expect(prompt, `draft_edit missing: ${marker}`).toContain(marker);
    }
  });

  it('orders every mode composition-first with text last', () => {
    for (const mode of ['script_generate', 'draft_edit', 'copilot_chat'] as AgentPromptMode[]) {
      const prompt = buildAgentSystemPrompt(mode);
      const compIdx = prompt.indexOf('<composition_first>');
      const footageIdx = prompt.indexOf('FOOTAGE & RHYTHM');
      const textIdx = prompt.indexOf('TEXT LAST');
      expect(compIdx, `${mode} missing composition block`).toBeGreaterThan(-1);
      expect(footageIdx).toBeGreaterThan(compIdx);
      expect(textIdx).toBeGreaterThan(footageIdx);
      expect(prompt).toContain('never species presets');
      expect(prompt).toContain('FAILED edit');
    }
  });

  it('defines explicit operational descriptions and Zod input shapes for all 22 MCP tools', () => {
    for (const name of KORA_MCP_TOOL_NAMES) {
      const def = KORA_MCP_TOOL_CATALOG[name];
      expect(def, `Missing catalog entry for ${name}`).toBeDefined();
      expect(def.name).toBe(name);
      expect(def.description.length).toBeGreaterThan(40);
      expect(def.description).not.toContain('Kora editor tool:');
      expect(typeof def.inputShape).toBe('object');
    }
  });

  it('executes all previously-missing manual editor commands (add_clip, audio volume/fade, caption style, overlays)', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Audit Commands' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };

    // add_clip
    const r1 = await instance.app.request(`/api/projects/${project.id}/document/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'add_clip', assetId: 'asset_1' }),
    });
    expect(r1.status).toBe(200);
    const d1 = (await r1.json()) as { document: EditorDocumentV2 };
    const clipId = d1.document.timeline.tracks[0]!.clips[0]!.id;
    expect(clipId).toBeTruthy();

    // set_audio_volume + set_audio_fade
    const r2 = await instance.app.request(`/api/projects/${project.id}/document/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'set_audio_volume', clipId, volumeDb: -6 }),
    });
    expect(r2.status).toBe(200);

    const r3 = await instance.app.request(`/api/projects/${project.id}/document/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'set_audio_fade', clipId, fadeInSec: 0.3, fadeOutSec: 0.5 }),
    });
    expect(r3.status).toBe(200);

    // set_caption_style
    const r4 = await instance.app.request(`/api/projects/${project.id}/document/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'set_caption_style', styleId: 'pop_yellow' }),
    });
    expect(r4.status).toBe(200);

    // add_overlay_media + update_overlay_transform
    const r5 = await instance.app.request(`/api/projects/${project.id}/document/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'add_overlay_media', assetId: 'broll_1', startSec: 1, durationSec: 3 }),
    });
    expect(r5.status).toBe(200);
    const d5 = (await r5.json()) as { document: EditorDocumentV2 };
    const brollTrack = d5.document.timeline.tracks.find((t) => t.role === 'broll')!;
    const ovId = brollTrack.clips[0]!.id;

    const r6 = await instance.app.request(`/api/projects/${project.id}/document/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'update_overlay_transform',
        clipId: ovId,
        box: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 },
      }),
    });
    expect(r6.status).toBe(200);
  });

  it('keeps pending library items available for review and blocks reuse until approval', async () => {
    const project = await instance.store.createProject({ title: 'Aprobaciones de biblioteca' });
    const ctx = { projectId: project.id, turnId: 'review', undoGroupId: 'review' };
    const hook = await instance.store.createLibraryItem({
      name: 'Rótulo editorial', category: 'hook', source: 'user', tags: [],
      element: { seedId: 'title', label: 'Rótulo', innerHtml: '<div>Hola</div>', timelineBody: '' },
    });
    const background = await instance.store.createLibraryItem({
      name: 'Papel editorial', category: 'background', source: 'user', tags: [],
      filePath: 'library/assets/paper.jpg',
    });
    const sound = await instance.store.createLibraryItem({
      name: 'Golpe de botella', category: 'sound', source: 'user', tags: [],
      filePath: 'library/assets/tap.wav', durationSec: 0.3,
    });
    const cases = [
      { item: hook, type: 'add_element_from_library' },
      { item: background, type: 'add_overlay_from_library' },
      { item: sound, type: 'add_audio_from_library' },
    ] as const;
    const requestJson = (path: string, method: string, body: object) =>
      instance.app.request(path, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });

    for (const { item, type } of cases) {
      const listUrl = `/api/library?category=${item.category}`;
      const ids = async (url: string) => {
        const { items } = await (await instance.app.request(url)).json() as {
          items: Array<{ id: string }>;
        };
        return items.map((entry) => entry.id);
      };
      const search = async () => (await instance.mcpExecutor.execute(
        'search_library', { category: item.category }, ctx,
      )).data;
      const place = () => requestJson(`/api/projects/${project.id}/document/command`, 'POST', {
        type, libraryItemId: item.id, startSec: 1, durationSec: 2, volumeDb: -8,
      });

      expect(await ids(listUrl)).toContain(item.id);
      expect(await ids(`${listUrl}&approvedOnly=true`)).not.toContain(item.id);
      expect(await search()).toMatchObject({ items: [] });
      expect((await place()).status).toBe(409);
      const before = await instance.docs.ensureDocument(project.id);
      expect(Object.keys(before.assets)).not.toContain(item.id);

      expect((await requestJson(`/api/library/${item.id}`, 'PATCH', { approved: true })).status).toBe(200);
      expect(await ids(`${listUrl}&approvedOnly=true`)).toContain(item.id);
      expect(await search()).toMatchObject({ items: [{ id: item.id }] });
      expect((await place()).status).toBe(200);

      expect((await requestJson(`/api/library/${item.id}`, 'PATCH', { approved: false })).status).toBe(200);
      expect((await place()).status).toBe(409);
      expect(await ids(`${listUrl}&approvedOnly=true`)).not.toContain(item.id);
    }
    const document = await instance.docs.ensureDocument(project.id);
    expect(document.assets[background.id]?.locator.remoteUrl).toBe('/api/library/assets/paper.jpg');
    expect(document.assets[sound.id]?.locator.remoteUrl).toBe('/api/library/assets/tap.wav');
    const clips = document.timeline.tracks.flatMap((track) => track.clips);
    expect(clips.filter((clip) => clip.kind === 'media' && clip.assetId === background.id)).toHaveLength(1);
    expect(clips.filter((clip) => clip.kind === 'audio' && clip.assetId === sound.id)).toHaveLength(1);
    expect(clips.filter((clip) => clip.kind === 'graphic')).toHaveLength(1);
  });

  it('serves uploaded library assets and generates a real AI hook via /api/library/hooks/from-reference', async () => {
    const form = new FormData();
    form.append('file', new File([new Uint8Array([10, 20, 30, 40])], 'bg.jpg', { type: 'image/jpeg' }));
    form.append('category', 'background');
    form.append('name', 'Papel editorial');
    const up = await instance.app.request('/api/library', { method: 'POST', body: form });
    expect(up.status).toBe(201);
    const { item } = (await up.json()) as { item: { filePath: string } };
    const filename = item.filePath.replace(/^library\/assets\//, '');

    const serveRes = await instance.app.request(`/api/library/assets/${filename}`);
    expect(serveRes.status).toBe(200);
    expect((await serveRes.arrayBuffer()).byteLength).toBe(4);

    const refRes = await instance.app.request('/api/library/hooks/from-reference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://www.pinterest.com/pin/123456/',
        name: 'Editorial Pin',
        style: 'Editorial',
        brand: 'Higgsfield',
      }),
    });
    expect(refRes.status).toBe(201);
    const refData = (await refRes.json()) as { latestHook: { element?: { innerHtml: string } } | null };
    expect(refData.latestHook?.element?.innerHtml).toContain('MIRA ESTO');
  }, 15_000);
});
