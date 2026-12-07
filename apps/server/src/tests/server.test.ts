import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WsEvent } from '@kora/shared';
import { createApp, type KoraServerInstance } from '../app';
import type { AsrProvider } from '../providers/asr-groq';

const mockAsr: AsrProvider = {
  async transcribe() {
    return {
      text: 'Hice esto en diez minutos sin cámara',
      words: [
        { word: 'Hice', startSec: 0.1, endSec: 0.35 },
        { word: 'esto', startSec: 0.36, endSec: 0.6 },
        { word: 'sin', startSec: 1.2, endSec: 1.45 },
        { word: 'cámara', startSec: 1.46, endSec: 1.9 },
      ],
    };
  },
};

describe('@kora/server core REST + WS + storage', () => {
  let tmpDir: string;
  let instance: KoraServerInstance;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'kora-server-test-'));
    instance = await createApp({ dataDir: tmpDir, asr: mockAsr });
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('handles full Project + Brief + Attachments lifecycle (video, link, label edit)', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Higgsfield · Showcase',
        brand: 'Higgsfield',
        brief: {
          kind: 'app',
          text: 'Mostrar 3 resultados de Higgsfield y mi reacción honesta.',
          targetDurationSec: 45,
          formatTags: ['showcase', 'review', 'tutorial'],
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const { project } = (await createRes.json()) as { project: { id: string } };

    // Upload a delivered clip
    const form = new FormData();
    form.append('file', new File([new Uint8Array([0, 1, 2, 3])], 'historia.mp4', { type: 'video/mp4' }));
    form.append('role', 'delivered_clip');
    form.append('label', 'Historia');
    const upRes = await instance.app.request(`/api/projects/${project.id}/attachments`, {
      method: 'POST',
      body: form,
    });
    expect(upRes.status).toBe(201);
    const { attachment } = (await upRes.json()) as { attachment: { id: string; label: string; filePath: string } };
    expect(attachment.label).toBe('Historia');

    // Add a reference link
    const linkRes = await instance.app.request(`/api/projects/${project.id}/attachments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'link',
        role: 'reference',
        label: 'Reel de referencia',
        url: 'https://www.instagram.com/reel/example/',
      }),
    });
    expect(linkRes.status).toBe(201);

    // Rename attachment label
    const patchAtt = await instance.app.request(
      `/api/projects/${project.id}/attachments/${attachment.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Showcase principal' }),
      },
    );
    expect(patchAtt.status).toBe(200);
    const patched = (await patchAtt.json()) as { attachment: { label: string } };
    expect(patched.attachment.label).toBe('Showcase principal');

    // Serve uploaded media file
    const mediaFilename = attachment.filePath.replace(/^media\//, '');
    const mediaRes = await instance.app.request(`/api/projects/${project.id}/media/${mediaFilename}`);
    expect(mediaRes.status).toBe(200);
    expect((await mediaRes.arrayBuffer()).byteLength).toBe(4);

    // List projects with search
    const listRes = await instance.app.request('/api/projects?q=higgsfield');
    expect(listRes.status).toBe(200);
    const { projects } = (await listRes.json()) as { projects: Array<{ id: string; deliveredClipCount: number }> };
    expect(projects).toHaveLength(1);
    expect(projects[0]!.deliveredClipCount).toBe(1);
  });

  it('returns the original creation date for projects in a legacy index', async () => {
    const project = await instance.store.createProject({ title: 'Proyecto antiguo' });
    project.createdAt = '2025-01-01T00:00:00.000Z';
    await instance.store.saveProjectMeta(project);

    // Old index entries omit createdAt even though project metadata has it.
    await writeFile(join(tmpDir, 'index.json'), JSON.stringify([
      { id: project.id, title: project.title, status: project.status, updatedAt: project.updatedAt },
    ]));

    const response = await instance.app.request('/api/projects');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      projects: [{ id: project.id, createdAt: project.createdAt, updatedAt: project.updatedAt }],
    });
  });

  it('handles Scenes CRUD, reorder, script revision undo, and Take upload with async ASR + WS events', async () => {
    const createRes = await instance.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test Script' }),
    });
    const { project } = (await createRes.json()) as { project: { id: string } };

    // Add two scenes
    const s1Res = await instance.app.request(`/api/projects/${project.id}/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Hook',
        targetDurationSec: 3,
        requiresRecording: true,
        layout: 'text_behind',
        cutoutEnabled: true,
      }),
    });
    const { scene: s1 } = (await s1Res.json()) as { scene: { id: string } };

    const s2Res = await instance.app.request(`/api/projects/${project.id}/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Showcase',
        targetDurationSec: 9,
        requiresRecording: false,
        layout: 'fullscreen',
      }),
    });
    const { scene: s2 } = (await s2Res.json()) as { scene: { id: string } };

    // Reorder scenes
    const reorderRes = await instance.app.request(`/api/projects/${project.id}/scenes/reorder`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sceneIds: [s2.id, s1.id] }),
    });
    expect(reorderRes.status).toBe(200);
    const { scenes: reordered } = (await reorderRes.json()) as { scenes: Array<{ id: string; order: number }> };
    expect(reordered[0]!.id).toBe(s2.id);

    // Replace scenes with revision and test script undo
    await instance.store.replaceScenesWithRevision(
      project.id,
      [
        {
          id: 'new-1',
          order: 0,
          title: 'Nueva Escena',
          targetDurationSec: 5,
          requiresRecording: true,
          spokenText: 'Hola',
          recordingHint: 'Plano medio',
          layout: 'fullscreen',
          cutoutEnabled: false,
          captionsEnabled: true,
          deliveredClipIds: [],
          takes: [],
          voiceover: false,
          graphicCard: false,
        },
      ],
      'Ajuste IA',
    );
    const undoRes = await instance.app.request(`/api/projects/${project.id}/script/undo`, {
      method: 'POST',
    });
    expect(undoRes.status).toBe(200);
    const { scenes: undone } = (await undoRes.json()) as { scenes: Array<{ id: string }> };
    expect(undone).toHaveLength(2);

    // Subscribe to WS events and upload 2 takes to s1
    const events: WsEvent[] = [];
    const unsubscribe = instance.ws.subscribe(project.id, (ev) => events.push(ev));

    const takeForm1 = new FormData();
    takeForm1.append('file', new File([new Uint8Array([1, 2, 3])], 'toma1.mov', { type: 'video/quicktime' }));
    const t1Res = await instance.app.request(`/api/projects/${project.id}/scenes/${s1.id}/takes`, {
      method: 'POST',
      body: takeForm1,
    });
    expect(t1Res.status).toBe(201);
    const { take: take1 } = (await t1Res.json()) as { take: { id: string } };

    // Wait briefly for async mock ASR to finish
    await new Promise((r) => setTimeout(r, 30));
    unsubscribe();

    expect(events.some((e) => e.event === 'job:progress' && e.payload.kind === 'asr' && e.payload.status === 'done')).toBe(
      true,
    );

    // Upload take 2 and verify take 1 gets deselected, then switch back to take 1
    const takeForm2 = new FormData();
    takeForm2.append('file', new File([new Uint8Array([4, 5, 6])], 'toma2.mov', { type: 'video/quicktime' }));
    await instance.app.request(`/api/projects/${project.id}/scenes/${s1.id}/takes`, {
      method: 'POST',
      body: takeForm2,
    });

    const selectRes = await instance.app.request(
      `/api/projects/${project.id}/scenes/${s1.id}/takes/${take1.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selected: true }),
      },
    );
    expect(selectRes.status).toBe(200);
    const { scene: updatedScene } = (await selectRes.json()) as {
      scene: { takes: Array<{ id: string; selected: boolean; transcriptStatus: string; words?: unknown[] }> };
    };
    const t1After = updatedScene.takes.find((t) => t.id === take1.id)!;
    expect(t1After.selected).toBe(true);
    expect(t1After.transcriptStatus).toBe('done');
    expect(t1After.words).toHaveLength(4);
  });

  it('supports Library search (?q=), category/brand/style/source filters, facets, and multipart upload', async () => {
    // Create hook (JSON)
    const hookRes = await instance.app.request('/api/library', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Secreto editorial',
        category: 'hook',
        style: 'Editorial',
        brand: 'Higgsfield',
        tags: ['serif', 'texto-detras'],
        source: 'ai',
        durationSec: 3,
        element: {
          seedId: 'hook-ed-1',
          innerHtml: '<h1>SIN CÁMARA</h1>',
          timelineBody: 'tl.from("h1", { opacity: 0, duration: 0.4 }, 0);',
          label: 'SIN CÁMARA',
        },
      }),
    });
    expect(hookRes.status).toBe(201);

    // Upload sound (multipart)
    const soundForm = new FormData();
    soundForm.append('file', new File([new Uint8Array([9, 8, 7])], 'lofi.mp3', { type: 'audio/mpeg' }));
    soundForm.append('category', 'sound');
    soundForm.append('name', 'Lo-fi glow');
    soundForm.append('tags', 'chill,music');
    const soundRes = await instance.app.request('/api/library', {
      method: 'POST',
      body: soundForm,
    });
    expect(soundRes.status).toBe(201);

    // Search by text + check facets
    const searchRes = await instance.app.request('/api/library?q=camara&category=hook&source=ai');
    expect(searchRes.status).toBe(200);
    const searchData = (await searchRes.json()) as {
      items: Array<{ name: string }>;
      facets: { brands: string[]; styles: string[] };
    };
    expect(searchData.items).toHaveLength(1);
    expect(searchData.items[0]!.name).toBe('Secreto editorial');
    expect(searchData.facets.brands).toEqual(['Higgsfield']);
    // Stock synth SFX ship with the server so the agent always finds sounds.
    expect(searchData.facets.styles).toContain('Editorial');
    expect(searchData.facets.styles).toContain('Synth');
  });
});
