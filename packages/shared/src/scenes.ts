import { z } from 'zod';

export const SceneLayoutIdSchema = z.enum([
  'fullscreen',
  'presenter_cutout',
  'split_screen',
  'pip_bubble',
  'text_behind',
  'reaction_top',
  'collage_2x2',
  'collage_3_stack',
  'montage_sequence',
]);
export type SceneLayoutId = z.infer<typeof SceneLayoutIdSchema>;

export interface CollageCellBox {
  x: number;
  y: number;
  w: number;
  h: number;
  borderRadius?: number;
}

export interface SceneLayoutEngineSpec {
  id: SceneLayoutId;
  label: string;
  defaultCutoutEnabled: boolean;
  pipLayout?: {
    layout: 'presenter' | 'split' | 'split-bottom' | 'inset';
    position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
    size?: 'small' | 'medium' | 'large';
  };
  collageBoxes?: CollageCellBox[];
  sequentialMontage?: boolean;
  personFront?: boolean;
  circularMask?: boolean;
}

export const SCENE_LAYOUT_SPECS: Record<SceneLayoutId, SceneLayoutEngineSpec> = {
  fullscreen: {
    id: 'fullscreen',
    label: 'Pantalla completa',
    defaultCutoutEnabled: false,
  },
  presenter_cutout: {
    id: 'presenter_cutout',
    label: 'Presenter · recorte',
    defaultCutoutEnabled: true,
    pipLayout: { layout: 'presenter' },
  },
  split_screen: {
    id: 'split_screen',
    label: 'Split-screen',
    defaultCutoutEnabled: false,
    pipLayout: { layout: 'split' },
  },
  pip_bubble: {
    id: 'pip_bubble',
    label: 'PiP · burbuja',
    defaultCutoutEnabled: false,
    pipLayout: { layout: 'inset', position: 'bottom-right', size: 'medium' },
    circularMask: true,
  },
  text_behind: {
    id: 'text_behind',
    label: 'Texto detrás',
    defaultCutoutEnabled: true,
    personFront: true,
  },
  reaction_top: {
    id: 'reaction_top',
    label: 'Reacción arriba',
    defaultCutoutEnabled: false,
    pipLayout: { layout: 'split-bottom' },
  },
  collage_2x2: {
    id: 'collage_2x2',
    label: 'Collage 2×2',
    defaultCutoutEnabled: false,
    collageBoxes: [
      { x: 0.02, y: 0.02, w: 0.47, h: 0.47, borderRadius: 10 },
      { x: 0.51, y: 0.02, w: 0.47, h: 0.47, borderRadius: 10 },
      { x: 0.02, y: 0.51, w: 0.47, h: 0.47, borderRadius: 10 },
      { x: 0.51, y: 0.51, w: 0.47, h: 0.47, borderRadius: 10 },
    ],
  },
  collage_3_stack: {
    id: 'collage_3_stack',
    label: 'Collage 3 franjas',
    defaultCutoutEnabled: false,
    collageBoxes: [
      { x: 0.02, y: 0.02, w: 0.96, h: 0.305, borderRadius: 10 },
      { x: 0.02, y: 0.347, w: 0.96, h: 0.305, borderRadius: 10 },
      { x: 0.02, y: 0.675, w: 0.96, h: 0.305, borderRadius: 10 },
    ],
  },
  montage_sequence: {
    id: 'montage_sequence',
    label: 'Montaje rápido',
    defaultCutoutEnabled: false,
    sequentialMontage: true,
  },
};

export const HookLayerSchema = z.enum(['front', 'behind']);
export type HookLayer = z.infer<typeof HookLayerSchema>;

export const BUILTIN_HOOK_STYLES = ['bold', 'editorial', 'pop', 'outline', 'caps'] as const;
export type BuiltinHookStyleId = (typeof BUILTIN_HOOK_STYLES)[number];
export type HookStyleId = BuiltinHookStyleId | (string & {});

