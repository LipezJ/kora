import { createReadStream } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import {
  LibraryCategorySchema,
  LibraryItemSchema,
  LibraryQuerySchema,
  LibrarySourceSchema,
} from '@kora/shared';
import type { AgentAdapter } from '../agent/codex-adapter';
import { probeMediaFile } from '../providers/media-probe';
import type { LocalFsStore } from '../storage/fs-store';

export function createLibraryRoutes(store: LocalFsStore, agent: AgentAdapter): Hono {
  const app = new Hono();

  app.get('/api/library', async (c) => {
    const query = LibraryQuerySchema.parse({
      q: c.req.query('q') || undefined,
      category: c.req.query('category') || undefined,
      brand: c.req.query('brand') || undefined,
      style: c.req.query('style') || undefined,
      source: c.req.query('source') || undefined,
    });
    const result = await store.listLibrary(query);
    return c.json(result);
  });

  app.get('/api/library/assets/:filename', async (c) => {
    const filename = c.req.param('filename');
    const absPath = resolve(store.libraryAssetsDir, filename);
    if (!absPath.startsWith(store.libraryAssetsDir)) return c.json({ error: 'Invalid path' }, 400);
    try {
      const info = await stat(absPath);
      const stream = createReadStream(absPath);
      return new Response(stream as unknown as ReadableStream, {
        headers: {
          'Content-Length': String(info.size),
          'Accept-Ranges': 'bytes',
        },
      });
    } catch {
      return c.json({ error: 'Library asset not found' }, 404);
    }
  });

  app.post('/api/library', async (c) => {
    const contentType = c.req.header('content-type') ?? '';

    if (contentType.includes('application/json')) {
      const body = LibraryItemSchema.omit({ id: true, createdAt: true }).parse(await c.req.json());
      const item = await store.createLibraryItem(body);
      return c.json({ item }, 201);
    }

    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing file in multipart form-data' }, 400);
    }

    const id = nanoid(10);
    const category = LibraryCategorySchema.parse(form.get('category') || 'background');
    const source = LibrarySourceSchema.parse(form.get('source') || 'user');
    const nameRaw = form.get('name');
    const name = typeof nameRaw === 'string' && nameRaw.trim() ? nameRaw.trim() : file.name;
    const brandRaw = form.get('brand');
    const styleRaw = form.get('style');
    const tagsRaw = form.get('tags');
    const tags =
      typeof tagsRaw === 'string' && tagsRaw.trim()
        ? tagsRaw
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        : [];

    const ext = extname(file.name).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    const filename = `${id}${ext}`;
    const absPath = join(store.libraryAssetsDir, filename);
    await writeFile(absPath, new Uint8Array(await file.arrayBuffer()));
    const probe = await probeMediaFile(absPath);

    const item = await store.createLibraryItem({
      id,
      name,
      category,
      source,
      brand: typeof brandRaw === 'string' && brandRaw.trim() ? brandRaw.trim() : undefined,
      style: typeof styleRaw === 'string' && styleRaw.trim() ? styleRaw.trim() : undefined,
      tags,
      durationSec: probe.durationSec,
      filePath: `library/assets/${filename}`,
    });
    return c.json({ item }, 201);
  });

  app.patch('/api/library/:itemId', async (c) => {
    const patch = LibraryItemSchema.omit({ id: true, createdAt: true })
      .partial()
      .parse(await c.req.json());
    const item = await store.updateLibraryItem(c.req.param('itemId'), patch);
    if (!item) return c.json({ error: 'Library item not found' }, 404);
    return c.json({ item });
  });

  app.delete('/api/library/:itemId', async (c) => {
    const ok = await store.deleteLibraryItem(c.req.param('itemId'));
    if (!ok) return c.json({ error: 'Library item not found' }, 404);
    return c.json({ ok: true });
  });

  app.post('/api/library/hooks/from-reference', async (c) => {
    const contentType = c.req.header('content-type') ?? '';
    let referenceDesc = '';
    let name = 'Hook desde referencia';
    let brand: string | undefined;
    let style: string | undefined;

    if (contentType.includes('application/json')) {
      const body = z
        .object({
          url: z.string().url(),
          name: z.string().optional(),
          brand: z.string().optional(),
          style: z.string().optional(),
        })
        .parse(await c.req.json());
      referenceDesc = `URL de referencia: ${body.url}`;
      if (body.name) name = body.name;
      brand = body.brand;
      style = body.style;
    } else {
      const form = await c.req.formData();
      const file = form.get('file');
      if (file instanceof File) {
        const refId = nanoid(8);
        const ext = extname(file.name).toLowerCase() || '.bin';
        const refPath = join(store.libraryAssetsDir, `ref_${refId}${ext}`);
        await writeFile(refPath, new Uint8Array(await file.arrayBuffer()));
        referenceDesc = `Archivo de referencia local: ${refPath}`;
      }
      const n = form.get('name');
      if (typeof n === 'string' && n.trim()) name = n.trim();
      const b = form.get('brand');
      if (typeof b === 'string' && b.trim()) brand = b.trim();
      const s = form.get('style');
      if (typeof s === 'string' && s.trim()) style = s.trim();
    }

    const turnId = `hook_gen_${nanoid(8)}`;
    const result = await agent.runTurn({
      projectId: '',
      turnId,
      undoGroupId: `undo_${turnId}`,
      mode: 'hook_from_reference',
      prompt: `Crea un hook reutilizable llamado "${name}" (estilo: ${style ?? 'Editorial'}, marca: ${brand ?? 'general'}) inspirado en esta referencia: ${referenceDesc}`,
    });

    const { items } = await store.listLibrary({ category: 'hook', source: 'ai' });
    return c.json(
      {
        turnId: result.turnId,
        reply: result.reply,
        latestHook: items[0] ?? null,
      },
      201,
    );
  });

  return app;
}
