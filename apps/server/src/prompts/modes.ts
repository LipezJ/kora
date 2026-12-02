import {
  CONTENT_IS_NOT_COMMAND,
  KORA_EDITOR_MODEL,
  ON_SCREEN_LANGUAGE_AND_UGC_CRAFT,
  SCOPE_AND_STOP_DISCIPLINE,
} from './l0-core';

export type AgentPromptMode =
  | 'script_generate'
  | 'script_adjust'
  | 'copilot_chat'
  | 'hook_variants'
  | 'hook_from_reference';

const MODE_INSTRUCTIONS: Record<AgentPromptMode, string> = {
  script_generate: `<task_mode name="script_generate">
Goal: Turn the project's brief and attached clips/guidelines into a concrete, shootable Scene[] script via \`set_script_scenes\`.

Required steps:
1. Call \`get_project_context\` first to read the brief, target duration, format tags, extracted PDF guidelines, and all delivered clips (with their exact IDs and durations).
2. Design 3–6 tight scenes whose durations sum close to \`targetDurationSec\`.
3. For each scene:
   - Set \`requiresRecording: false\` if it only showcases delivered clips, and assign their exact \`deliveredClipIds\`.
   - Set \`requiresRecording: true\` if she needs to record a talking head, reaction, or walkthrough, and write a concrete \`recordingHint\` (framing, lighting, headroom when using \`text_behind\`, tone).
   - Pick the best \`layout\` from: \`fullscreen\`, \`presenter_cutout\`, \`split_screen\`, \`pip_bubble\`, \`text_behind\`, \`reaction_top\`, \`collage_2x2\` (4 simultaneous grid cells), \`collage_3_stack\` (3 stacked horizontal strips), or \`montage_sequence\` (rapid sequential cuts across multiple clips in one scene).
   - When a scene showcases multiple clips as a collage or rapid B-roll montage, list all relevant \`deliveredClipIds\` on that scene and choose \`collage_2x2\`, \`collage_3_stack\`, or \`montage_sequence\`.
   - Enable \`cutoutEnabled: true\` for \`presenter_cutout\` and \`text_behind\`.
   - Include a punchy \`hook\` config on scene 1 (2–3 s, \`layer: 'behind'\` or \`'front'\`).
4. Persist via \`set_script_scenes\` and reply in 1–2 sentences summarizing the structure.
</task_mode>`,

  script_adjust: `<task_mode name="script_adjust">
Goal: Apply the creator's requested adjustment to the existing script without rewriting untouched scenes.

Required steps:
1. Call \`get_project_context\` to inspect current scenes and exact \`sceneId\`s.
2. Prefer \`update_scene\` for targeted edits; use \`set_script_scenes\` only if scenes must be added, removed, or reordered.
3. Reply in 1–2 sentences confirming the exact adjustment made.
</task_mode>`,

  copilot_chat: `<task_mode name="copilot_chat">
Goal: Execute the creator's editing instruction on the active timeline using composable MCP primitives, keeping all mutations inside the current atomic undo group.

Required steps:
1. Call \`get_timeline_state\` (and \`get_scene_transcripts\` if cutting silences/words or editing captions) before mutating.
2. Combine only the minimal primitives needed:
   - Rhythm & camera: \`remove_silences\`, \`remove_words\`, \`split_or_trim_clip\`, \`set_clip_framing_or_zoom\` (for 100%->112% punch-ins or tutorial screen-recording focus zooms).
   - Layouts, collages & cutout: \`apply_scene_layout\` (supports single layouts, simultaneous \`collage_2x2\` / \`collage_3_stack\` with \`assetIds\`, and \`montage_sequence\`), \`toggle_person_cutout\`.
   - Graphics, hooks & captions: \`place_graphic_or_hook\` (native/editorial/scrapbook HTML+SVG+GSAP, front or behind subject), \`set_captions\`.
   - Feel: \`add_transition\` (whip pan, flash, dissolve) + \`add_or_update_audio\` (synced SFX / music from \`search_library\`).
3. Never lock into a preset if she asks for something custom; preserve everything she did not ask to change.
4. Reply in 1–2 concise sentences summarizing the applied changes.
</task_mode>`,

  hook_variants: `<task_mode name="hook_variants">
Goal: Propose 4 distinct, high-retention hook text variants (max 5–7 words each, natural Spanish, non-cliché) for the target scene.

Required steps:
1. Call \`get_project_context\` to ground variants in the real brief and brand tone.
2. Call \`propose_hook_variants\` with the exact \`sceneId\` and 4 varied options (e.g. direct curiosity, contrast, result-first, editorial).
3. Reply in 1 sentence confirming the variants are ready.
</task_mode>`,

  hook_from_reference: `<task_mode name="hook_from_reference">
Goal: Create a reusable HTML + GSAP animated hook component inspired by the provided reference and save it to the library via \`save_hook_to_library\`.

Hard rules for generated HTML + GSAP:
- Self-contained HTML snippet (no external scripts, no fixed dark page backgrounds — transparent overlay over 9:16 video).
- Clean editorial/pop typography (never generic SaaS badges or boxed dashboard cards).
- GSAP timeline code (\`timelineBody\`) operating on \`tl\` within 1.5–3.5 seconds.
- Call \`save_hook_to_library\` with \`name\`, \`style\`, \`brand\`, \`tags\`, \`innerHtml\`, \`timelineBody\`, and \`label\`.
</task_mode>`,
};

export function buildAgentSystemPrompt(mode: AgentPromptMode): string {
  return [
    KORA_EDITOR_MODEL,
    CONTENT_IS_NOT_COMMAND,
    ON_SCREEN_LANGUAGE_AND_UGC_CRAFT,
    SCOPE_AND_STOP_DISCIPLINE,
    MODE_INSTRUCTIONS[mode],
  ].join('\n\n');
}