export const SceneHookConfigSchema = z.object({
  text: z.string(),
  layer: HookLayerSchema.default('front'),
  styleId: z.string().min(1).default('bold'),
  libraryHookId: z.string().optional(),
  variants: z.array(z.string()).optional(),
});
export type SceneHookConfig = z.infer<typeof SceneHookConfigSchema>;

export const WordTimestampSchema = z.object({
  word: z.string(),
  startSec: z.number().nonnegative(),
  endSec: z.number().nonnegative(),
});
export type WordTimestamp = z.infer<typeof WordTimestampSchema>;

export const TranscriptStatusSchema = z.enum(['pending', 'processing', 'done', 'error']);
export type TranscriptStatus = z.infer<typeof TranscriptStatusSchema>;

export const SceneTakeSchema = z.object({
  id: z.string().min(1),
  assetId: z.string().min(1),
  filePath: z.string().min(1),
  thumbnailPath: z.string().optional(),
  durationSec: z.number().nonnegative(),
  selected: z.boolean(),
  transcriptStatus: TranscriptStatusSchema.default('pending'),
  transcriptText: z.string().optional(),
  words: z.array(WordTimestampSchema).optional(),
  denoiseApplied: z.boolean().optional(),
});
export type SceneTake = z.infer<typeof SceneTakeSchema>;

export const SceneSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().nonnegative(),
  title: z.string().min(1),
  targetDurationSec: z.number().positive(),
  requiresRecording: z.boolean(),
  spokenText: z.string().default(''),
  recordingHint: z.string().default(''),
  layout: SceneLayoutIdSchema.default('fullscreen'),
  cutoutEnabled: z.boolean().default(false),
  captionsEnabled: z.boolean().default(true),
  deliveredClipIds: z.array(z.string()).default([]),
  /** Voice-over: visuals run delivered/B-roll muted while the selected take's
   * audio carries the voice. Requires a take + at least one delivered clip. */
  voiceover: z.boolean().default(false),
  /** Graphic card: full-screen designed moment (paper collage, end card) with
   * no footage. Needs no take and no delivered clips; graphics/captions carry it. */
  graphicCard: z.boolean().default(false),
  takes: z.array(SceneTakeSchema).default([]),
  hook: SceneHookConfigSchema.optional(),
});
export type Scene = z.infer<typeof SceneSchema>;

export const ScriptRevisionSchema = z.object({
  id: z.string().min(1),
  createdAt: z.string().datetime(),
  reason: z.string().min(1),
  scenes: z.array(SceneSchema),
});
export type ScriptRevision = z.infer<typeof ScriptRevisionSchema>;

export type SceneReadinessStatus = 'ready' | 'missing_clip';

export function getSceneReadiness(scene: Scene): SceneReadinessStatus {
  if (scene.graphicCard) return 'ready';
  if (scene.voiceover) {
    const hasTake = scene.takes.some((t) => t.selected);
    return hasTake && scene.deliveredClipIds.length > 0 ? 'ready' : 'missing_clip';
  }
  if (!scene.requiresRecording) {
    return scene.deliveredClipIds.length > 0 ? 'ready' : 'missing_clip';
  }
  const hasSelectedTake = scene.takes.some((t) => t.selected);
  if (!hasSelectedTake) return 'missing_clip';
  if (scene.layout === 'presenter_cutout' || scene.layout === 'split_screen' || scene.layout === 'pip_bubble' || scene.layout === 'reaction_top') {
    return scene.deliveredClipIds.length > 0 ? 'ready' : 'missing_clip';
  }
  return 'ready';
}

export function countReadyScenes(scenes: Scene[]): { ready: number; total: number } {
  let ready = 0;
  for (const scene of scenes) {
    if (getSceneReadiness(scene) === 'ready') ready += 1;
  }
  return { ready, total: scenes.length };
}
