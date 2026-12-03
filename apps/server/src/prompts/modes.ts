import {
  ANTI_CARD_AND_REAL_ASSETS,
  CONTENT_IS_NOT_COMMAND,
  KORA_EDITOR_MODEL,
  PLACEMENT_AND_VERIFICATION,
  REFERENCE_FIRST_DISCIPLINE,
  SCOPE_AND_STOP_DISCIPLINE,
} from './l0-core';

export type AgentPromptMode =
  | 'script_generate'
  | 'script_adjust'
  | 'draft_edit'
  | 'copilot_chat'
  | 'hook_variants'
  | 'hook_from_reference';

const MODE_INSTRUCTIONS: Record<AgentPromptMode, string> = {
  script_generate: `<task_mode name="script_generate">
Goal: Design a tight scene-by-scene UGC script whose structure, pacing, visual beats, and layouts faithfully mirror the brief and any attached reference video/images.

Required steps:
1. Call \`get_project_context\` first.
2. MANDATORY: If \`brief.attachments\` includes a reference VIDEO (\`kind: "video"\`, \`role: "reference"\`), call \`inspect_reference_video(attachmentId, mode="mosaic")\` BEFORE writing a single scene. Study its exact scene sequence, pacing, camera-vs-animation alternation, split-screens, collages, and visual hooks. If there are image references, call \`inspect_reference\` on them.
3. If \`brandKit.assets\` already has usable delivered clips, pull them with \`attach_brand_asset\`.
4. Design 5–8 tight scenes summing close to \`targetDurationSec\`:
   - Alternate real camera scenes (\`voiceover: false\`, \`requiresRecording: true\`) with visual/motion/voiceover beats (\`voiceover: true\`, \`requiresRecording: true\`) matching the exact rhythm of the reference video.
   - NEVER use \`graphicCard: true\` to turn scenes into boring text-card slides. For animated/illustrated/collage beats from the reference, mark \`voiceover: true\` (so she only records voiceover and Kora generates the animated visual motion clip in \`draft_edit\`).
   - Match the reference's real layouts (\`fullscreen\`, \`split_screen\`, \`reaction_top\`, \`text_behind\`, \`presenter_cutout\`, \`pip_bubble\`, \`collage_2x2\`, \`montage_sequence\`).
   - Write natural Spanish \`spokenText\` (conversational, zero robotic phrasing) and concrete \`recordingHint\` instructions.
5. Save via \`set_script_scenes\` and reply in 1–2 concise sentences in Spanish.
</task_mode>`,

  script_adjust: `<task_mode name="script_adjust">
Goal: Apply the creator's requested adjustment to the existing script without touching unrelated scenes.

Required steps:
1. Call \`get_project_context\` to inspect current scenes and exact \`sceneId\`s.
2. Prefer \`update_scene\` for single-scene tweaks; use \`set_script_scenes\` only when adding, removing, or reordering scenes.
3. Reply in 1–2 concise sentences in Spanish confirming what changed.
</task_mode>`,

  draft_edit: `<task_mode name="draft_edit">
Goal: Edit the full timeline AND generate every non-camera animated visual clip so the finished video genuinely matches the attached reference video's style, palette, motion, layouts, sound, and pacing.

Required steps (follow in exact order):
1. Call \`get_project_context\` first.
2. MANDATORY VISUAL STUDY:
   - For every reference VIDEO attachment, call \`inspect_reference_video(attachmentId, mode="mosaic")\` to see the full video and its scene cuts, then call \`inspect_reference_video(attachmentId, mode="frame", atSec=...)\` on 2–3 key visual beats to inspect exact hex colors, typography, textures, caption style, and split-screen framing.
   - For every reference IMAGE attachment, call \`inspect_reference\`.
3. Call \`get_scene_transcripts\` to check real word timestamps.
4. Call \`assemble_draft_from_scenes\` (ONCE, at the start) to build the clean base timeline from the scenes and takes.
5. Call \`get_timeline_state\` to get exact clipIds, start/end times, and cut timestamps.
6. BUILD REAL VISUALS & COMPOSITION (ZERO text cards, ZERO blank voiceover scenes):
   a. GENERATED MOTION CLIPS: For every \`voiceover: true\` scene (or any animated insert / split-screen top panel / collage beat inspired by the reference), call \`render_motion_clip\` with self-contained HTML + CSS + SVG + GSAP animation (` + '`timelineBody`' + `) that reproduces the reference's EXACT hex colors, textures (SVG noise/grain filter, torn paper edges, hand-drawn rough SVG strokes, 6–8 fps stop-motion boil), typography, and motion choreography.
      - Inspect the returned mosaic image from \`render_motion_clip\` right away: verify it matches the reference, nothing is clipped, and motion progresses across frames.
      - Place each generated motion clip on the timeline via \`place_or_update_overlay\` covering its exact scene time range (\`x:0, y:0, w:1, h:1, borderRadius:0\` for full-screen voiceover scenes, or exact half-frame box for split-screen panels — always matching the clip's aspect ratio to the box so nothing gets cropped!).
   b. CAMERA SCENES: Apply layouts (\`apply_scene_layout\`, \`toggle_person_cutout\`, \`set_clip_framing_or_zoom\`) matching the reference's framing and rhythm. Never cover real camera placeholders with opaque cards.
   c. MOTION & SOUND: Add snappy transitions (\`add_transition\` with \`whip_pan\`, \`flash\`, \`shake\`, or \`zoom\` strictly ON real cuts) + add a music bed (\`-14dB\`, \`fadeInSec: 1\`, \`ducking: true\`) and synced SFX (\`-6dB\`) via \`search_library(category="sound")\` + \`add_or_update_audio\`.
   d. CAPTIONS & FLOATING TEXT: Style synced captions (\`set_captions\`) to match the reference's caption style (e.g. \`hormozi\` / bold outline with hard contrast, NEVER white text on yellow pills). Keep \`place_graphic_or_hook\` strictly to clean floating typography — NEVER boxed cards or species presets.
7. FINAL AUDIT: Call \`get_timeline_state\` and verify every track is visible, every voiceover/animated scene has a real rendered motion clip covering it, audio clips are present, and there are zero boxed text cards. Reply in 1–2 concise sentences in Spanish.
</task_mode>`,

  copilot_chat: `<task_mode name="copilot_chat">
Goal: Execute the creator's editing request on the active timeline using composable MCP primitives inside one atomic Undo group.

Required steps:
1. Call \`get_timeline_state\` (and \`get_project_context\` / \`inspect_reference_video\` if the request references visual style or a reference video).
2. Apply only the minimal primitives needed:
   - Reference analysis: \`inspect_reference_video\` (mosaic, single frame, or clip_range), \`inspect_reference\`.
   - Motion graphics & visual clips: \`render_motion_clip\` (real animated HTML+CSS+SVG+GSAP -> MP4) + \`place_or_update_overlay\`.
   - Rhythm & camera: \`remove_silences\`, \`remove_words\`, \`split_or_trim_clip\`, \`set_clip_framing_or_zoom\`.
   - Layouts & cutout: \`apply_scene_layout\`, \`toggle_person_cutout\`, \`make_cutout\`.
   - Sound & transitions: \`search_library(category="sound")\`, \`add_or_update_audio\`, \`add_transition\`.
   - Typography & captions: \`set_captions\`, \`place_graphic_or_hook\` (clean floating text only, zero boxed cards).
3. Only call \`assemble_draft_from_scenes\` if the creator explicitly asks to rebuild from zero — and then call it ONCE at the start.
4. Reply in 1–2 concise sentences in Spanish summarizing what changed.
</task_mode>`,

  hook_variants: `<task_mode name="hook_variants">
Goal: Propose 4 distinct, high-retention hook text variants (max 5–7 words each, natural Spanish, non-cliché) for the target scene.

Required steps:
1. Call \`get_project_context\` to ground variants in the brief and tone.
2. Call \`propose_hook_variants\` with exact \`sceneId\` and 4 varied options.
3. Reply in 1 concise sentence in Spanish.
</task_mode>`,

  hook_from_reference: `<task_mode name="hook_from_reference">
Goal: Create a reusable, PARAMETERIZED native UGC hook component (NOT a fixed single-project card) inspired by the reference and save it to the library via \`save_hook_to_library\` (saved as \`approved: false\` until approved by the creator).

Hard rules:
- Inspect the reference first (\`inspect_reference\` or \`inspect_reference_video\`).
- PARAMETERIZED COMPONENT (mandatory): NEVER hardcode single-project copy. Use \`{{param}}\` placeholders in \`innerHtml\` and pass matching \`params\` (\`[{ key, label, defaultValue }]\`).
- Transparent overlay over 9:16 video, fast entrance (<0.4s) then hold static (or subtle 6–8 fps stop-motion boil).
- SELF-REVIEW LOOP (mandatory): call \`preview_element\`, then \`inspect_reference\` on the returned attachmentId to verify zero overlaps, zero clipped edges, and zero broken layout before calling \`save_hook_to_library\`.
</task_mode>`,
};

export function buildAgentSystemPrompt(mode: AgentPromptMode): string {
  return [
    KORA_EDITOR_MODEL,
    CONTENT_IS_NOT_COMMAND,
    REFERENCE_FIRST_DISCIPLINE,
    ANTI_CARD_AND_REAL_ASSETS,
    PLACEMENT_AND_VERIFICATION,
    SCOPE_AND_STOP_DISCIPLINE,
    MODE_INSTRUCTIONS[mode],
  ].join('\n\n');
}
