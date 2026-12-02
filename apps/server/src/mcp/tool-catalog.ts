import { z, type ZodRawShape } from 'zod';
import {
  HookLayerSchema,
  LibraryCategorySchema,
  LibrarySourceSchema,
  SceneLayoutIdSchema,
  type KoraMcpToolName,
} from '@kora/shared';

export interface McpToolDefinition {
  name: KoraMcpToolName;
  description: string;
  inputShape: ZodRawShape;
}

/**
 * Operational manuals + explicit parameter schemas for all 19 Kora MCP tools.
 * Following OpenAI GPT-5 / Codex MCP guidelines: each description specifies
 * WHAT the tool does, WHEN to use it, and WHEN NOT to use it.
 */
export const KORA_MCP_TOOL_CATALOG: Record<KoraMcpToolName, McpToolDefinition> = {
  get_project_context: {
    name: 'get_project_context',
    description:
      'Read the project brief, format tags, extracted PDF brand guidelines, delivered clips (with IDs and durations), and current scenes. ALWAYS call this first before generating or editing a script. Read-only.',
    inputShape: {
      projectId: z.string().optional().describe('Target project ID (defaults to active project).'),
    },
  },
  set_script_scenes: {
    name: 'set_script_scenes',
    description:
      'Replace the full ordered list of script scenes (saving a revision for script Undo). Use when generating a new script or adding/removing/reordering scenes. Do NOT use for small single-scene tweaks — use update_scene instead.',
    inputShape: {
      projectId: z.string().optional(),
      reason: z.string().optional().describe('Short label for undo history, e.g. "Generado desde tu brief".'),
      scenes: z.array(z.record(z.unknown())).describe('Ordered array of Scene objects matching the Kora schema.'),
    },
  },
  update_scene: {
    name: 'update_scene',
    description:
      'Update a single scene by exact sceneId (spokenText, recordingHint, layout, cutoutEnabled, deliveredClipIds, hook). Prefer this over set_script_scenes for targeted script edits.',
    inputShape: {
      projectId: z.string().optional(),
      sceneId: z.string().min(1).describe('Exact sceneId obtained from get_project_context.'),
      patch: z.record(z.unknown()).describe('Partial Scene fields to update.'),
    },
  },
  propose_hook_variants: {
    name: 'propose_hook_variants',
    description:
      'Store 3–5 short, punchy hook text variants on a scene so the creator can pick one in the Hook sheet. Use only when asked for hook alternatives.',
    inputShape: {
      projectId: z.string().optional(),
      sceneId: z.string().optional().describe('Scene ID whose hook.variants will be populated.'),
      variants: z.array(z.string().min(1)).min(1).describe('3–5 concise hook text options.'),
    },
  },
  get_timeline_state: {
    name: 'get_timeline_state',
    description:
      'Inspect the active EditorDocumentV2 timeline: canvas size, fps, total duration, tracks, and clips with exact clipIds, startSec, durationSec, personMatte, and pipLayout. ALWAYS call before any timeline edit. Read-only.',
    inputShape: {
      projectId: z.string().optional(),
    },
  },
  get_scene_transcripts: {
    name: 'get_scene_transcripts',
    description:
      'Read word-level timestamps (word, startSec, endSec) for every scene selected take. Call this before remove_words, remove_silences, or caption edits. Read-only.',
    inputShape: {
      projectId: z.string().optional(),
    },
  },
  assemble_draft_from_scenes: {
    name: 'assemble_draft_from_scenes',
    description:
      'Build or rebuild the initial EditorDocumentV2 timeline from the project scenes, takes, delivered clips, layouts, hooks, and captions. Do NOT call when the creator only asked for a small tweak on an already-edited timeline.',
    inputShape: {
      projectId: z.string().optional(),
      removeSilences: z.boolean().optional().describe('Trim leading/trailing silences automatically (default true).'),
    },
  },
  remove_silences: {
    name: 'remove_silences',
    description:
      'Trim dead air / pauses longer than thresholdSec across spoken narrative clips using word timestamps. Use when asked to tighten pacing or remove silences.',
    inputShape: {
      projectId: z.string().optional(),
      thresholdSec: z.number().positive().optional().describe('Minimum pause duration in seconds to trim (default 0.6).'),
    },
  },
  remove_words: {
    name: 'remove_words',
    description:
      'Cut a spoken span (filler words, retakes, mistakes) between startSec and endSec on a specific clipId. Always verify exact timestamps via get_scene_transcripts first.',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().min(1).describe('Exact clipId from get_timeline_state.'),
      startSec: z.number().nonnegative().describe('Start of span to remove in source seconds.'),
      endSec: z.number().positive().describe('End of span to remove in source seconds (> startSec).'),
    },
  },
  split_or_trim_clip: {
    name: 'split_or_trim_clip',
    description:
      'Split a clip at an exact timeline second (pass atSec) OR trim its source in/out bounds (pass sourceInSec and/or sourceOutSec). Use get_timeline_state first to get valid clipId and bounds.',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().min(1).describe('Exact clipId from get_timeline_state.'),
      atSec: z.number().nonnegative().optional().describe('Timeline second to split the clip into two.'),
      sourceInSec: z.number().nonnegative().optional().describe('New source in-point in seconds.'),
      sourceOutSec: z.number().positive().optional().describe('New source out-point in seconds.'),
    },
  },
  set_clip_framing_or_zoom: {
    name: 'set_clip_framing_or_zoom',
    description:
      'Apply a punch-in zoom (e.g. scale 1.12 on an emphasis cut) or dynamic screen-recording focus zoom/pan (scale + normalized focusX/focusY in [0,1]) to a specific clipId. Use for UGC pacing and tutorial focus.',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().min(1).describe('Exact clipId from get_timeline_state.'),
      scale: z.number().min(1).max(3).describe('Zoom factor, e.g. 1.12 for subtle talking-head punch-in or 1.6 for tutorial UI focus.'),
      focusX: z.number().min(0).max(1).optional().describe('Horizontal focus point (0=left, 0.5=center, 1=right).'),
      focusY: z.number().min(0).max(1).optional().describe('Vertical focus point (0=top, 0.5=center, 1=bottom).'),
    },
  },
  apply_scene_layout: {
    name: 'apply_scene_layout',
    description:
      'Apply any of the 9 Kora layouts (fullscreen, presenter_cutout, split_screen, pip_bubble, text_behind, reaction_top, collage_2x2, collage_3_stack, montage_sequence) to a clip. For simultaneous collages (collage_2x2, collage_3_stack), pass optional assetIds to populate all collage cells automatically.',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().min(1).describe('Exact clipId from get_timeline_state.'),
      layout: SceneLayoutIdSchema.describe('One of the 9 Kora SceneLayoutId values.'),
      assetIds: z
        .array(z.string().min(1))
        .optional()
        .describe('Optional additional assetIds to populate cells in collage_2x2 or collage_3_stack.'),
    },
  },
  toggle_person_cutout: {
    name: 'toggle_person_cutout',
    description:
      'Enable or disable automatic background removal (personMatte) on a specific clipId without changing its layout.',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().min(1).describe('Exact clipId from get_timeline_state.'),
      enabled: z.boolean().describe('true to remove background, false to restore original background.'),
    },
  },
  set_captions: {
    name: 'set_captions',
    description:
      'Show, hide, or restyle synchronized kinetic captions on the managedCaptions track.',
    inputShape: {
      projectId: z.string().optional(),
      enabled: z.boolean().optional().describe('true to show captions, false to hide them.'),
      styleId: z.string().optional().describe('Caption visual style identifier.'),
    },
  },
  place_graphic_or_hook: {
    name: 'place_graphic_or_hook',
    description:
      'Place or update a hook/title graphic overlay on the graphics track. Set layer="behind" to render text BEHIND the cut-out creator (sets personFront=true) or layer="front" for normal overlay.',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().optional().describe('Optional existing graphic clipId to update.'),
      text: z.string().min(1).describe('On-screen hook or title copy.'),
      layer: HookLayerSchema.optional().describe('"front" (Delante de ti) or "behind" (Detrás de ti).'),
      styleId: z.string().optional().describe('Style preset: bold, editorial, pop, outline, caps.'),
      libraryHookId: z.string().optional().describe('Optional LibraryItem ID if reusing a saved hook.'),
    },
  },
  add_or_update_audio: {
    name: 'add_or_update_audio',
    description:
      'Add background music or SFX from the local library to the audio track. ALWAYS call search_library(category="sound") first to get a valid libraryItemId.',
    inputShape: {
      projectId: z.string().optional(),
      libraryItemId: z.string().min(1).describe('Exact LibraryItem ID from search_library.'),
      startSec: z.number().nonnegative().optional().describe('Timeline start second (default 0).'),
      volumeDb: z.number().optional().describe('Volume in dB (e.g. -14 for background music, -4 for SFX).'),
    },
  },
  add_transition: {
    name: 'add_transition',
    description:
      'Insert a visual transition window at an exact timeline second (e.g. dissolve, wipe, zoom). Only use when a transition is desired — plain scene cuts do not need one.',
    inputShape: {
      projectId: z.string().optional(),
      atSec: z.number().nonnegative().describe('Timeline second where the transition occurs.'),
      effect: z.string().optional().describe('Transition effect name (default "dissolve").'),
      durationSec: z.number().positive().optional().describe('Transition duration in seconds (default 0.35).'),
    },
  },
  undo_last_turn: {
    name: 'undo_last_turn',
    description:
      'Revert the most recent undo group on the timeline document. Use only when the creator explicitly asks to undo or revert.',
    inputShape: {
      projectId: z.string().optional(),
    },
  },
  search_library: {
    name: 'search_library',
    description:
      'Search reusable hooks, backgrounds, and sounds in the local library by free-text query (accent-insensitive), category, brand, style, or source. Read-only.',
    inputShape: {
      q: z.string().optional().describe('Free-text search query (matches name, brand, style, tags, label).'),
      category: LibraryCategorySchema.optional().describe('"hook", "background", or "sound".'),
      brand: z.string().optional().describe('Filter by brand name, e.g. "Higgsfield".'),
      style: z.string().optional().describe('Filter by style, e.g. "Pop" or "Editorial".'),
      source: LibrarySourceSchema.optional().describe('"user" (Míos) or "ai".'),
    },
  },
  save_hook_to_library: {
    name: 'save_hook_to_library',
    description:
      'Persist a newly authored reusable HTML + GSAP animated hook component into the local library so the creator can reuse it across future videos.',
    inputShape: {
      name: z.string().min(1).describe('Human-readable hook name, e.g. "Secreto editorial".'),
      style: z.string().optional().describe('Visual style tag, e.g. "Editorial" or "Pop".'),
      brand: z.string().optional().describe('Optional brand association.'),
      tags: z.array(z.string()).optional().describe('Searchable tags.'),
      durationSec: z.number().positive().optional().describe('Default hook duration in seconds (default 2.5).'),
      label: z.string().optional().describe('Preview text label shown on the hook card.'),
      innerHtml: z.string().min(1).describe('Self-contained transparent HTML markup for the overlay.'),
      timelineBody: z.string().min(1).describe('GSAP timeline commands operating on `tl`.'),
    },
  },
};
