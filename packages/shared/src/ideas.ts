import { z } from 'zod';
import { ProjectAttachmentSchema } from './project';

export const IdeaKindSchema = z.enum(['brief', 'script', 'reference']);
export type IdeaKind = z.infer<typeof IdeaKindSchema>;

export const IdeaSceneDraftSchema = z.object({
  title: z.string().min(1),
  spokenText: z.string().default(''),
  recordingHint: z.string().default(''),
  targetDurationSec: z.number().positive().default(5),
  requiresRecording: z.boolean().default(true),
});
export type IdeaSceneDraft = z.infer<typeof IdeaSceneDraftSchema>;

export const IdeaSchema = z.object({
  id: z.string().min(1),
  kind: IdeaKindSchema,
  title: z.string().min(1),
  brandId: z.string().min(1).optional(),
  noteColor: z.string().optional(),
  // Brief fields (recycles Brief form)
  text: z.string().default(''),
  targetDurationSec: z.number().positive().optional(),
  formatTags: z.array(z.string()).default([]),
  referenceIds: z.array(z.string()).default([]),
  attachments: z.array(ProjectAttachmentSchema).default([]),
  // Reusable script scenes (recycles Guión form, optionally linked to a Brief idea)
  briefId: z.string().min(1).optional(),
  scenes: z.array(IdeaSceneDraftSchema).default([]),
  // Reference set fields (conjunto de referencias: múltiples links, PDFs, imágenes o videos)
  items: z.array(ProjectAttachmentSchema).default([]),
  // Optional single-reference legacy/shortcut fields
  url: z.string().optional(),
  filePath: z.string().optional(),
  thumbnailPath: z.string().optional(),
  mimeType: z.string().optional(),
  extractedText: z.string().optional(),
  notes: z.string().default(''),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Idea = z.infer<typeof IdeaSchema>;

export const CreateIdeaInputSchema = z.object({
  kind: IdeaKindSchema,
  title: z.string().min(1),
  brandId: z.string().min(1).optional(),
  noteColor: z.string().optional(),
  text: z.string().optional(),
  targetDurationSec: z.number().positive().optional(),
  formatTags: z.array(z.string()).optional(),
  referenceIds: z.array(z.string()).optional(),
  attachments: z.array(ProjectAttachmentSchema).optional(),
  briefId: z.string().min(1).optional(),
  scenes: z.array(IdeaSceneDraftSchema).optional(),
  items: z.array(ProjectAttachmentSchema).optional(),
  url: z.string().optional(),
  notes: z.string().optional(),
});
export type CreateIdeaInput = z.infer<typeof CreateIdeaInputSchema>;

export const UpdateIdeaInputSchema = CreateIdeaInputSchema.partial();
export type UpdateIdeaInput = z.infer<typeof UpdateIdeaInputSchema>;

export const ConvertIdeaToProjectInputSchema = z.object({
  title: z.string().min(1).optional(),
  brandId: z.string().min(1).optional(),
});
export type ConvertIdeaToProjectInput = z.infer<typeof ConvertIdeaToProjectInputSchema>;
