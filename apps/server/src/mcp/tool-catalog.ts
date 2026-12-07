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
      'Read the project brief, format tags, extracted PDF brand guidelines, delivered clips (with IDs and durations), brandKit.assets (pre-recorded brand clips/tutorials you can pull in with attach_brand_asset), and current scenes. ALWAYS call this first before generating or editing a script. Read-only.',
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
      'Split a clip at an exact timeline second (pass atSec) OR trim its source in/out bounds (pass sourceInSec and/or sourceOutSec, or durationSec for timeline duration including captions). Use get_timeline_state first to get valid clipId and bounds.',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().min(1).describe('Exact clipId from get_timeline_state.'),
      atSec: z.number().nonnegative().optional().describe('Timeline second to split the clip into two.'),
      sourceInSec: z.number().nonnegative().optional().describe('New source in-point in seconds.'),
      durationSec: z.number().positive().optional().describe('New duration on the timeline, including for a caption.'),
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
      'Show, hide, or restyle native synchronized captions on the managedCaptions track. Styles are TikTok-native (classic boxed, pop_yellow, karaoke word-highlight, minimal, hormozi outline caps) — never generic kinetic-typography animations. karaoke highlights each spoken word as it sounds: use it for talking-head retention. hormozi (yellow caps, black outline, no box) is the default talking-head look.',
    inputShape: {
      projectId: z.string().optional(),
      enabled: z.boolean().optional().describe('true to show captions, false to hide them.'),
      styleId: z.string().optional().describe('HTML/CSS editorial caption style: hormozi (Viral Pop), editorial_mix (sans + italic serif active word), highlighter_tape (tilted yellow highlighter strip), karaoke (Clean Pill), pop_yellow (Kinetic Blur-In), minimal, classic.'),
      color: z.string().optional().describe('Optional hex text color.'),
      x: z.number().min(-100).max(100).optional().describe('Horizontal offset % from center.'),
      y: z.number().min(-100).max(100).optional().describe('Vertical offset % from center.'),
      scale: z.number().min(0.5).max(2.5).optional().describe('Scale multiplier (default 1).'),
      rotation: z.number().min(-180).max(180).optional().describe('Rotation in degrees (default 0).'),
    },
  },
  place_graphic_or_hook: {
    name: 'place_graphic_or_hook',
    description:
      'Place or update a graphic, hook, or custom HTML+CSS+SVG overlay on the graphics track. styleId picks the species — plain text styles (bold, editorial, pop, outline, caps) or NATIVE UGC species that need NO html from you: comment_reply (TikTok reply bubble), iphone_note (sticky note), hand_arrow (hand-drawn SVG arrow, text optional), marker_highlight (highlighter swipe), editorial_badge (uppercase badge). Set layer="behind" to render BEHIND the cut-out creator, or pass raw `html` only for fully custom art. LAYOUT SPEC (follow exactly): (1) PREFER SLOTS OVER COORDINATES — omit x/y and the track auto-assigns the first free vertical slot (top -32, upper -14, center +4), so simultaneous graphics never overlap. Pass slot top|upper|center to force one. (2) SAFE ZONES — keep text inside y -38..+20 and |x|<=40: top 13% is platform UI, bottom 22% is captions/buttons, right 10% is like/comment/share. (3) FACE RULE — talking-head occupies the center: hooks and titles live top, never over her eyes unless layer="behind" with cutout. (4) VERIFY — after placing, the returned y/slotAuto tells you the real position; an overlapWarning means you stacked anyway, so move it.',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().optional().describe('Optional existing graphic clipId to update.'),
      text: z.string().optional().describe('On-screen hook or title copy (required if html is omitted).'),
      html: z.string().optional().describe('Self-contained transparent HTML+CSS+SVG markup for native UGC overlays (comment bubbles, hand-drawn arrows, stickers).'),
      startSec: z.number().nonnegative().optional().describe('Start time on the timeline in seconds (default 0).'),
      durationSec: z.number().positive().optional().describe('Duration on the timeline in seconds (default 3).'),
      layer: HookLayerSchema.optional().describe('"front" (Delante de ti) or "behind" (Detrás de ti).'),
      styleId: z.string().optional().describe('Style preset: bold, editorial, pop, outline, caps, or native species comment_reply, iphone_note, hand_arrow, marker_highlight, editorial_badge (no html needed).'),
      color: z.string().optional().describe('Optional hex text color.'),
      x: z.number().min(-100).max(100).optional().describe('Horizontal offset % from screen center (0 = centered). Omit unless the composition needs it.'),
      slot: z.enum(['top', 'upper', 'center']).optional().describe('Placement preset: top hook slot (-32), upper third (-14), center (+4). Prefer over raw y.'),
      y: z.number().min(-100).max(100).optional().describe('RARELY NEEDED: omit y and the track auto-places the first free slot. Raw % from screen center if you must.'),
      scale: z.number().min(0.4).max(3).optional().describe('Scale multiplier (default 1).'),
      rotation: z.number().min(-180).max(180).optional().describe('Rotation in degrees (default 0).'),
      libraryHookId: z.string().optional().describe('Optional LibraryItem ID if reusing a saved hook.'),
    },
  },
  place_or_update_overlay: {
    name: 'place_or_update_overlay',
    description:
      'Place a new secondary B-roll/showcase/image overlay clip OR reposition/resize/rotate an existing overlay on a secondary broll track with normalized coordinates (0..1). Use for custom PiP, split-screen, or presenter-behind-person compositions. Boxes are clamped inside the frame (x+w<=1, y+h<=1): for PiP bubbles keep w~0.3 with a ~0.06 margin from the edges; layer="behind_person" is ONLY for full-screen demos behind the cut-out creator, everything else is layer="front".',
    inputShape: {
      projectId: z.string().optional(),
      clipId: z.string().optional().describe('Existing overlay clipId to update; omit to create a new overlay clip.'),
      assetId: z.string().optional().describe('Asset ID from project attachments/assets (required when creating a new overlay).'),
      startSec: z.number().nonnegative().optional().describe('Timeline start second.'),
      durationSec: z.number().positive().optional().describe('Clip duration in seconds.'),
      x: z.number().min(-0.5).max(1).optional().describe('Normalized left X (0..1).'),
      y: z.number().min(-0.5).max(1).optional().describe('Normalized top Y (0..1).'),
      w: z.number().min(0.08).max(1).optional().describe('Normalized width (0..1).'),
      h: z.number().min(0.08).max(1).optional().describe('Normalized height (0..1).'),
      rotation: z.number().min(-180).max(180).optional().describe('Rotation in degrees.'),
      borderRadius: z.number().min(0).max(999).optional().describe('Corner radius in px (0 for full-bleed split, 999 for circle).'),
      layer: z.enum(['front', 'behind_person']).optional().describe('"front" (above narrative) or "behind_person" (full-screen behind cut-out creator).'),
      slotLabel: z.string().min(1).optional().describe('Declare this overlay as a LIVE SLOT the creator fills later in the editor (e.g. "Foto del producto"). When set, assetId may be omitted: an empty placeholder is created, the timeline marks it with a warning badge, and she picks any uploaded clip/image from the slot drawer. Use for showcase holes inside animated clips instead of baking fake media.'),
      slotAccepts: z.enum(['image', 'video', 'any']).optional().describe('What the slot accepts (default "any").'),
      slotParentClipId: z.string().optional().describe('ClipId of the generated motion clip this slot belongs to, so selecting it offers the slot drawer.'),
    },
  },
  add_or_update_audio: {
    name: 'add_or_update_audio',
    description:
      'Add background music or SFX from the local library to the audio track. ALWAYS call search_library(category="sound") first to get a valid libraryItemId. Recipe: music bed at -14dB with fadeInSec ~1 + ducking true so it breathes under her voice; SFX at -4dB with no ducking, synced exactly to cuts or sticker pop-ins.',
    inputShape: {
      projectId: z.string().optional(),
      libraryItemId: z.string().min(1).describe('Exact LibraryItem ID from search_library.'),
      startSec: z.number().nonnegative().optional().describe('Timeline start second (default 0).'),
      volumeDb: z.number().optional().describe('Volume in dB (e.g. -14 for background music, -4 for SFX).'),
      fadeInSec: z.number().nonnegative().optional().describe('Fade-in seconds (music beds: ~1).'),
      fadeOutSec: z.number().nonnegative().optional().describe('Fade-out seconds.'),
      ducking: z.boolean().optional().describe('Music-bed only: auto-duck under the voice while she talks (SFX: leave false).'),
    },
  },
  add_transition: {
    name: 'add_transition',
    description:
      'Insert a UGC camera transition at an exact timeline second. Use whip_pan INTO product reveals and scene changes, flash on a beat/drop, zoom as a punch-in accent on a cut, dissolve only for soft time passes. Plain hard cuts need NO transition — overusing them screams generic template. NEVER invent effect names.',
    inputShape: {
      projectId: z.string().optional(),
      atSec: z.number().nonnegative().describe('Timeline second where the transition occurs (must match a real cut).'),
      effect: z.enum(['dissolve', 'flash', 'zoom', 'whip_pan', 'shake']).optional().describe('Camera effect (default "dissolve"). shake = handheld camera-shake burst peaking exactly on the cut.'),
      durationSec: z.number().positive().optional().describe('Transition duration in seconds (default 0.35; keep whip/zoom snappy).'),
    },
  },
  fetch_reference_media: {
    name: 'fetch_reference_media',
    description:
      'Download a reference video or image from a URL into the project attachments (role=reference): direct media files always work; TikTok/Instagram/YouTube/post links work when yt-dlp is installed on the machine. Use it to pull a Pinterest/TikTok reference the creator mentions so you can translate it into native UGC (never copy it 1:1). Public links only — private/login-only content fails with a clear error.',
    inputShape: {
      projectId: z.string().optional(),
      url: z.string().url().describe('Direct media file URL or social post URL (TikTok, Instagram reel, YouTube).'),
      label: z.string().optional().describe('Short label for the saved reference.'),
    },
  },
  attach_brand_asset: {
    name: 'attach_brand_asset',
    description:
      'Copy a pre-recorded brand clip (tutorial, showcase, logo, product shot) from the project brand library into this project as a delivered clip. ALWAYS check brandKit.assets in get_project_context first: if the brand already delivered a tutorial or showcase you need, attach it and assign its new ID instead of asking her to record it. Never ask her to re-record what the brand already delivered.',
    inputShape: {
      projectId: z.string().optional(),
      brandAssetId: z.string().min(1).describe('Exact asset ID from brandKit.assets.'),
      label: z.string().optional().describe('Short label override for the copied clip.'),
    },
  },
  inspect_reference: {
    name: 'inspect_reference',
    description:
      'SEE a reference image (or video attachment as a 4x4 mosaic) with your own eyes: returns the actual pixels plus dimensions. For detailed video inspection (scene cuts, single full-res frame, or dense clip range), prefer inspect_reference_video.',
    inputShape: {
      projectId: z.string().optional(),
      attachmentId: z.string().min(1).describe('Exact attachment ID from get_project_context brief.attachments.'),
    },
  },
  inspect_reference_video: {
    name: 'inspect_reference_video',
    description:
      'SEE and measure a reference VIDEO attachment using Hyperframes measure + OpenMotion vision-tools + FFmpeg. Supports 6 modes: "mosaic" (default: 4x4/5x5 contact-sheet grid + scene cuts + metadata), "frame" (one full-res frame at atSec to inspect exact hex colors, typography, textures, and layout), "clip_range" (dense 3x3 mini-mosaic across [startSec, endSec]), "measure" (runs `hyperframes measure <cuts|events|look|ink|curve|probe>`), "observe" (runs OpenMotion `observe_marks.py` to measure mark sizes, foreground coverage, luminance, and extract sprite candidates), and "motion" (runs OpenMotion `measure_motion.py` optical-flow tracking across [startSec, endSec]; accepts generated clip assetId, separate regions and an optional change map).',
    inputShape: {
      projectId: z.string().optional(),
      attachmentId: z.string().min(1).describe('Exact video attachment ID from get_project_context brief.attachments.'),
      mode: z.enum(['mosaic', 'frame', 'clip_range', 'measure', 'observe', 'motion']).optional().describe('"mosaic" (default), "frame", "clip_range", "measure", "observe", or "motion".'),
      measureKind: z.enum(['cuts', 'events', 'look', 'ink', 'curve', 'probe']).optional().describe('Used when mode="measure" (default "cuts").'),
      atSec: z.number().nonnegative().optional().describe('Exact timestamp in seconds (for mode="frame", measureKind="ink", or observe spritesAtSec).'),
      startSec: z.number().nonnegative().optional().describe('Range start in seconds (for "clip_range", zoomed "mosaic", "measure", or "motion").'),
      endSec: z.number().positive().optional().describe('Range end in seconds (for "clip_range", zoomed "mosaic", "measure", or "motion").'),
      timesSec: z.array(z.number().nonnegative()).optional().describe('Timestamps in seconds for mode="observe".'),
      roi: z.string().optional().describe('Optional pixel ROI "x,y,width,height" for mode="observe" or mode="motion".'),
      regions: z.array(z.object({
        label: z.string().trim().min(1).max(60),
        roi: z.string().regex(/^\d+,\d+,\d+,\d+$/).describe('x,y,width,height in this video’s native pixels. Leave room for the object to travel.'),
        axis: z.tuple([z.tuple([z.number().nonnegative(), z.number().nonnegative()]), z.tuple([z.number().nonnegative(), z.number().nonnegative()])]).optional()
          .describe('Two points on this object in the first decoded frame, [[baseX,baseY],[tipX,tipY]], in native pixels. Use for explicit marked orientation in source and render.'),
      })).max(12).optional().describe('In motion mode, track these regions independently. Use one region per relevant object.'),
      framePairs: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])).min(1).max(12).optional()
        .describe('In motion mode, show a standalone full-frame evidence grid for exact zero-based native frame pairs [from, to]. Use consecutive pairs for onset or a shared first frame for cumulative displacement. Each to must be greater than from. No ROIs required.'),
      changeMap: z.boolean().optional().describe('In motion mode, return one compact map of accumulated frame differences. Pass regions: [] for the map alone.'),
      trackOverlay: z.boolean().optional().describe('In motion mode, show signed rotation by ROI and, with axis anchors, draw base-to-tip orientation over the first and peak turning frames. Also show the change map if requested.'),
      matte: z.enum(['black', 'white']).optional().describe('Background matte ("black" or "white") for mode="observe".'),
      grid: z.enum(['3x3', '4x4', '5x5']).optional().describe('Mosaic grid size (default "4x4" for mosaic, "3x3" for clip_range).'),
    },
  },
  extract_frame_grid: {
    name: 'extract_frame_grid',
    description:
      'Generate a clean contact-sheet grid of `count` frames (4–25, default 12) across any time range [startSec, endSec] in ONE call — zero scripts needed. Works on three sources: "reference" (a reference video attachment), "clip" (any generated or delivered video clip attachmentId/assetId), or "timeline" (renders the REAL composited Kora timeline — primary video + broll overlays + hooks + captions together — so Visual QA can inspect the actual finished video motion and catch text overlaps, slide layouts, or pacing defects!).',
    inputShape: {
      projectId: z.string().optional(),
      source: z.enum(['reference', 'clip', 'timeline']).describe('"reference" (reference video), "clip" (generated/delivered clip), or "timeline" (real composited timeline).'),
      attachmentId: z.string().optional().describe('Required when source is "reference" or "clip" (attachmentId or assetId).'),
      startSec: z.number().nonnegative().optional().describe('Range start in seconds (default 0).'),
      endSec: z.number().positive().optional().describe('Range end in seconds (default end of video/timeline).'),
      reason: z.string().trim().min(1).max(300).optional().describe('For a follow-up grid, state the uncertainty and editing decision this sample can resolve. Saved in the draft audit.'),
      startFrame: z.number().int().nonnegative().optional().describe('Zero-based native frame index. With frameCount, returns consecutive original frames and exact source timestamps. Use instead of seconds/count for a contact, gesture, or cyclic handoff.'),
      frameCount: z.number().int().min(1).max(25).optional().describe('Number of consecutive native frames starting at startFrame. Request multiple adjacent windows for longer cycles.'),
      count: z.number().int().min(4).max(25).optional().describe('Number of frames in the grid (4..25, default 12 -> 4x3 grid).'),
    },
  },
  generate_visual_asset: {
    name: 'generate_visual_asset',
    description:
      'Generate a real high-craft illustration, hand-drawn character, textured sticker, or torn-paper visual asset via an image generation model (Gemini Imagen/Flash-Image or OpenAI gpt-image-1), optionally matching a reference video/image frame style and removing the background to transparent PNG. Use this INSTEAD of drawing lazy geometric SVGs whenever the reference has hand-drawn characters, brushwork, or tactile textures. Embed the returned assetId inside render_motion_clip via `{{asset:ID}}` or place it directly via place_or_update_overlay.',
    inputShape: {
      projectId: z.string().optional(),
      label: z.string().min(1).describe('Short descriptive label, e.g. "Personaje reloj crayón".'),
      prompt: z.string().min(1).describe('Detailed art-direction prompt describing the subject, brushwork/texture, exact palette, and pose.'),
      referenceAttachmentId: z.string().optional().describe('Optional reference image or video attachment ID to match its exact visual style.'),
      referenceAtSec: z.number().nonnegative().optional().describe('If referenceAttachmentId is a video, exact timestamp in seconds of the frame to match.'),
      transparent: z.boolean().optional().describe('If true, request/cutout transparent background PNG so it composites cleanly over paper/video.'),
      aspectRatio: z.enum(['1:1', '9:16', '16:9', '4:5']).optional().describe('Output aspect ratio (default "1:1" for stickers/characters, "9:16" for full-frame scenes).'),
    },
  },
  render_motion_clip: {
    name: 'render_motion_clip',
    description:
      'Render a smooth 30–60fps animated MP4 (or transparent WebM overlay when transparent=true) via the real Hyperframes engine (v0.9.7) with GSAP + OpenMotionReconstruction (`window.OpenMotionReconstruction` for texture layers, masks, and sprites) pre-loaded. Embed real project images/generated illustrations with `{{asset:ID}}` inside `<img src="{{asset:ID}}" />`. Always match `width` and `height` to the exact layout slot (e.g. 1080x1920 fullscreen, 1080x960 split-screen half, 540x960 collage cell). Returns a 3x3 mosaic preview so you immediately verify your animation.',
    inputShape: {
      projectId: z.string().optional(),
      label: z.string().min(1).describe('Short descriptive label, e.g. "Collage 100 clips papel azul".'),
      html: z.string().min(1).describe('Self-contained HTML + CSS + inline SVG (can embed real generated/uploaded images with `{{asset:ID}}` and use `window.OpenMotionReconstruction`; design viewport is width/2 x height/2 rendered at 2x).'),
      timelineBody: z.string().optional().describe('GSAP timeline / JS body receiving (tl, gsap, t, frame, duration) — e.g. tl.from(".strip", { y: 40, opacity: 0, stagger: 0.15, duration: 0.35, ease: "back.out(1.7)" }).'),
      durationSec: z.number().min(0.5).max(12).describe('Clip duration in seconds (match the target scene duration).'),
      maxAllowedHoldSec: z.number().positive().max(12).optional().describe('Advisory longest-hold threshold in seconds, based on the comparable reference beat when available. Defaults to 0.75 s. A flag calls for visual review.'),
      fps: z.number().int().min(6).max(60).optional().describe('Animation frame rate (default 60fps for silky social-media Reels/TikTok motion).'),
      width: z.number().int().min(360).max(1080).optional().describe('Output video width in px (default 1080; match target layout slot aspect ratio!).'),
      height: z.number().int().min(360).max(1920).optional().describe('Output video height in px (default 1920; e.g. 960 for top half of split_screen!).'),
      backgroundColor: z.string().optional().describe('CSS background color (default "#F4EFE6"; ignored if transparent=true).'),
      transparent: z.boolean().optional().describe('If true, renders a transparent WebM overlay so animated labels/frames float over real swappable user clips.'),
    },
  },
  make_cutout: {
    name: 'make_cutout',
    description:
      'Remove the background of a product or person PHOTO and return a transparent cutout PNG as a new delivered attachment. Use this to adapt attached resources to the brief instead of copying references: e.g. she attaches a cream photo, you cut it out and float it over a designed paper backdrop with voiceover, IG-style. Then place the cutout with place_or_update_overlay or compose it into a layout.',
    inputShape: {
      projectId: z.string().optional(),
      attachmentId: z.string().min(1).describe('Exact image attachment ID (product photo or person photo).'),
      subject: z.enum(['product', 'person']).optional().describe('What to keep: product (default) or person.'),
      label: z.string().optional().describe('Short label for the cutout attachment.'),
    },
  },
  place_library_element: {
    name: 'place_library_element',
    description:
      'Place an APPROVED reusable library hook/element onto the graphics track at an exact time, passing `params` to fill its {{placeholders}} for this project. Unapproved hooks are rejected.',
    inputShape: {
      projectId: z.string().optional(),
      libraryItemId: z.string().min(1).describe('Exact LibraryItem ID from search_library (must be approved).'),
      startSec: z.number().nonnegative().describe('Timeline start second.'),
      durationSec: z.number().positive().optional().describe('Duration in seconds (default 3).'),
      replaceClipId: z.string().min(1).optional().describe('Graphic clip id to REPLACE: removes it and inherits its timing.'),
      params: z.record(z.string()).optional().describe('Values for the hook component placeholders, e.g. { headline: "...", highlight: "..." }.'),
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
      'Persist a newly authored reusable, parameterized HTML + GSAP hook component into the local library as unapproved (`approved: false`) until the creator approves it.',
    inputShape: {
      name: z.string().min(1).describe('Human-readable hook name, e.g. "Secreto editorial".'),
      style: z.string().optional().describe('Visual style tag, e.g. "Editorial" or "Pop".'),
      brand: z.string().optional().describe('Optional brand association.'),
      tags: z.array(z.string()).optional().describe('Searchable tags.'),
      durationSec: z.number().positive().optional().describe('Default hook duration in seconds (default 2.5).'),
      label: z.string().optional().describe('Preview text label shown on the hook card.'),
      innerHtml: z.string().min(1).describe('Self-contained transparent HTML markup using {{param}} placeholders for reusable copy.'),
      timelineBody: z.string().min(1).describe('GSAP timeline commands operating on `tl`.'),
      params: z
        .array(
          z.object({
            key: z.string().min(1),
            label: z.string().min(1),
            defaultValue: z.string(),
          }),
        )
        .optional()
        .describe('Parameter definitions matching {{key}} placeholders in innerHtml.'),
    },
  },
  toggle_track_visibility: {
    name: 'toggle_track_visibility',
    description:
      'Show or hide a whole timeline track in preview and export. Tracks with clips must stay visible: if coverage reports a HIDDEN track with work on it, unhide it with hidden:false. Never hide a track that has clips you want seen.',
    inputShape: {
      projectId: z.string().optional(),
      trackId: z.string().min(1).describe('Exact track ID from get_timeline_state.'),
      hidden: z.boolean().describe('false to show, true to hide.'),
    },
  },
  preview_element: {
    name: 'preview_element',
    description:
      'Render one element composition to PNG and register it as a reference attachment so you can SEE your own work with inspect_reference BEFORE saving or placing it. Mandatory self-review: compose html, preview it, inspect the render, fix overlaps/legibility, repeat until clean (max 3 previews), THEN save_hook_to_library. Never place an element you have not seen rendered.',
    inputShape: {
      projectId: z.string().optional(),
      html: z.string().min(1).describe('The exact innerHtml you intend to save.'),
      timelineBody: z.string().optional().describe('GSAP timeline commands operating on `tl` (same as save_hook_to_library).'),
      lottieJson: z.string().optional().describe('Raw Lottie JSON instead of html (curated stickers only).'),
      fullBleed: z.boolean().optional().describe('True for full-frame cards (default), false for small centered stickers.'),
      label: z.string().optional().describe('Label for the preview attachment.'),
    },
  },
};
