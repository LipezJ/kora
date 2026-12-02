import { createReadStream } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import {
  AttachmentRoleSchema,
  BrandSchema,
  type AttachmentKind,
  type ProjectAttachment,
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

function inferAssetKind(filename: string, mime: string): AttachmentKind {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || filename.toLowerCase().endsWith('.pdf')) return 'pdf';
  const ext = extname(filename).toLowerCase();
  if (['.mp4', '.mov', '.webm', '.m4v', '.mkv'].includes(ext)) return 'video';
  if (['.png', '.jpg', '.jpeg', '.webp', '.heic', '.svg'].includes(ext)) return 'image';
  return 'video';
}

function safeExt(filename: string, fallback: string): string {
  const ext = extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '');
  return ext || fallback;
}

export function createBrandRoutes(store: LocalFsStore): Hono {
  const app = new Hono();

  app.get('/api/brands', async (c) => {
    const q = c.req.query('q');
    const brands = await store.listBrands(q);
    return c.json({ brands });
  });

  app.post('/api/brands', async (c) => {
    const body = BrandSchema.omit({ id: true, createdAt: true, updatedAt: true })
      .partial({ kind: true, colors: true, fonts: true, notes: true, assets: true })
      .parse(await c.req.json());
    const brand = await store.createBrand({
      name: body.name,
      kind: body.kind ?? 'product',
      category: body.category,
      logoPath: body.logoPath,
      accentColor: body.accentColor,
      colors: body.colors ?? [],
      fonts: body.fonts ?? [],
      notes: body.notes ?? '',
      assets: body.assets ?? [],
    });
    return c.json({ brand }, 201);
  });

  app.get('/api/brands/assets/:filename', async (c) => {
    const filename = c.req.param('filename');
    const absPath = resolve(store.brandsAssetsDir, filename);
    if (!absPath.startsWith(store.brandsAssetsDir)) {
      return c.json({ error: 'Invalid path' }, 400);
    }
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
      return c.json({ error: 'Brand asset not found' }, 404);
    }
  });

  app.get('/api/brands/:id', async (c) => {
    const brand = await store.getBrand(c.req.param('id'));
    if (!brand) return c.json({ error: 'Brand not found' }, 404);
    return c.json({ brand });
  });

  app.patch('/api/brands/:id', async (c) => {
    const patch = BrandSchema.omit({ id: true, createdAt: true, updatedAt: true })
      .partial()
      .parse(await c.req.json());
    const brand = await store.updateBrand(c.req.param('id'), patch);
    if (!brand) return c.json({ error: 'Brand not found' }, 404);
    return c.json({ brand });
  });

  app.delete('/api/brands/:id', async (c) => {
    const ok = await store.deleteBrand(c.req.param('id'));
    if (!ok) return c.json({ error: 'Brand not found' }, 404);
    return c.json({ ok: true });
  });

  app.post('/api/brands/:id/logo', async (c) => {
    const brandId = c.req.param('id');
    const existing = await store.getBrand(brandId);
    if (!existing) return c.json({ error: 'Brand not found' }, 404);

    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing logo file' }, 400);
    }
    const filename = `logo_${brandId}_${nanoid(6)}${safeExt(file.name, '.png')}`;
    const absPath = join(store.brandsAssetsDir, filename);
    await writeFile(absPath, new Uint8Array(await file.arrayBuffer()));
    const brand = await store.updateBrand(brandId, { logoPath: `brands/assets/${filename}` });
    return c.json({ brand });
  });

  app.post('/api/brands/:id/assets', async (c) => {
    const brandId = c.req.param('id');
    const existing = await store.getBrand(brandId);
    if (!existing) return c.json({ error: 'Brand not found' }, 404);

    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const body = z
        .object({
          kind: z.literal('link'),
          role: AttachmentRoleSchema.default('reference'),
          label: z.string().min(1),
          url: z.string().url(),
        })
        .parse(await c.req.json());
      const asset: ProjectAttachment = {
        id: nanoid(8),
        kind: 'link',
        role: body.role,
        label: body.label,
        url: body.url,
      };
      const brand = await store.addBrandAsset(brandId, asset);
      return c.json({ asset, brand }, 201);
    }

    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing file in multipart form-data' }, 400);
    }

    const assetId = nanoid(8);
    const kind = inferAssetKind(file.name, file.type);
    const roleRaw = form.get('role');
    const defaultRole =
      kind === 'pdf' ? 'brand_guideline' : kind === 'image' ? 'reference' : 'delivered_clip';
    const role = AttachmentRoleSchema.parse(
      typeof roleRaw === 'string' && roleRaw ? roleRaw : defaultRole,
    );
    const labelRaw = form.get('label');
    const label = typeof labelRaw === 'string' && labelRaw.trim() ? labelRaw.trim() : file.name;

    const ext = safeExt(file.name, kind === 'pdf' ? '.pdf' : kind === 'image' ? '.jpg' : '.mp4');
    const filename = `${brandId}_${assetId}${ext}`;
    const absPath = join(store.brandsAssetsDir, filename);
    await writeFile(absPath, new Uint8Array(await file.arrayBuffer()));

    const asset: ProjectAttachment = {
      id: assetId,
      kind,
      role,
      label,
      filePath: `brands/assets/${filename}`,
    };

    if (kind === 'video') {
      const probe = await probeMediaFile(absPath);
      asset.durationSec = probe.durationSec;
      asset.width = probe.width;
      asset.height = probe.height;
      const thumbName = `${brandId}_${assetId}.thumb.jpg`;
      const ok = await generateVideoThumbnail(absPath, join(store.brandsAssetsDir, thumbName));
      if (ok) asset.thumbnailPath = `brands/assets/${thumbName}`;
    } else if (kind === 'image') {
      asset.thumbnailPath = `brands/assets/${filename}`;
    } else if (kind === 'pdf') {
      asset.extractedText = await extractPdfText(absPath);
    }

    const brand = await store.addBrandAsset(brandId, asset);
    return c.json({ asset, brand }, 201);
  });

  app.delete('/api/brands/:id/assets/:assetId', async (c) => {
    const ok = await store.deleteBrandAsset(c.req.param('id'), c.req.param('assetId'));
    if (!ok) return c.json({ error: 'Brand asset not found' }, 404);
    return c.json({ ok: true });
  });

  return app;
}
