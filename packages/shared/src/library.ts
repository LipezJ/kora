import { z } from 'zod';

export const LibraryCategorySchema = z.enum(['hook', 'background', 'sound']);
export type LibraryCategory = z.infer<typeof LibraryCategorySchema>;

export const LibrarySourceSchema = z.enum(['user', 'ai']);
export type LibrarySource = z.infer<typeof LibrarySourceSchema>;

export const StoredHookElementSchema = z.object({
  seedId: z.string().min(1),
  innerHtml: z.string(),
  timelineBody: z.string(),
  label: z.string().min(1),
});
export type StoredHookElement = z.infer<typeof StoredHookElementSchema>;

export const LibraryItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: LibraryCategorySchema,
  style: z.string().optional(),
  brand: z.string().optional(),
  tags: z.array(z.string()).default([]),
  source: LibrarySourceSchema,
  durationSec: z.number().nonnegative().optional(),
  element: StoredHookElementSchema.optional(),
  filePath: z.string().optional(),
  previewImagePath: z.string().optional(),
  createdAt: z.string().datetime(),
});
export type LibraryItem = z.infer<typeof LibraryItemSchema>;

export const LibraryQuerySchema = z.object({
  q: z.string().optional(),
  category: LibraryCategorySchema.optional(),
  brand: z.string().optional(),
  style: z.string().optional(),
  source: LibrarySourceSchema.optional(),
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
