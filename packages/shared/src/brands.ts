import { z } from 'zod';
import { ProjectAttachmentSchema, ProjectKindSchema } from './project';

export const BrandSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  kind: ProjectKindSchema.default('product'),
  category: z.string().max(80).optional(),
  logoPath: z.string().optional(),
  accentColor: z.string().optional(),
  colors: z.array(z.string().min(1)).max(8).default([]),
  fonts: z.array(z.string().min(1)).max(6).default([]),
  notes: z.string().max(2000).default(''),
  assets: z.array(ProjectAttachmentSchema).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Brand = z.infer<typeof BrandSchema>;

export const BrandSummarySchema = BrandSchema.extend({
  projectCount: z.number().int().nonnegative(),
  clipCount: z.number().int().nonnegative(),
});
export type BrandSummary = z.infer<typeof BrandSummarySchema>;
