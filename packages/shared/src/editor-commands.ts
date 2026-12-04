import { z } from 'zod';
import { HookLayerSchema, SceneLayoutIdSchema } from './scenes';

export const ExportResolutionSchema = z.enum(['1080p', '2k', '4k']);
export type ExportResolution = z.infer<typeof ExportResolutionSchema>;

export const ExportJobStatusSchema = z.enum(['queued', 'rendering', 'done', 'error']);
export type ExportJobStatus = z.infer<typeof ExportJobStatusSchema>;

export const ExportJobSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  resolution: ExportResolutionSchema,
  fps: z.union([z.literal(30), z.literal(60)]).default(30),
  format: z.literal('mp4').default('mp4'),
  status: ExportJobStatusSchema,
  progressPct: z.number().min(0).max(100),
  outputPath: z.string().optional(),
  error: z.string().optional(),
});
export type ExportJob = z.infer<typeof ExportJobSchema>;

export const CopilotChangeIconSchema = z.enum([
  'cut',
  'text',
  'layout',
  'audio',
  'caption',
  'cutout',
  'hook',
]);
export type CopilotChangeIcon = z.infer<typeof CopilotChangeIconSchema>;

export const CopilotChangeCardSchema = z.object({
  id: z.string().min(1),
  icon: CopilotChangeIconSchema,
  title: z.string().min(1),
  detail: z.string().min(1),
  jumpToSec: z.number().nonnegative(),
});
export type CopilotChangeCard = z.infer<typeof CopilotChangeCardSchema>;

export const ManualEditorCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('add_clip'),
    assetId: z.string().min(1),
    trackId: z.string().optional(),
    startSec: z.number().nonnegative().optional(),
  }),
  z.object({
    type: z.literal('trim_clip'),
    clipId: z.string().min(1),
    sourceInSec: z.number().nonnegative().optional(),
    sourceOutSec: z.number().positive().optional(),
    startSec: z.number().nonnegative().optional(),
    durationSec: z.number().positive().optional(),
  }),
  z.object({
    type: z.literal('duplicate_clip'),
    clipId: z.string().min(1),
  }),
  z.object({
    type: z.literal('replace_clip_asset'),
    clipId: z.string().min(1),
    assetId: z.string().min(1),
  }),
  z.object({
    type: z.literal('set_clip_speed'),
    clipId: z.string().min(1),
    speed: z.number().min(0.25).max(4),
  }),
  z.object({
    type: z.literal('set_clip_framing'),
    clipId: z.string().min(1),
    zoom: z.number().min(0.4).max(3).optional(),
    x: z.number().min(-100).max(100).optional(),
    y: z.number().min(-100).max(100).optional(),
    rotation: z.number().min(-180).max(180).optional(),
  }),
  z.object({
    type: z.literal('set_clip_mute'),
    clipId: z.string().min(1),
    muted: z.boolean(),
  }),
  z.object({
    type: z.literal('set_transition'),
    atSec: z.number().nonnegative(),
    effect: z.enum(['none', 'dissolve', 'flash', 'zoom', 'whip_pan', 'shake']),
    durationSec: z.number().min(0.1).max(2).optional(),
  }),
  z.object({
    type: z.literal('split_clip'),
    clipId: z.string().min(1),
    atSec: z.number().nonnegative(),
  }),
  z.object({
    type: z.literal('move_clip'),
    clipId: z.string().min(1),
    startSec: z.number().nonnegative(),
    trackId: z.string().optional(),
  }),
  z.object({
    type: z.literal('delete_clip'),
    clipId: z.string().min(1),
    ripple: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('toggle_track_visibility'),
    trackId: z.string().min(1),
    hidden: z.boolean(),
  }),
  z.object({
    type: z.literal('toggle_track_mute'),
    trackId: z.string().min(1),
    muted: z.boolean(),
  }),
  z.object({
    type: z.literal('set_clip_layout'),
    clipId: z.string().min(1),
    layout: SceneLayoutIdSchema,
    assetIds: z.array(z.string().min(1)).optional(),
    splitRatio: z.number().min(0.25).max(0.75).optional(),
  }),
  z.object({
    type: z.literal('set_clip_cutout'),
    clipId: z.string().min(1),
    cutoutEnabled: z.boolean(),
  }),
  z.object({
    type: z.literal('add_audio_from_library'),
    libraryItemId: z.string().min(1),
    startSec: z.number().nonnegative().default(0),
    volumeDb: z.number().default(-12),
    fadeInSec: z.number().nonnegative().optional(),
    fadeOutSec: z.number().nonnegative().optional(),
    ducking: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('set_audio_volume'),
    clipId: z.string().min(1),
    volumeDb: z.number(),
  }),
  z.object({
    type: z.literal('set_audio_fade'),
    clipId: z.string().min(1),
    fadeInSec: z.number().nonnegative().optional(),
    fadeOutSec: z.number().nonnegative().optional(),
  }),
  z.object({
    type: z.literal('remove_audio'),
    clipId: z.string().min(1),
  }),
  z.object({
    type: z.literal('add_text_block'),
    text: z.string().min(1),
    startSec: z.number().nonnegative(),
    durationSec: z.number().positive(),
    styleId: z.string().optional(),
  }),
  z.object({
    type: z.literal('update_text_block'),
    clipId: z.string().min(1),
    text: z.string().optional(),
    styleId: z.string().optional(),
    fontSizePt: z.number().positive().optional(),
    color: z.string().optional(),
    fontFamily: z.string().optional(),
    x: z.number().min(-100).max(100).optional(),
    y: z.number().min(-100).max(100).optional(),
    scale: z.number().min(0.4).max(3).optional(),
    rotation: z.number().min(-180).max(180).optional(),
    /** Replace the custom element markup (stickers, bubbles, arrows). Never synthesized: only library HTML. */
    html: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('add_element_from_library'),
    libraryItemId: z.string().min(1),
    startSec: z.number().nonnegative(),
    durationSec: z.number().positive().optional(),
    replaceClipId: z.string().min(1).optional(),
    params: z.record(z.string()).optional(),
  }),
  z.object({
    type: z.literal('set_hook_config'),
    clipId: z.string().optional(),
    text: z.string().min(1),
    layer: HookLayerSchema,
    styleId: z.string().min(1),
    color: z.string().optional(),
    fontFamily: z.string().optional(),
    libraryHookId: z.string().optional(),
  }),
  z.object({
    type: z.literal('toggle_captions'),
    enabled: z.boolean(),
  }),
  z.object({
    type: z.literal('set_caption_style'),
    styleId: z.string().min(1).optional(),
    color: z.string().optional(),
    fontFamily: z.string().optional(),
    x: z.number().min(-100).max(100).optional(),
    // Caption anchor sits at 87% H: outside [-35, +8] the box leaves the frame.
    y: z.number().min(-35).max(8).optional(),
    scale: z.number().min(0.5).max(2.5).optional(),
    rotation: z.number().min(-180).max(180).optional(),
  }),
  z.object({
    type: z.literal('edit_caption_word'),
    clipId: z.string().min(1),
    wordIndex: z.number().int().nonnegative(),
    text: z.string().min(1),
  }),
  z.object({
    type: z.literal('add_overlay_media'),
    assetId: z.string().min(1),
    startSec: z.number().nonnegative(),
    durationSec: z.number().positive(),
  }),
  z.object({
    type: z.literal('add_overlay_from_library'),
    libraryItemId: z.string().min(1),
    startSec: z.number().nonnegative(),
    durationSec: z.number().positive().optional(),
  }),
  z.object({
    type: z.literal('update_overlay_transform'),
    clipId: z.string().min(1),
    box: z.object({
      x: z.number(),
      y: z.number(),
      w: z.number().positive(),
      h: z.number().positive(),
      rotation: z.number().min(-180).max(180).optional(),
      /** Content zoom inside the box (1 = cover fit, up to 3x). Persists per overlay cell. */
      zoom: z.number().min(1).max(3).optional(),
      /** Focal point of the content (0..1 in source space, default 0.5 = centered). */
      focusX: z.number().min(0).max(1).optional(),
      focusY: z.number().min(0).max(1).optional(),
    }),
  }),
]);
export type ManualEditorCommand = z.infer<typeof ManualEditorCommandSchema>;

