import { z } from 'zod';

export const LibraryCategorySchema = z.enum(['hook', 'background', 'sound']);
export type LibraryCategory = z.infer<typeof LibraryCategorySchema>;

export const LibrarySourceSchema = z.enum(['user', 'ai']);
export type LibrarySource = z.infer<typeof LibrarySourceSchema>;

export const HookParamSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  defaultValue: z.string().default(''),
});
export type HookParam = z.infer<typeof HookParamSchema>;

export const StoredHookElementSchema = z.object({
  seedId: z.string().min(1),
  innerHtml: z.string(),
  timelineBody: z.string(),
  label: z.string().min(1),
  // Parameterized slots (e.g. {{headline}}, {{accent}}) so a hook component
  // can be reused across any brand/topic instead of hardcoding one project's copy.
  params: z.array(HookParamSchema).optional(),
  // Curated Lottie animation (raw JSON string). When present, preview/export
  // render the animation instead of innerHtml — designer-made motion the
  // agent places but never has to draw.
  lottieJson: z.string().optional(),
});
export type StoredHookElement = z.infer<typeof StoredHookElementSchema>;

export function renderParameterizedHookHtml(
  innerHtml: string,
  params?: HookParam[],
  values?: Record<string, string>,
): string {
  if (!innerHtml) return innerHtml;
  const resolved: Record<string, string> = {};
  if (params) {
    for (const p of params) {
      resolved[p.key] = p.defaultValue;
    }
  }
  if (values) {
    for (const [k, v] of Object.entries(values)) {
      if (typeof v === 'string') resolved[k] = v;
    }
  }
  return innerHtml.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (match, key: string) =>
    key in resolved ? resolved[key]! : match,
  );
}

export const LibraryItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: LibraryCategorySchema,
  style: z.string().optional(),
  brand: z.string().optional(),
  tags: z.array(z.string()).default([]),
  source: LibrarySourceSchema,
  /** Only library items explicitly approved by the creator (`approved === true`) can be inserted from the library. */
  approved: z.boolean().optional(),
  durationSec: z.number().nonnegative().optional(),
  element: StoredHookElementSchema.optional(),
  filePath: z.string().optional(),
  previewImagePath: z.string().optional(),
  createdAt: z.string().datetime(),
});
export type LibraryItem = z.infer<typeof LibraryItemSchema>;

export function libraryBackgroundKind(filePath: string): 'image' | 'video' {
  return /\.(mp4|mov|webm|m4v|mkv|avi|mpeg|mpg)$/i.test(filePath) ? 'video' : 'image';
}

export const LibraryQuerySchema = z.object({
  q: z.string().optional(),
  category: LibraryCategorySchema.optional(),
  brand: z.string().optional(),
  style: z.string().optional(),
  source: LibrarySourceSchema.optional(),
  approvedOnly: z.boolean().optional(),
});
export type LibraryQuery = z.infer<typeof LibraryQuerySchema>;

export interface LibraryFacets {
  brands: string[];
  styles: string[];
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function filterLibraryItems(items: LibraryItem[], query: LibraryQuery): LibraryItem[] {
  const needle = query.q ? normalizeSearchText(query.q) : '';
  const brandNeedle = query.brand ? normalizeSearchText(query.brand) : '';
  const styleNeedle = query.style ? normalizeSearchText(query.style) : '';

  return items.filter((item) => {
    if (query.category && item.category !== query.category) return false;
    if (query.source && item.source !== query.source) return false;
    if (query.approvedOnly && item.approved !== true) return false;
    if (brandNeedle && normalizeSearchText(item.brand ?? '') !== brandNeedle) return false;
    if (styleNeedle && normalizeSearchText(item.style ?? '') !== styleNeedle) return false;
    if (needle) {
      const haystack = normalizeSearchText(
        [
          item.name,
          item.brand ?? '',
          item.style ?? '',
          item.element?.label ?? '',
          ...item.tags,
        ].join(' '),
      );
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

export function extractLibraryFacets(items: LibraryItem[]): LibraryFacets {
  const brands = new Set<string>();
  const styles = new Set<string>();
  for (const item of items) {
    if (item.brand) brands.add(item.brand);
    if (item.style) styles.add(item.style);
  }
  return {
    brands: [...brands].sort((a, b) => a.localeCompare(b)),
    styles: [...styles].sort((a, b) => a.localeCompare(b)),
  };
}
