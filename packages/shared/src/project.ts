import { z } from 'zod';

export const ProjectKindSchema = z.enum(['product', 'app', 'other']);
export type ProjectKind = z.infer<typeof ProjectKindSchema>;

export const ProjectStatusSchema = z.enum(['brief', 'script', 'scenes', 'editing', 'exported']);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const AttachmentKindSchema = z.enum(['video', 'image', 'pdf', 'link']);
export type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

export const AttachmentRoleSchema = z.enum([
  'delivered_clip',
  'product_asset',
  'screen_recording',
  'reference',
  'brand_guideline',
]);
export type AttachmentRole = z.infer<typeof AttachmentRoleSchema>;

export const ProjectAttachmentSchema = z.object({
  id: z.string().min(1),
  kind: AttachmentKindSchema,
  role: AttachmentRoleSchema,
  label: z.string().min(1),
  filePath: z.string().optional(),
  thumbnailPath: z.string().optional(),
  url: z.string().url().optional(),
  extractedText: z.string().optional(),
  durationSec: z.number().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
export type ProjectAttachment = z.infer<typeof ProjectAttachmentSchema>;

export const ProjectBriefSchema = z.object({
  kind: ProjectKindSchema.default('app'),
  text: z.string().max(4000).default(''),
  targetDurationSec: z.number().positive().default(45),
  formatTags: z.array(z.string().min(1)).default([]),
  editorialTextSceneIds: z.array(z.string().min(1)).optional(),
  attachments: z.array(ProjectAttachmentSchema).default([]),
});
export type ProjectBrief = z.infer<typeof ProjectBriefSchema>;

export const ProjectSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  brandId: z.string().min(1).optional(),
  brand: z.string().optional(),
  kind: ProjectKindSchema,
  status: ProjectStatusSchema,
  sceneCount: z.number().int().nonnegative(),
  targetDurationSec: z.number().positive(),
  deliveredClipCount: z.number().int().nonnegative(),
  deliveredClipTotalSec: z.number().nonnegative(),
  thumbnailPath: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;
