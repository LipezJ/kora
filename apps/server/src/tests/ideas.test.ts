import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';

describe('Ideas CRUD & bidirectional Project integration', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('supports Ideas CRUD, filtering, to-project conversion, and apply-idea', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'kora-ideas-'));
    tempDirs.push(dataDir);
    const { app } = await createApp({ dataDir });

    // 1. Create a brief idea
    const briefRes = await app.request('/api/ideas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'brief',
        title: 'Glow C · 3 errores',
        text: 'Mostrar 3 errores al aplicar vitamina C y cerrar con LUME15.',
        targetDurationSec: 45,
        formatTags: ['review', 'talking_head'],
      }),
    });
    expect(briefRes.status).toBe(201);
    const { idea: briefIdea } = (await briefRes.json()) as { idea: { id: string; kind: string } };
    expect(briefIdea.kind).toBe('brief');

    // 2. Create a reusable script idea
    const scriptRes = await app.request('/api/ideas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'script',
        title: 'Estructura review 3 pasos',
        scenes: [
          {
            title: 'Hook',
            spokenText: '¿Sigues aplicando tu sérum así?',
            recordingHint: 'Plano cerrado, luz de ventana.',
            targetDurationSec: 3,
          },
          {
            title: 'Demo',
            spokenText: 'Mira cómo se absorbe en 5 segundos.',
            recordingHint: 'Textura en mano.',
            targetDurationSec: 8,
          },
        ],
      }),
    });
    expect(scriptRes.status).toBe(201);
    const { idea: scriptIdea } = (await scriptRes.json()) as { idea: { id: string } };

    // 3. Create a Reference Set with multiple items
    const refRes = await app.request('/api/ideas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'reference',
        title: 'Pack ritmo skincare',
        notes: 'Referencias de ritmo rápido',
      }),
    });
    expect(refRes.status).toBe(201);
    const { idea: refIdea } = (await refRes.json()) as { idea: { id: string } };

    const addItem1 = await app.request(`/api/ideas/${refIdea.id}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://instagram.com/reel/example',
        label: 'Reel ritmo rápido skincare',
      }),
    });
    expect(addItem1.status).toBe(201);

    const addItem2 = await app.request(`/api/ideas/${refIdea.id}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://tiktok.com/@creator/video/123',
        label: 'Hook directo TikTok',
      }),
    });
    expect(addItem2.status).toBe(201);

    // Link the Reference Set onto the Brief idea
    const linkRefRes = await app.request(`/api/ideas/${briefIdea.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referenceIds: [refIdea.id] }),
    });
    expect(linkRefRes.status).toBe(200);

    // 4. Filter by kind & query
    const filteredRes = await app.request('/api/ideas?kind=script&q=vitamina');
    expect(((await filteredRes.json()) as { ideas: unknown[] }).ideas).toHaveLength(0);

    const scriptListRes = await app.request('/api/ideas?kind=script');
    expect(((await scriptListRes.json()) as { ideas: unknown[] }).ideas).toHaveLength(1);

    // 5. Convert brief idea -> project (starts at step 1 with brief prefilled)
    const briefProjRes = await app.request(`/api/ideas/${briefIdea.id}/to-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(briefProjRes.status).toBe(201);
    const briefProjData = (await briefProjRes.json()) as {
      project: { id: string };
      startStep: number;
    };
    expect(briefProjData.startStep).toBe(1);

    const briefDetail = (await (
      await app.request(`/api/projects/${briefProjData.project.id}`)
    ).json()) as {
      brief: {
        text: string;
        targetDurationSec: number;
        attachments: Array<{ url?: string; label: string }>;
      };
    };
    expect(briefDetail.brief.text).toContain('LUME15');
    expect(briefDetail.brief.targetDurationSec).toBe(45);
    expect(briefDetail.brief.attachments).toHaveLength(2);
    expect(briefDetail.brief.attachments.map((a) => a.label)).toEqual([
      'Reel ritmo rápido skincare',
      'Hook directo TikTok',
    ]);

    // 6. Convert script idea -> project (starts directly at step 2 with scenes & optional empty brief!)
    const scriptProjRes = await app.request(`/api/ideas/${scriptIdea.id}/to-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(scriptProjRes.status).toBe(201);
    const scriptProjData = (await scriptProjRes.json()) as {
      project: { id: string };
      scenes: Array<{ title: string }>;
      startStep: number;
    };
    expect(scriptProjData.startStep).toBe(2);
    expect(scriptProjData.scenes).toHaveLength(2);

    const scriptDetail = (await (
      await app.request(`/api/projects/${scriptProjData.project.id}`)
    ).json()) as { brief: { text: string }; scenes: Array<{ title: string }> };
    expect(scriptDetail.brief.text).toBe('');
    expect(scriptDetail.scenes.map((s) => s.title)).toEqual(['Hook', 'Demo']);

    // 6b. Script idea linked to a Brief idea -> starts at step 2 AND auto-fills Brief + Reference Sets
    const linkedScriptRes = await app.request('/api/ideas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'script',
        title: 'Guión ligado a Glow C',
        briefId: briefIdea.id,
        scenes: [
          {
            title: 'Hook',
            spokenText: '3 errores con vitamina C',
            recordingHint: 'Plano cerrado.',
            targetDurationSec: 4,
          },
        ],
      }),
    });
    expect(linkedScriptRes.status).toBe(201);
    const { idea: linkedScript } = (await linkedScriptRes.json()) as { idea: { id: string } };

    const linkedProjRes = await app.request(`/api/ideas/${linkedScript.id}/to-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(linkedProjRes.status).toBe(201);
    const linkedProjData = (await linkedProjRes.json()) as {
      project: { id: string };
      startStep: number;
    };
    expect(linkedProjData.startStep).toBe(2);

    const linkedDetail = (await (
      await app.request(`/api/projects/${linkedProjData.project.id}`)
    ).json()) as {
      brief: { text: string; targetDurationSec: number; attachments: Array<{ label: string }> };
      scenes: Array<{ title: string }>;
    };
    expect(linkedDetail.brief.text).toContain('LUME15');
    expect(linkedDetail.brief.targetDurationSec).toBe(45);
    expect(linkedDetail.brief.attachments).toHaveLength(2);
    expect(linkedDetail.scenes.map((s) => s.title)).toEqual(['Hook']);

    // 7. Reverse bridge: apply reference idea onto existing project
    const applyRefRes = await app.request(
      `/api/projects/${scriptProjData.project.id}/apply-idea/${refIdea.id}`,
      { method: 'POST' },
    );
    expect(applyRefRes.status).toBe(200);
    const applyRefData = (await applyRefRes.json()) as {
      brief: { attachments: Array<{ kind: string; url?: string }> };
    };
    expect(applyRefData.brief.attachments).toHaveLength(2);
    expect(applyRefData.brief.attachments[0]?.url).toBe('https://instagram.com/reel/example');

    // 8. Patch & Delete idea
    const patchRes = await app.request(`/api/ideas/${briefIdea.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Glow C · Editado' }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { idea: { title: string } }).idea.title).toBe(
      'Glow C · Editado',
    );

    const delRes = await app.request(`/api/ideas/${refIdea.id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
  });
});