export const JobKindSchema = z.enum(['asr', 'cutout', 'denoise', 'export', 'hook_gen', 'script']);
export type JobKind = z.infer<typeof JobKindSchema>;

export const WsEventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('document:updated'),
    payload: z.object({
      document: z.unknown(),
      canUndo: z.boolean(),
      canRedo: z.boolean(),
      source: z.enum(['manual', 'agent']),
    }),
  }),
  z.object({
    event: z.literal('script:updated'),
    payload: z.object({
      scenes: z.array(z.unknown()),
      canUndoScript: z.boolean(),
    }),
  }),
  z.object({
    event: z.literal('job:progress'),
    payload: z.object({
      jobId: z.string().min(1),
      kind: JobKindSchema,
      status: z.enum(['queued', 'running', 'done', 'error']),
      progressPct: z.number().min(0).max(100),
      result: z.unknown().optional(),
      error: z.string().optional(),
    }),
  }),
  z.object({
    event: z.literal('agent:turn_delta'),
    payload: z.object({
      turnId: z.string().min(1),
      textDelta: z.string(),
    }),
  }),
  z.object({
    event: z.literal('agent:change_card'),
    payload: z.object({
      turnId: z.string().min(1),
      card: CopilotChangeCardSchema,
    }),
  }),
  z.object({
    event: z.literal('agent:turn_done'),
    payload: z.object({
      turnId: z.string().min(1),
      undoGroupId: z.string().optional(),
      totalChanges: z.number().int().nonnegative(),
    }),
  }),
]);
export type WsEvent = z.infer<typeof WsEventSchema>;

export const KORA_MCP_TOOL_NAMES = [
  'get_project_context',
  'set_script_scenes',
  'update_scene',
  'propose_hook_variants',
  'get_timeline_state',
  'get_scene_transcripts',
  'assemble_draft_from_scenes',
  'remove_silences',
  'remove_words',
  'split_or_trim_clip',
  'set_clip_framing_or_zoom',
  'apply_scene_layout',
  'toggle_person_cutout',
  'set_captions',
  'place_graphic_or_hook',
  'place_or_update_overlay',
  'add_or_update_audio',
  'add_transition',
  'undo_last_turn',
  'search_library',
  'save_hook_to_library',
  'fetch_reference_media',
  'attach_brand_asset',
  'inspect_reference',
  'inspect_reference_video',
  'extract_frame_grid',
  'generate_visual_asset',
  'render_motion_clip',
  'place_library_element',
  'preview_element',
  'make_cutout',
  'toggle_track_visibility',
] as const;
export type KoraMcpToolName = (typeof KORA_MCP_TOOL_NAMES)[number];
