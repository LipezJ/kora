import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type KoraServerInstance } from '../app';

describe('Brands CRUD, assets, and project brandKit linking', () => {
  let tmpDir: string;
  let server: KoraServerInstance;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'kora-brands-'));
    server = await createApp({ dataDir: tmpDir });
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('creates a brand, attaches reusable assets, links to a project, and computes live counts', async () => {
    const createRes = await server.app.request('/api/brands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Lumé',
        kind: 'product',
        category: 'skincare',
        colors: ['#F8C6D4', '#F59E0B', '#1D1916'],
        fonts: ['Georgia', 'Inter'],
        notes: 'Tono cercano, mencionar vitamina C al 15%.',
      }),
    });
    expect(createRes.status).toBe(201);
    const { brand } = (await createRes.json()) as { brand: { id: string; name: string } };

    // Add a link asset to the brand
    const assetRes = await server.app.request(`/api/brands/${brand.id}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'link',
        role: 'reference',
        label: 'Reel oficial Lumé',
        url: 'https://instagram.com/reel/lume-demo',
      }),
    });
    expect(assetRes.status).toBe(201);

    // Create a project linked to this brand via brandId
    const projRes = await server.app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Glow C · Review',
        brandId: brand.id,
      }),
    });
    expect(projRes.status).toBe(201);
    const { summary } = (await projRes.json()) as {
      summary: { id: string; brandId?: string; brand?: string };
    };
    expect(summary.brandId).toBe(brand.id);
    expect(summary.brand).toBe('Lumé');

    // Verify listBrands computes projectCount = 1
    const listRes = await server.app.request('/api/brands');
    expect(listRes.status).toBe(200);
    const { brands } = (await listRes.json()) as {
      brands: Array<{ id: string; projectCount: number; assets: unknown[] }>;
    };
    expect(brands).toHaveLength(1);
    expect(brands[0]?.projectCount).toBe(1);
    expect(brands[0]?.assets).toHaveLength(1);

    // Verify MCP get_project_context exposes brandKit to the agent
    const ctx = await server.mcpExecutor.execute(
      'get_project_context',
      {},
      { projectId: summary.id, turnId: 't_1', undoGroupId: 'u_1' },
    );
    expect(ctx.ok).toBe(true);
    expect((ctx.data as { brandKit?: { name: string } }).brandKit?.name).toBe('Lumé');
  });
});
