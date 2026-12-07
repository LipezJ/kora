import fastJsonPatch, { type Operation } from 'fast-json-patch';
import { nanoid } from 'nanoid';
import { basename, join } from 'node:path';
import { emptyEditorDocumentV2 } from '@pireel/studio-engine/editor-document/create';
import type {
  AudioTimelineClip,
  CaptionTimelineClip,
  EditorDocumentV2,
  EditorTrack,
  GraphicTimelineClip,
  MediaTimelineClip,
  NarrativeTimelineClip,
} from '@pireel/studio-engine/editor-document/types';
import {
  libraryBackgroundKind,
  renderParameterizedHookHtml,
  SCENE_LAYOUT_SPECS,
  type CopilotChangeCard,
  type LibraryItem,
  type ManualEditorCommand,
  type Scene,
  type SceneLayoutId,
} from '@kora/shared';
import type { LocalFsStore } from '../storage/fs-store';
import type { ProjectWsHub } from '../ws/hub';
import { probeMediaFile } from '../providers/media-probe';

const DEFAULT_FPS = 60;
const CANVAS_W = 1080;
const CANVAS_H = 1920;

const secToStartFrame = (sec: number, fps = DEFAULT_FPS) => Math.max(0, Math.round(sec * fps));
const secToFrames = (sec: number, fps = DEFAULT_FPS) => Math.max(1, Math.round(sec * fps));
const framesToSec = (frames: number, fps = DEFAULT_FPS) => Number((frames / fps).toFixed(2));

/** Filler narrative asset for graphic-card scenes: no footage, so the
 * preview draws its background and the export renders a color segment.
 * Never registered as a real asset (no file behind it). */
export const CARD_BG_ASSET_ID = '__card_bg';

function ensureTrack(
  doc: EditorDocumentV2,
  role: NonNullable<EditorTrack['role']>,
  type: EditorTrack['type'],
  name: string,
  stackOrder: number,
): EditorTrack {
  let track = doc.timeline.tracks.find((t) => t.role === role);
  if (!track) {
    track = {
      id: `track_${role}`,
      type,
      role,
      name,
      muted: false,
      hidden: false,
      locked: false,
      syncLocked: true,
      stackOrder,
      clips: [],
    };
    doc.timeline.tracks.push(track);
  }
  return track;
}

/**
 * Find or create a dedicated audio track lane by semantic category
 * ('voiceover' | 'music' | 'sfx') with automatic collision avoidance so two
 * audio clips NEVER overlap on the same timeline lane.
 */
function ensureNonOverlappingAudioTrack(
  doc: EditorDocumentV2,
  category: 'voiceover' | 'music' | 'sfx',
  startFrame: number,
  durationFrames: number,
): EditorTrack {
  const meta =
    category === 'voiceover'
      ? { baseId: 'track_voiceover', label: 'Voz en off', baseOrder: 35 }
      : category === 'sfx'
        ? { baseId: 'track_sfx', label: 'SFX', baseOrder: 45 }
        : { baseId: 'track_music', label: 'Música', baseOrder: 40 };

  const endFrame = startFrame + Math.max(1, durationFrames);
  const overlaps = (t: EditorTrack): boolean =>
    t.clips.some(
      (c) =>
        c.enabled !== false &&
        c.startFrame < endFrame &&
        c.startFrame + c.durationFrames > startFrame,
    );

  for (let lane = 1; lane <= 12; lane++) {
    const id = lane === 1 ? meta.baseId : `${meta.baseId}_${lane}`;
    const existing = doc.timeline.tracks.find((t) => t.id === id);
    if (existing) {
      if (!overlaps(existing)) return existing;
      continue;
    }
    const created: EditorTrack = {
      id,
      type: 'audio',
      role: 'music',
      name: lane === 1 ? meta.label : `${meta.label} ${lane}`,
      muted: false,
      hidden: false,
      locked: false,
      syncLocked: true,
      stackOrder: meta.baseOrder + (lane - 1),
      clips: [],
    };
    doc.timeline.tracks.push(created);
    return created;
  }
  return ensureTrack(doc, 'music', 'audio', 'Música', 40);
}

/**
 * Single source of truth for building caption clips for a scene.
 * Priority 1: Real word-level timestamps from Whisper ASR (`selectedTake.words`).
 * Priority 2: Character-weighted pacing across the clip's real `sceneDurationSec`.
 */
/**
 * Keeps managedCaptions locked to their spoken primaryNarrative clips whenever primary clips
 * are reordered, trimmed, sped up, or deleted so captions NEVER drift or break.
 */
function resyncCaptionsWithPrimaryClips(
  doc: EditorDocumentV2,
  prevPrimary: Array<{ id: string; startFrame: number; endFrame: number }>,
): void {
  const capTrack = doc.timeline.tracks.find((t) => t.role === 'managedCaptions');
  const navTrack = doc.timeline.tracks.find((t) => t.role === 'primaryNarrative');
  if (!capTrack || !navTrack || prevPrimary.length === 0) return;

  const nextById = new Map<string, { startFrame: number; endFrame: number }>();
  for (const c of navTrack.clips) {
    nextById.set(c.id, { startFrame: c.startFrame, endFrame: c.startFrame + c.durationFrames });
  }

  const nextCaptions: typeof capTrack.clips = [];
  for (const cap of capTrack.clips) {
    if (cap.kind !== 'caption') {
      nextCaptions.push(cap);
      continue;
    }
    // Find the primary clip that owned this caption before the edit:
    // 1. Match sceneId prefix (cap_<sceneId>_* -> clip_<sceneId>_*)
    let owner: { id: string; startFrame: number; endFrame: number } | undefined;
    const capSceneMatch = cap.id.match(/^cap_([^_]+)_/);
    if (capSceneMatch) {
      owner = prevPrimary.find((p) => p.id.startsWith(`clip_${capSceneMatch[1]}_`));
    }
    // 2. Fallback: find primary clip whose old interval contained the caption start
    if (!owner) {
      const capMid = cap.startFrame + Math.floor(cap.durationFrames / 2);
      owner = prevPrimary.find((p) => capMid >= p.startFrame && capMid < p.endFrame);
    }
    if (!owner) {
      nextCaptions.push(cap);
      continue;
    }

    const updatedOwner = nextById.get(owner.id);
    if (!updatedOwner) {
      // Owner primary clip was deleted -> drop its orphaned managed caption
      continue;
    }

    const delta = updatedOwner.startFrame - owner.startFrame;
    const shiftedStart = Math.max(updatedOwner.startFrame, cap.startFrame + delta);
    if (shiftedStart >= updatedOwner.endFrame) {
      // Caption fell outside trimmed clip end
      continue;
    }
    const maxDur = Math.max(1, updatedOwner.endFrame - shiftedStart);
    cap.startFrame = shiftedStart;
    cap.durationFrames = Math.min(cap.durationFrames, maxDur);
    nextCaptions.push(cap);
  }

  nextCaptions.sort((a, b) => a.startFrame - b.startFrame);
  capTrack.clips = nextCaptions;
}

/**
 * Structural coverage check for AI draft edits. Returns human-readable gaps
 * when the timeline is still a bare assembly (no layouts, no transitions, no
 * audio, no graphics) so the caller can send ONE focused follow-up turn
 * instead of shipping text-only output. Prompts alone don't enforce this.
 */
export function draftEditCoverageGaps(
  doc: EditorDocumentV2,
  opts?: { hasImageRefs?: boolean; hasApprovedAudio?: boolean },
): string[] {
  const gaps: string[] = [];
  const allTracks = doc?.timeline?.tracks ?? [];
  // Clips on hidden tracks are invisible in preview AND export: they count as absent.
  const hiddenWithClips: string[] = [];
  const tracks = allTracks.filter((t) => {
    const track = t as { hidden?: unknown; clips?: unknown[]; name?: unknown };
    const clips = Array.isArray(track?.clips) ? track.clips : [];
    const visible = track?.hidden !== true;
    if (!visible && clips.some((c) => (c as Record<string, unknown> | null)?.enabled !== false)) {
      hiddenWithClips.push(String(track?.name ?? 'pista'));
    }
    return visible;
  });
  if (hiddenWithClips.length > 0) {
    gaps.push(
      `Tracks with clips are HIDDEN so nothing shows (${hiddenWithClips.join(', ')}): unhide them with toggle_track_visibility — hidden work reads as missing work.`,
    );
  }
  let layoutClips = 0;
  let overlayClips = 0;
  let audioClips = 0;
  let hasBed = false;
  let graphicClips = 0;
  let speciesClips = 0;
  let libraryClips = 0;
  let captionClips = 0;
  let cardSegs = 0;
  for (const t of tracks) {
    const clips = (t as { clips?: unknown[] })?.clips ?? [];
    for (const c of clips) {
      const clip = c as Record<string, unknown> | null | undefined;
      if (!clip || clip.enabled === false) continue;
      const kind = clip.kind as string | undefined;
      if (kind === 'narrative') {
        const props = (clip.properties ?? {}) as Record<string, unknown>;
        if (String(props.layoutMode ?? 'fullscreen') !== 'fullscreen') layoutClips += 1;
        if ((clip as unknown as { assetId?: unknown }).assetId === CARD_BG_ASSET_ID) cardSegs += 1;
      } else if (kind === 'media') {
        overlayClips += 1;
      } else if (kind === 'audio') {
        audioClips += 1;
        const dur = (clip as unknown as { durationFrames?: unknown }).durationFrames;
        if (typeof dur === 'number' && dur >= 200) hasBed = true;
      } else if (kind === 'graphic') {
        graphicClips += 1;
        const block = (clip as unknown as { block?: Record<string, unknown> }).block ?? {};
        if (typeof block.species === 'string' && block.species.trim().length > 0) {
          speciesClips += 1;
        }
        if (typeof block.libraryItemId === 'string' && block.libraryItemId.trim().length > 0)
          libraryClips += 1;
      } else if (kind === 'caption') {
        captionClips += 1;
      }
    }
  }
  const transitions = Array.isArray(doc?.timeline?.transitions) ? doc.timeline.transitions.length : 0;
  // Graphic-card scenes (black filler) with no designed full-bleed cover read as dead air:
  // every card segment needs an overlapping library composition.
  {
    const rawFps = (doc as unknown as { canvas?: { fps?: unknown } })?.canvas?.fps;
    const fps = (typeof rawFps === 'number' && rawFps > 0 ? rawFps : 30) || 30;
    const toNum = (v: unknown, fb: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
    const cardRanges: Array<[number, number]> = [];
    const libRanges: Array<[number, number]> = [];
    for (const t of tracks) {
      const clips = (t as { clips?: unknown[] })?.clips ?? [];
      for (const c of clips) {
        const clip = c as Record<string, unknown> | null | undefined;
        if (!clip || clip.enabled === false) continue;
        const kind = clip.kind as string | undefined;
        const s = toNum(clip.startFrame, 0) / fps;
        const e = s + toNum(clip.durationFrames, 0) / fps;
        if (kind === 'narrative' && (clip as unknown as { assetId?: unknown }).assetId === CARD_BG_ASSET_ID) {
          cardRanges.push([s, e]);
        } else if (kind === 'graphic') {
          const block = (clip as unknown as { block?: Record<string, unknown> }).block ?? {};
          if (typeof block.libraryItemId === 'string' && block.libraryItemId.trim().length > 0) {
            libRanges.push([s, e]);
          }
        }
      }
    }
    const uncovered = cardRanges.filter(
      ([cs, ce]) => !libRanges.some(([ls, le]) => ls < ce && le > cs),
    ).length;
    if (uncovered > 0) {
      gaps.push(
        `${uncovered} designed card scene(s) play on a black filler with no composition over them: place a full-bleed library element (hook_from_reference + place_library_element) covering each card's exact range.`,
      );
    }
  }
  if (layoutClips === 0 && overlayClips === 0 && cardSegs === 0) {
    gaps.push(
      'No layouts applied: give talking-head scenes text_behind or presenter_cutout (with cutout ON), demo beats split_screen or pip_bubble, multi-clip beats a collage or montage_sequence.',
    );
  }
  if (transitions < 2) {
    gaps.push(
      `Only ${transitions} transition(s) on the timeline: add at least 2 (whip_pan into reveals, flash on beats, shake on hard cuts), each exactly on a real cut.`,
    );
  }
  if (opts?.hasApprovedAudio !== false && audioClips === 0) {
    gaps.push(
      'No audio edits: if the approved library has suitable sounds, use sound accents or a music bed synced to the edit.',
    );
  } else if (opts?.hasApprovedAudio !== false && !hasBed) {
    gaps.push(
      'Only short SFX on the timeline: consider a music bed if the brief calls for it and the approved library has one.',
    );
  }
  // Species presets (pills, badges, boxed text) are banned outright: every
  // preset looks the same no matter the reference.
  if (speciesClips > 0) {
    gaps.push(
      `${speciesClips} species preset graphic(s) on the timeline — boxed text-card presets are banned, not even one: remove or replace with clean floating typography or a real animated clip via render_motion_clip.`,
    );
  }
  if (captionClips === 0) {
    gaps.push(
      'No captions on the timeline: enable synced captions per scene with set_captions matching the reference style.',
    );
  }
  // Check that audio-only (voiceover) narrative clips have a visual clip covering them on broll.
  {
    const rawFps = (doc as unknown as { canvas?: { fps?: unknown } })?.canvas?.fps;
    const fps = (typeof rawFps === 'number' && rawFps > 0 ? rawFps : 30) || 30;
    const toNum = (v: unknown, fb: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
    const voRanges: Array<[number, number]> = [];
    const visualOverlayRanges: Array<[number, number]> = [];
    for (const t of tracks) {
      const clips = (t as { clips?: unknown[] })?.clips ?? [];
      for (const c of clips) {
        const clip = c as Record<string, unknown> | null | undefined;
        if (!clip || clip.enabled === false) continue;
        const kind = clip.kind as string | undefined;
        const s = toNum(clip.startFrame, 0) / fps;
        const e = s + toNum(clip.durationFrames, 0) / fps;
        const aid = typeof clip.assetId === 'string' ? clip.assetId : '';
        const asset = aid ? (doc.assets as Record<string, { kind?: string } | undefined>)[aid] : undefined;
        if (kind === 'narrative' && asset?.kind === 'audio') {
          voRanges.push([s, e]);
        } else if (kind === 'media' && asset?.kind !== 'audio') {
          visualOverlayRanges.push([s, e]);
        }
      }
    }
    const uncoveredVo = voRanges.filter(
      ([vs, ve]) => !visualOverlayRanges.some(([os, oe]) => os < ve - 0.1 && oe > vs + 0.1),
    ).length;
    if (uncoveredVo > 0) {
      gaps.push(
        `${uncoveredVo} voiceover scene(s) have no visual clip covering them (they show blank/black): generate a real animated motion clip with render_motion_clip matching the reference style and place it with place_or_update_overlay over that exact time range.`,
      );
    }
  }
  return gaps;
}

function buildSceneCaptionClips(
  scene: Scene,
  selectedTake: Scene['takes'][number] | undefined,
  sceneStartFrame: number,
  sceneDurationSec: number,
  fps: number,
): CaptionTimelineClip[] {
  if (!scene.captionsEnabled) return [];
  const chunkSize = 4;
  const out: CaptionTimelineClip[] = [];

  if (selectedTake?.words && selectedTake.words.length > 0) {
    for (let i = 0; i < selectedTake.words.length; i += chunkSize) {
      const chunk = selectedTake.words.slice(i, i + chunkSize);
      const startSec = chunk[0]!.startSec;
      const endSec = Math.max(startSec + 0.2, chunk[chunk.length - 1]!.endSec);
      out.push({
        id: `cap_${scene.id}_${i}`,
        kind: 'caption',
        startFrame: sceneStartFrame + secToStartFrame(startSec, fps),
        durationFrames: Math.max(1, secToFrames(endSec - startSec, fps)),
        enabled: true,
        managed: true,
        anchor: { type: 'timeline' },
        block: {
          text: chunk.map((w) => w.word).join(' '),
          // Relative word windows power karaoke highlight in preview + export.
          words: chunk.map((w) => ({
            w: w.word,
            s: Math.max(0, Number((w.startSec - startSec).toFixed(3))),
            e: Math.max(0.05, Number((w.endSec - startSec).toFixed(3))),
          })),
        } as unknown as CaptionTimelineClip['block'],
      });
    }
    return out;
  }

  const cleanSpoken = scene.spokenText.trim();
  if (!cleanSpoken) return [];

  const tokens = cleanSpoken.split(/\s+/);
  const chunks: string[] = [];
  for (let i = 0; i < tokens.length; i += chunkSize) {
    chunks.push(tokens.slice(i, i + chunkSize).join(' '));
  }

  // Weight each chunk by character length (+ small pause weight) so longer phrases get proportionally more time
  const weights = chunks.map((text) => Math.max(4, text.length + 2));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  let cursorSec = 0;

  chunks.forEach((text, idx) => {
    const durSec = Math.max(0.25, (weights[idx]! / totalWeight) * sceneDurationSec);
    const startSec = cursorSec;
    cursorSec += durSec;
    // Split the chunk window across words by character weight so karaoke
    // works even without Whisper timestamps.
    const toks = text.split(' ');
    const wWeights = toks.map((t) => Math.max(1, t.length));
    const wTotal = wWeights.reduce((a, b) => a + b, 0);
    let wCursor = 0;
    const words = toks.map((t, wi) => {
      const wd = (wWeights[wi]! / wTotal) * durSec;
      const s = wCursor;
      wCursor += wd;
      return { w: t, s: Number(s.toFixed(3)), e: Number(Math.max(s + 0.05, wCursor).toFixed(3)) };
    });
    out.push({
      id: `cap_${scene.id}_${idx}`,
      kind: 'caption',
      startFrame: sceneStartFrame + secToStartFrame(startSec, fps),
      durationFrames: Math.max(1, secToFrames(durSec, fps)),
      enabled: true,
      managed: true,
      anchor: { type: 'timeline' },
      block: {
        text,
        words,
      } as unknown as CaptionTimelineClip['block'],
    });
  });

  return out;
}

export interface TimelineSummary {
  fps: number;
  width: number;
  height: number;
  totalDurationSec: number;
  personFront: boolean;
  tracks: Array<{
    id: string;
    role?: string;
    type: string;
    hidden: boolean;
    muted: boolean;
    clipCount: number;
    clips: Array<{
      id: string;
      kind: string;
      startSec: number;
      durationSec: number;
      assetId?: string;
      personMatte?: boolean;
      pipLayout?: string;
      text?: string;
    }>;
  }>;
}

export class LibraryReuseError extends Error {}

export class DocumentService {
  constructor(
    private readonly store: LocalFsStore,
    private readonly ws: ProjectWsHub,
  ) {}

  async ensureDocument(projectId: string): Promise<EditorDocumentV2> {
    const existing = await this.store.getDocument<EditorDocumentV2>(projectId);
    if (existing) return existing;
    const doc = emptyEditorDocumentV2({ width: CANVAS_W, height: CANVAS_H, fps: DEFAULT_FPS });
    doc.canvas.configured = true;
    await this.store.saveDocument(projectId, doc);
    return doc;
  }

  async commitMutation(
    projectId: string,
    label: string,
    source: 'manual' | 'agent',
    mutator: (doc: EditorDocumentV2) => void,
    undoGroupId?: string,
  ): Promise<{ document: EditorDocumentV2; canUndo: boolean; canRedo: boolean; undoId: string }> {
    const before = await this.ensureDocument(projectId);
    const after = structuredClone(before);
    mutator(after);

    const patches = fastJsonPatch.compare(before, after);
    const inversePatches = fastJsonPatch.compare(after, before);
    const undoId = undoGroupId ?? nanoid(8);

    const stack = await this.store.getUndoStack(projectId);
    if (patches.length > 0) {
      const last = stack.past[stack.past.length - 1];
      if (undoGroupId && last && last.id === undoGroupId) {
        // Merge into the same agent turn's single undo group
        last.patches.push(...patches);
        last.inversePatches = [...inversePatches, ...last.inversePatches];
      } else {
        stack.past.push({ id: undoId, label, patches, inversePatches });
        if (stack.past.length > 50) stack.past.shift();
      }
      stack.future = [];
      await this.store.saveUndoStack(projectId, stack);
    }

    await this.store.saveDocument(projectId, after);
    const canUndo = stack.past.length > 0;
    const canRedo = stack.future.length > 0;
    this.ws.emit(projectId, {
      event: 'document:updated',
      payload: { document: after, canUndo, canRedo, source },
    });
    return { document: after, canUndo, canRedo, undoId };
  }

  async undo(projectId: string, targetGroupId?: string): Promise<{
    document: EditorDocumentV2;
    canUndo: boolean;
    canRedo: boolean;
    undoneId?: string;
  }> {
    const doc = await this.ensureDocument(projectId);
    const stack = await this.store.getUndoStack(projectId);
    if (stack.past.length === 0) {
      return { document: doc, canUndo: false, canRedo: stack.future.length > 0 };
    }

    let current = structuredClone(doc);
    let undoneId: string | undefined;

    while (stack.past.length > 0) {
      const entry = stack.past.pop()!;
      current = fastJsonPatch.applyPatch(current, entry.inversePatches as Operation[], false, false)
        .newDocument;
      stack.future.push(entry);
      undoneId = entry.id;
      if (!targetGroupId || entry.id === targetGroupId) break;
    }

    await this.store.saveUndoStack(projectId, stack);
    await this.store.saveDocument(projectId, current);
    const canUndo = stack.past.length > 0;
    const canRedo = stack.future.length > 0;
    this.ws.emit(projectId, {
      event: 'document:updated',
      payload: { document: current, canUndo, canRedo, source: 'manual' },
    });
    return { document: current, canUndo, canRedo, undoneId };
  }

  async redo(projectId: string): Promise<{
    document: EditorDocumentV2;
    canUndo: boolean;
    canRedo: boolean;
  }> {
    const doc = await this.ensureDocument(projectId);
    const stack = await this.store.getUndoStack(projectId);
    const entry = stack.future.pop();
    if (!entry) {
      return { document: doc, canUndo: stack.past.length > 0, canRedo: false };
    }
    const next = fastJsonPatch.applyPatch(
      structuredClone(doc),
      entry.patches as Operation[],
      false,
      false,
    ).newDocument;
    stack.past.push(entry);
    await this.store.saveUndoStack(projectId, stack);
    await this.store.saveDocument(projectId, next);
    const canUndo = stack.past.length > 0;
    const canRedo = stack.future.length > 0;
    this.ws.emit(projectId, {
      event: 'document:updated',
      payload: { document: next, canUndo, canRedo, source: 'manual' },
    });
    return { document: next, canUndo, canRedo };
  }

  async assembleDraftFromScenes(
    projectId: string,
    opts?: { removeSilences?: boolean; silenceThresholdSec?: number; fresh?: boolean },
    undoGroupId?: string,
  ): Promise<{ document: EditorDocumentV2; sceneClipCount: number; undoId: string }> {
    const meta = await this.store.getProjectMeta(projectId);
    if (!meta) throw new Error('Project not found');

    let sceneClipCount = 0;
    const res = await this.commitMutation(
      projectId,
      'Generar borrador desde escenas',
      'agent',
      (doc) => {
        const fps = doc.canvas.fps || DEFAULT_FPS;
        if (opts?.fresh) {
          const inputIds = [
            ...meta.brief.attachments.map((attachment) => attachment.id),
            ...meta.scenes.flatMap((scene) => scene.takes.map((take) => take.assetId)),
          ];
          const assets = doc.assets;
          Object.assign(doc, emptyEditorDocumentV2({ width: CANVAS_W, height: CANVAS_H, fps }));
          for (const id of inputIds) {
            if (assets[id]) doc.assets[id] = assets[id];
          }
        }
        doc.canvas.width = CANVAS_W;
        doc.canvas.height = CANVAS_H;
        doc.canvas.configured = true;

        // Reset tracks to a clean draft built from scenes
        const primaryTrack = ensureTrack(doc, 'primaryNarrative', 'visual', 'Video principal', 0);
        primaryTrack.clips = [];
        const brollTrack = ensureTrack(doc, 'broll', 'visual', 'Overlay / B-roll', 10);
        brollTrack.clips = [];
        const graphicsTrack = ensureTrack(doc, 'graphics', 'graphics', 'Hooks y texto', 20);
        graphicsTrack.clips = [];
        const captionsTrack = ensureTrack(doc, 'managedCaptions', 'caption', 'Subtítulos', 30);
        captionsTrack.clips = [];

        doc.semantics.scenes = [];
        doc.semantics.managedCaptionTrackId = captionsTrack.id;

        const attachmentsById = new Map(meta.brief.attachments.map((a) => [a.id, a]));
        let cursorFrame = 0;

        for (const scene of [...meta.scenes].sort((a, b) => a.order - b.order)) {
          const selectedTake = scene.takes.find((t) => t.selected);
          const delivered = scene.deliveredClipIds
            .map((id) => attachmentsById.get(id))
            .filter((a): a is NonNullable<typeof a> => Boolean(a));

          const layoutSpec = SCENE_LAYOUT_SPECS[scene.layout];
          const useCutout = scene.cutoutEnabled || layoutSpec.defaultCutoutEnabled;
          // Voice-over: visuals run delivered/B-roll only; the take's audio
          // carries the voice (added on the audio track below).
          const isVoiceover = scene.voiceover === true && !!selectedTake && delivered.length > 0;
          const visualTake = isVoiceover ? undefined : selectedTake;
          // Graphic card: full-screen designed moment with no footage. The
          // filler narrative clip keeps timing contiguous for ripple edits.
          const isCardScene = scene.graphicCard === true;
          const sceneStartFrame = cursorFrame;
          const sceneDurationSec = Math.max(
            0.5,
            selectedTake?.durationSec || delivered[0]?.durationSec || scene.targetDurationSec,
          );
          const sceneDurationFrames = secToFrames(sceneDurationSec, fps);
          const sceneClipIds: string[] = [];

          // Register delivered clips
          for (const att of delivered) {
            if (!doc.assets[att.id]) {
              doc.assets[att.id] = {
                id: att.id,
                kind: att.kind === 'image' ? 'image' : 'video',
                label: att.label,
                locator: { remoteUrl: `/api/projects/${projectId}/${att.filePath}` },
                metadata: {
                  durationSec: att.durationSec,
                  width: att.width,
                  height: att.height,
                  hasAudio: att.kind === 'video',
                },
              };
            }
          }

          // Register ALL takes for the scene so multi-take montages/collages work seamlessly
          for (const tk of scene.takes) {
            if (!doc.assets[tk.assetId]) {
              const isAudioTake =
                /\.(m4a|mp3|wav|ogg|aac)$/i.test(tk.filePath) ||
                (scene.voiceover === true && /\.webm$/i.test(tk.filePath));
              doc.assets[tk.assetId] = {
                id: tk.assetId,
                kind: isAudioTake ? 'audio' : 'video',
                label: isAudioTake ? `${scene.title} (voz en off)` : `${scene.title} (toma)`,
                locator: { remoteUrl: `/api/projects/${projectId}/${tk.filePath}` },
                metadata: {
                  durationSec: tk.durationSec,
                  hasAudio: true,
                  transcriptText: tk.transcriptText,
                },
              };
            }
          }

          // Collect ordered pool of scene assets (selected take + delivered clips + any extra takes).
          // Voice-over scenes exclude takes from visuals entirely.
          const sceneAssetPool: Array<{ id: string; durationSec: number }> = [];
          const seenPool = new Set<string>();
          if (visualTake) {
            sceneAssetPool.push({
              id: visualTake.assetId,
              durationSec: visualTake.durationSec || sceneDurationSec,
            });
            seenPool.add(visualTake.assetId);
          }
          for (const att of delivered) {
            if (!seenPool.has(att.id)) {
              sceneAssetPool.push({
                id: att.id,
                durationSec: att.durationSec || sceneDurationSec,
              });
              seenPool.add(att.id);
            }
          }
          for (const tk of scene.takes) {
            if (!isVoiceover && !seenPool.has(tk.assetId)) {
              sceneAssetPool.push({
                id: tk.assetId,
                durationSec: tk.durationSec || sceneDurationSec,
              });
              seenPool.add(tk.assetId);
            }
          }

          const isSimultaneousCollage = Boolean(layoutSpec.collageBoxes?.length);
          const isSequentialMontage =
            Boolean(layoutSpec.sequentialMontage) ||
            (!scene.requiresRecording && !isSimultaneousCollage && delivered.length > 1);

          if (isCardScene) {
            // Graphic card: filler clip keeps timing contiguous; preview draws
            // its background (no asset behind the id) and export renders color.
            const clipId = `clip_${scene.id}_main`;
            const clip: NarrativeTimelineClip = {
              id: clipId,
              kind: 'narrative',
              assetId: CARD_BG_ASSET_ID,
              startFrame: sceneStartFrame,
              durationFrames: sceneDurationFrames,
              sourceInSec: 0,
              sourceOutSec: sceneDurationSec,
              enabled: true,
              properties: {
                treatment: 'full',
              },
            };
            primaryTrack.clips.push(clip);
            sceneClipIds.push(clipId);
            sceneClipCount += 1;
          } else if (isSequentialMontage && sceneAssetPool.length > 1) {
            // Sequential montage: divide sceneDurationFrames across all scene clips back-to-back
            const segCount = sceneAssetPool.length;
            let segCursor = sceneStartFrame;
            sceneAssetPool.forEach((item, segIdx) => {
              const isLast = segIdx === segCount - 1;
              const segFrames = isLast
                ? Math.max(1, sceneStartFrame + sceneDurationFrames - segCursor)
                : Math.max(1, Math.round(sceneDurationFrames / segCount));
              const segDurSec = framesToSec(segFrames, fps);
              const clipId = segIdx === 0 ? `clip_${scene.id}_main` : `clip_${scene.id}_seg_${segIdx}`;
              const clip: NarrativeTimelineClip = {
                id: clipId,
                kind: 'narrative',
                assetId: item.id,
                startFrame: segCursor,
                durationFrames: segFrames,
                sourceInSec: 0,
                sourceOutSec: Math.min(segDurSec, item.durationSec || segDurSec),
                enabled: true,
                properties: {
                  treatment: 'full',
                  ...(useCutout ? { personMatte: true } : {}),
                  ...(isVoiceover ? { audioMuted: true } : {}),
                },
              };
              primaryTrack.clips.push(clip);
              sceneClipIds.push(clipId);
              sceneClipCount += 1;
              segCursor += segFrames;
            });
          } else {
            // Place primary clip (creator take, delivered clip, or canvas bg for 100% voiceover/motion scenes)
            const primaryAssetId = visualTake?.assetId ?? delivered[0]?.id ?? CARD_BG_ASSET_ID;
            if (primaryAssetId) {
              const clipId = `clip_${scene.id}_main`;
              const clip: NarrativeTimelineClip = {
                id: clipId,
                kind: 'narrative',
                assetId: primaryAssetId,
                startFrame: sceneStartFrame,
                durationFrames: sceneDurationFrames,
                sourceInSec: 0,
                sourceOutSec: sceneDurationSec,
                enabled: true,
                properties: {
                  treatment: 'full',
                  ...(useCutout ? { personMatte: true } : {}),
                  ...(isVoiceover ? { audioMuted: true } : {}),
                },
              };
              primaryTrack.clips.push(clip);
              sceneClipIds.push(clipId);
              sceneClipCount += 1;
            }

            if (isSimultaneousCollage && layoutSpec.collageBoxes && sceneAssetPool.length > 0) {
              // Simultaneous multi-cell collage (2x2 or 3-stack): place each cell on its own broll track
              layoutSpec.collageBoxes.forEach((cellBox, cellIdx) => {
                const chosen = sceneAssetPool[cellIdx % sceneAssetPool.length]!;
                const cellTrackId = cellIdx === 0 ? brollTrack.id : `track_broll_cell_${cellIdx + 1}`;
                let cellTrack = doc.timeline.tracks.find((t) => t.id === cellTrackId);
                if (!cellTrack) {
                  cellTrack = {
                    id: cellTrackId,
                    type: 'visual',
                    role: 'broll',
                    name: `Collage ${cellIdx + 1}`,
                    stackOrder: 10 + cellIdx,
                    muted: false,
                    hidden: false,
                    locked: false,
                    syncLocked: true,
                    clips: [],
                  };
                  doc.timeline.tracks.push(cellTrack);
                }
                const cellClipId = `clip_${scene.id}_cell_${cellIdx}`;
                const cellClip: MediaTimelineClip = {
                  id: cellClipId,
                  kind: 'media',
                  assetId: chosen.id,
                  startFrame: sceneStartFrame,
                  durationFrames: sceneDurationFrames,
                  sourceInSec: 0,
                  sourceOutSec: Math.min(sceneDurationSec, chosen.durationSec || sceneDurationSec),
                  enabled: true,
                  box: { x: cellBox.x, y: cellBox.y, w: cellBox.w, h: cellBox.h },
                  pipLayout: {
                    layout: 'inset',
                    borderRadius: cellBox.borderRadius ?? 10,
                  } as unknown as MediaTimelineClip['pipLayout'],
                  video: {
                    treatment: 'full',
                    audioMuted: true,
                  },
                };
                cellTrack.clips.push(cellClip);
                sceneClipIds.push(cellClipId);
              });
            } else if (visualTake && delivered[0] && layoutSpec.pipLayout) {
              // Composite 2-layer layout (presenter_cutout, split_screen, pip_bubble, reaction_top)
              const overlayClipId = `clip_${scene.id}_delivered`;
              const overlayClip: MediaTimelineClip = {
                id: overlayClipId,
                kind: 'media',
                assetId: delivered[0].id,
                startFrame: sceneStartFrame,
                durationFrames: sceneDurationFrames,
                sourceInSec: 0,
                sourceOutSec: Math.min(sceneDurationSec, delivered[0].durationSec || sceneDurationSec),
                enabled: true,
                pipLayout: layoutSpec.pipLayout,
                video: {
                  treatment: 'full',
                  audioMuted: true,
                  ...(useCutout ? { personMatte: true } : {}),
                },
              };
              brollTrack.clips.push(overlayClip);
              sceneClipIds.push(overlayClipId);
            }
          }

          // Voice-over: the take's audio carries the voice on the audio track
          // while muted delivered visuals play on screen.
          if (isVoiceover && selectedTake) {
            const voiceTrack = ensureNonOverlappingAudioTrack(
              doc,
              'voiceover',
              sceneStartFrame,
              sceneDurationFrames,
            );
            voiceTrack.clips.push({
              id: `clip_${scene.id}_vo`,
              kind: 'audio',
              assetId: selectedTake.assetId,
              startFrame: sceneStartFrame,
              durationFrames: sceneDurationFrames,
              sourceInSec: 0,
              enabled: true,
              anchor: { type: 'timeline' },
              properties: { volumeDb: 0 } as unknown as AudioTimelineClip['properties'],
            });
            sceneClipIds.push(`clip_${scene.id}_vo`);
          }

          // Text-behind-person global flag
          if (layoutSpec.personFront || scene.hook?.layer === 'behind') {
            doc.appearance.personFx = {
              ...(doc.appearance.personFx ?? {}),
              personFront: true,
            };
          }

          // Hook graphic overlay
          if (scene.hook?.text) {
            const hookClipId = `clip_${scene.id}_hook`;
            const hookClip: GraphicTimelineClip = {
              id: hookClipId,
              kind: 'graphic',
              startFrame: sceneStartFrame,
              durationFrames: Math.min(sceneDurationFrames, secToFrames(3, fps)),
              enabled: true,
              anchor: { type: 'timeline' },
              block: {
                text: scene.hook.text,
                style: scene.hook.styleId,
                personLayer: scene.hook.layer === 'behind' ? 'behind' : 'front',
              } as unknown as GraphicTimelineClip['block'],
            };
            graphicsTrack.clips.push(hookClip);
            sceneClipIds.push(hookClipId);
          }

          // Captions using single source of truth (Whisper words or real-duration weighted pacing)
          const sceneCaps = buildSceneCaptionClips(
            scene,
            selectedTake,
            sceneStartFrame,
            sceneDurationSec,
            fps,
          );
          captionsTrack.clips.push(...sceneCaps);

          doc.semantics.scenes.push({
            id: scene.id,
            clipIds: sceneClipIds,
            label: scene.title,
            purpose: scene.recordingHint,
          });

          cursorFrame += sceneDurationFrames;
        }

        // Optional silence trimming pass on primary narrative clips
        if (opts?.removeSilences) {
          this.removeSilencesInPlace(doc, meta.scenes, opts.silenceThresholdSec ?? 0.6);
        }
      },
      undoGroupId,
    );

    if (meta.status !== 'editing' && meta.status !== 'exported') {
      meta.status = 'editing';
      await this.store.saveProjectMeta(meta);
    }

    return { document: res.document, sceneClipCount, undoId: res.undoId };
  }

  private removeSilencesInPlace(
    doc: EditorDocumentV2,
    scenes: Array<{ id: string; takes: Array<{ assetId: string; selected: boolean; words?: Array<{ startSec: number; endSec: number }> }> }>,
    thresholdSec: number,
  ): number {
    const fps = doc.canvas.fps || DEFAULT_FPS;
    const primary = doc.timeline.tracks.find((t) => t.id === doc.semantics.primaryNarrativeTrackId);
    if (!primary) return 0;

    const wordsByAsset = new Map<string, Array<{ startSec: number; endSec: number }>>();
    for (const s of scenes) {
      const t = s.takes.find((x) => x.selected);
      if (t?.words && t.words.length > 0) wordsByAsset.set(t.assetId, t.words);
    }

    let trimmedCount = 0;
    let cursor = 0;
    for (const clip of primary.clips) {
      if (clip.kind === 'narrative') {
        const words = wordsByAsset.get(clip.assetId);
        if (words && words.length > 0) {
          const leadIn = words[0]!.startSec;
          const tailOut = words[words.length - 1]!.endSec;
          if (leadIn > thresholdSec) {
            clip.sourceInSec = Math.max(0, Number((leadIn - 0.1).toFixed(2)));
            trimmedCount += 1;
          }
          if (clip.sourceOutSec - tailOut > thresholdSec) {
            clip.sourceOutSec = Number((tailOut + 0.15).toFixed(2));
            trimmedCount += 1;
          }
          clip.durationFrames = secToFrames(Math.max(0.2, clip.sourceOutSec - clip.sourceInSec), fps);
        }
      }
      clip.startFrame = cursor;
      cursor += clip.durationFrames;
    }
    return trimmedCount;
  }

  async addProjectVoiceover(
    projectId: string,
    asset: EditorDocumentV2['assets'][string],
    startSec: number,
  ) {
    return this.commitMutation(projectId, 'Voz en off añadida', 'manual', (doc) => {
      doc.assets[asset.id] = asset;
      const fps = doc.canvas.fps || DEFAULT_FPS;
      const startFrame = secToStartFrame(startSec, fps);
      const durationFrames = secToFrames(asset.metadata.durationSec ?? 10, fps);
      const track = ensureNonOverlappingAudioTrack(doc, 'voiceover', startFrame, durationFrames);
      track.clips.push({
        id: `aud_${nanoid(6)}`,
        kind: 'audio',
        assetId: asset.id,
        startFrame,
        durationFrames,
        sourceInSec: 0,
        enabled: true,
        anchor: { type: 'timeline' },
        properties: { volumeDb: 0 },
      });
    });
  }

  async applyManualCommand(
    projectId: string,
    cmd: ManualEditorCommand,
    source: 'manual' | 'agent' = 'manual',
    undoGroupId?: string,
  ): Promise<{
    document: EditorDocumentV2;
    canUndo: boolean;
    canRedo: boolean;
    card?: CopilotChangeCard;
  }> {
    let card: CopilotChangeCard | undefined;

    const libraryCategory = cmd.type === 'add_audio_from_library' ? 'sound'
      : cmd.type === 'add_overlay_from_library' ? 'background'
      : cmd.type === 'add_element_from_library' ? 'hook'
      : null;
    let libraryItem: LibraryItem | undefined;
    if (libraryCategory && 'libraryItemId' in cmd) {
      const { items } = await this.store.listLibrary({ category: libraryCategory });
      libraryItem = items.find((item) => item.id === cmd.libraryItemId);
      if (!libraryItem) throw new LibraryReuseError(`Library item not found: ${cmd.libraryItemId}`);
      if (libraryItem.approved !== true) {
        throw new LibraryReuseError('Aprueba el recurso en Librería antes de usarlo en un proyecto.');
      }
    }

    // Resolve library HTML elements BEFORE the (sync) mutation: custom elements
    // are never synthesized, they always come from the user's library.
    let resolvedElement: { html: string; label: string; timelineBody: string; lottieJson: string } | null = null;
    // Resolve real audio durations BEFORE the (sync) mutation, or short SFX
    // would stretch the timeline and the export with a 30s fallback.
    let resolvedAudioDurSec: number | null = null;
    if (cmd.type === 'add_element_from_library') {
      const item = libraryItem;
      const rawHtml = item?.element?.innerHtml?.trim() ?? '';
      const html = rawHtml
        ? renderParameterizedHookHtml(rawHtml, item?.element?.params, cmd.params)
        : '';
      const lottieJson = item?.element?.lottieJson?.trim() ?? '';
      if (!item || (!html && !lottieJson)) {
        throw new Error(`Library element not found: ${cmd.libraryItemId}`);
      }
      resolvedElement = {
        html,
        label: item.name,
        timelineBody: item.element?.timelineBody ?? '',
        lottieJson,
      };
    }
    let resolvedReplaceAtt:
      | { id: string; kind: 'video' | 'image'; label: string; filePath: string; durationSec?: number; width?: number; height?: number }
      | undefined;
    if (cmd.type === 'replace_clip_asset') {
      const metaRep = await this.store.getProjectMeta(projectId);
      const att = metaRep?.brief.attachments.find((a) => a.id === cmd.assetId);
      if (att && att.filePath && (att.kind === 'video' || att.kind === 'image')) {
        resolvedReplaceAtt = {
          id: att.id,
          kind: att.kind,
          label: att.label,
          filePath: att.filePath,
          durationSec: att.durationSec,
          width: att.width,
          height: att.height,
        };
      }
    }
    let resolvedAudioItem: { id: string; name: string; filePath?: string } | undefined;
    if (cmd.type === 'add_audio_from_library') {
      try {
        const item = libraryItem;
        if (item) {
          resolvedAudioItem = { id: item.id, name: item.name, filePath: item.filePath };
        }
        if (item?.durationSec && item.durationSec > 0) {
          resolvedAudioDurSec = item.durationSec;
        } else if (item?.filePath) {
          const probed = await probeMediaFile(join(this.store.libraryAssetsDir, basename(item.filePath)));
          if (probed.durationSec && probed.durationSec > 0) resolvedAudioDurSec = probed.durationSec;
        }
      } catch {
        /* fall back to 30s */
      }
    }

    const res = await this.commitMutation(
      projectId,
      `cmd:${cmd.type}`,
      source,
      (doc) => {
        const fps = doc.canvas.fps || DEFAULT_FPS;

        switch (cmd.type) {
          case 'toggle_track_visibility': {
            const track = doc.timeline.tracks.find((t) => t.id === cmd.trackId);
            if (track) track.hidden = cmd.hidden;
            break;
          }
          case 'toggle_track_mute': {
            const track = doc.timeline.tracks.find((t) => t.id === cmd.trackId);
            if (track) track.muted = cmd.muted;
            break;
          }
          case 'trim_clip': {
            for (const track of doc.timeline.tracks) {
              const idx = track.clips.findIndex((c) => c.id === cmd.clipId);
              if (idx === -1) continue;
              const clip = track.clips[idx]!;
              const prevDur = framesToSec(clip.durationFrames, fps);
              const prevDurationFrames = clip.durationFrames;

              if (clip.kind === 'narrative' || clip.kind === 'media') {
                const assetMaxDur = doc.assets[clip.assetId]?.metadata.durationSec;
                if (cmd.sourceInSec !== undefined) {
                  clip.sourceInSec = Math.max(0, cmd.sourceInSec);
                }
                if (cmd.sourceOutSec !== undefined) {
                  clip.sourceOutSec =
                    assetMaxDur && assetMaxDur > 0
                      ? Math.min(assetMaxDur, Math.max(clip.sourceInSec + 0.2, cmd.sourceOutSec))
                      : Math.max(clip.sourceInSec + 0.2, cmd.sourceOutSec);
                } else if (assetMaxDur && assetMaxDur > 0 && clip.sourceOutSec > assetMaxDur) {
                  clip.sourceOutSec = assetMaxDur;
                }
                const speed =
                  clip.kind === 'narrative'
                    ? Number((clip.properties as Record<string, unknown>).speed ?? 1) || 1
                    : 1;
                const maxTimelineDur =
                  assetMaxDur && assetMaxDur > 0
                    ? Math.max(0.2, (assetMaxDur - clip.sourceInSec) / speed)
                    : undefined;
                const rawNextDur =
                  cmd.durationSec !== undefined
                    ? Math.max(0.2, cmd.durationSec)
                    : Math.max(0.2, (clip.sourceOutSec - clip.sourceInSec) / speed);
                const nextDur =
                  maxTimelineDur !== undefined ? Math.min(maxTimelineDur, rawNextDur) : rawNextDur;
                clip.durationFrames = secToFrames(nextDur, fps);
                if (track.role === 'primaryNarrative') {
                  const frameDelta = clip.durationFrames - prevDurationFrames;
                  for (let i = idx + 1; i < track.clips.length; i++) {
                    track.clips[i]!.startFrame = Math.max(
                      0,
                      track.clips[i]!.startFrame + frameDelta,
                    );
                  }
                } else if (cmd.startSec !== undefined) {
                  clip.startFrame = secToStartFrame(cmd.startSec, fps);
                }
                card = {
                  id: nanoid(6),
                  icon: 'cut',
                  title: 'Clip recortado',
                  detail: `${prevDur} s a ${nextDur.toFixed(1)} s`,
                  jumpToSec: framesToSec(clip.startFrame, fps),
                };
              } else {
                // Universal trim for graphic, caption, and audio clips
                if (cmd.startSec !== undefined) {
                  clip.startFrame = secToStartFrame(cmd.startSec, fps);
                }
                if (cmd.durationSec !== undefined) {
                  clip.durationFrames = Math.max(
                    secToFrames(0.2, fps),
                    secToFrames(cmd.durationSec, fps),
                  );
                }
                if (clip.kind === 'audio' && cmd.sourceInSec !== undefined) {
                  clip.sourceInSec = Math.max(0, cmd.sourceInSec);
                }
                card = {
                  id: nanoid(6),
                  icon: 'cut',
                  title: 'Duración ajustada',
                  detail: `${prevDur} s a ${framesToSec(clip.durationFrames, fps).toFixed(1)} s`,
                  jumpToSec: framesToSec(clip.startFrame, fps),
                };
              }
            }
            break;
          }
          case 'duplicate_clip': {
            for (const track of doc.timeline.tracks) {
              const idx = track.clips.findIndex((c) => c.id === cmd.clipId);
              if (idx === -1) continue;
              const orig = track.clips[idx]!;
              const clone = structuredClone(orig);
              clone.id = `${orig.id}_dup_${nanoid(4)}`;
              clone.startFrame = orig.startFrame + orig.durationFrames;

              if (track.role === 'primaryNarrative') {
                track.clips.splice(idx + 1, 0, clone);
                let cursor = 0;
                for (const c of track.clips) {
                  c.startFrame = cursor;
                  cursor += c.durationFrames;
                }
              } else {
                // Ensure non-overlap on secondary tracks
                const others = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
                let candidate = clone.startFrame;
                for (const other of others) {
                  const otherEnd = other.startFrame + other.durationFrames;
                  if (candidate < otherEnd && candidate + clone.durationFrames > other.startFrame) {
                    candidate = otherEnd;
                  }
                }
                clone.startFrame = candidate;
                track.clips.push(clone);
                track.clips.sort((a, b) => a.startFrame - b.startFrame);
              }
              card = {
                id: nanoid(6),
                icon: 'layout',
                title: 'Clip duplicado',
                detail: `${framesToSec(clone.durationFrames, fps).toFixed(1)} s`,
                jumpToSec: framesToSec(clone.startFrame, fps),
              };
              break;
            }
            break;
          }
          case 'replace_clip_asset': {
            if (resolvedReplaceAtt && !doc.assets[cmd.assetId]) {
              doc.assets[cmd.assetId] = {
                id: resolvedReplaceAtt.id,
                kind: resolvedReplaceAtt.kind,
                label: resolvedReplaceAtt.label || resolvedReplaceAtt.id,
                locator: {
                  remoteUrl: `/api/projects/${projectId}/media/${basename(resolvedReplaceAtt.filePath)}`,
                },
                metadata: {
                  durationSec: resolvedReplaceAtt.durationSec ?? 5,
                  ...(resolvedReplaceAtt.width ? { width: resolvedReplaceAtt.width } : {}),
                  ...(resolvedReplaceAtt.height ? { height: resolvedReplaceAtt.height } : {}),
                  hasAudio: resolvedReplaceAtt.kind === 'video',
                },
              };
            }
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === cmd.clipId);
              if (clip && (clip.kind === 'narrative' || clip.kind === 'media')) {
                clip.assetId = cmd.assetId;
                clip.sourceInSec = 0;
                clip.sourceOutSec = framesToSec(clip.durationFrames, fps);
                card = {
                  id: nanoid(6),
                  icon: 'layout',
                  title: 'Clip reemplazado',
                  detail: doc.assets[cmd.assetId]?.label ?? cmd.assetId,
                  jumpToSec: framesToSec(clip.startFrame, fps),
                };
                break;
              }
            }
            break;
          }
          case 'set_clip_speed': {
            for (const track of doc.timeline.tracks) {
              const idx = track.clips.findIndex((c) => c.id === cmd.clipId);
              if (idx === -1) continue;
              const clip = track.clips[idx]!;
              if (clip.kind === 'narrative') {
                const prevDurationFrames = clip.durationFrames;
                (clip.properties as Record<string, unknown>).speed = cmd.speed;
                const sourceSpan = Math.max(0.2, clip.sourceOutSec - clip.sourceInSec);
                const nextDurSec = Math.max(0.2, sourceSpan / cmd.speed);
                clip.durationFrames = secToFrames(nextDurSec, fps);
                if (track.role === 'primaryNarrative') {
                  const frameDelta = clip.durationFrames - prevDurationFrames;
                  for (let i = idx + 1; i < track.clips.length; i++) {
                    track.clips[i]!.startFrame = Math.max(
                      0,
                      track.clips[i]!.startFrame + frameDelta,
                    );
                  }
                }
                card = {
                  id: nanoid(6),
                  icon: 'cut',
                  title: 'Velocidad ajustada',
                  detail: `${cmd.speed}x`,
                  jumpToSec: framesToSec(clip.startFrame, fps),
                };
                break;
              }
            }
            break;
          }
          case 'set_clip_framing': {
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === cmd.clipId);
              if (clip?.kind === 'narrative') {
                const props = clip.properties as Record<string, unknown>;
                const prev = (props.framing as Record<string, number> | undefined) ?? {
                  zoom: 1,
                  x: 0,
                  y: 0,
                  rotation: 0,
                };
                props.framing = {
                  zoom: cmd.zoom ?? prev.zoom ?? 1,
                  x: cmd.x ?? prev.x ?? 0,
                  y: cmd.y ?? prev.y ?? 0,
                  rotation: cmd.rotation ?? prev.rotation ?? 0,
                };
                card = {
                  id: nanoid(6),
                  icon: 'layout',
                  title: 'Encuadre actualizado',
                  detail: `${Math.round(((props.framing as { zoom: number }).zoom ?? 1) * 100)}%`,
                  jumpToSec: framesToSec(clip.startFrame, fps),
                };
                break;
              }
            }
            break;
          }
          case 'set_clip_mute': {
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === cmd.clipId);
              if (!clip) continue;
              if (clip.kind === 'narrative') {
                (clip.properties as Record<string, unknown>).audioMuted = cmd.muted;
              } else if (clip.kind === 'media') {
                clip.video = { ...(clip.video ?? { treatment: 'full' }), audioMuted: cmd.muted };
              } else if (clip.kind === 'audio') {
                (clip as unknown as Record<string, unknown>).muted = cmd.muted;
              }
              card = {
                id: nanoid(6),
                icon: 'audio',
                title: cmd.muted ? 'Clip silenciado' : 'Sonido activado',
                detail: 'Audio individual',
                jumpToSec: framesToSec(clip.startFrame, fps),
              };
              break;
            }
            break;
          }
          case 'set_transition': {
            const timelineAny = doc.timeline as unknown as {
              transitions?: Array<{ id: string; atSec: number; durationSec: number; effect: string }>;
            };
            const list = Array.isArray(timelineAny.transitions) ? [...timelineAny.transitions] : [];
            const filtered = list.filter((t) => Math.abs(t.atSec - cmd.atSec) > 0.12);
            if (cmd.effect !== 'none') {
              filtered.push({
                id: `tr_${nanoid(5)}`,
                atSec: Number(cmd.atSec.toFixed(2)),
                durationSec: cmd.durationSec ?? 0.35,
                effect: cmd.effect,
              });
            }
            timelineAny.transitions = filtered;
            card = {
              id: nanoid(6),
              icon: 'layout',
              title: cmd.effect === 'none' ? 'Transición eliminada' : 'Transición aplicada',
              detail: cmd.effect === 'none' ? 'Corte directo' : cmd.effect,
              jumpToSec: cmd.atSec,
            };
            break;
          }
          case 'split_clip': {
            const splitFrame = secToFrames(cmd.atSec, fps);
            for (const track of doc.timeline.tracks) {
              const idx = track.clips.findIndex((c) => c.id === cmd.clipId);
              if (idx === -1) continue;
              const clip = track.clips[idx]!;
              if (
                (clip.kind === 'narrative' || clip.kind === 'media') &&
                splitFrame > clip.startFrame &&
                splitFrame < clip.startFrame + clip.durationFrames
              ) {
                const leftFrames = splitFrame - clip.startFrame;
                const rightFrames = clip.durationFrames - leftFrames;
                const splitSourceSec = clip.sourceInSec + leftFrames / fps;
                const rightClip = structuredClone(clip);
                rightClip.id = `${clip.id}_b_${nanoid(4)}`;
                rightClip.startFrame = splitFrame;
                rightClip.durationFrames = rightFrames;
                rightClip.sourceInSec = Number(splitSourceSec.toFixed(3));
                clip.durationFrames = leftFrames;
                clip.sourceOutSec = Number(splitSourceSec.toFixed(3));
                track.clips.splice(idx + 1, 0, rightClip);
                card = {
                  id: nanoid(6),
                  icon: 'cut',
                  title: 'Clip dividido',
                  detail: `Corte en ${cmd.atSec.toFixed(1)} s`,
                  jumpToSec: cmd.atSec,
                };
              }
            }
            break;
          }
          case 'delete_clip': {
            for (const track of doc.timeline.tracks) {
              const idx = track.clips.findIndex((c) => c.id === cmd.clipId);
              if (idx === -1) continue;
              const prevPrimary =
                track.role === 'primaryNarrative'
                  ? track.clips.map((c) => ({
                      id: c.id,
                      startFrame: c.startFrame,
                      endFrame: c.startFrame + c.durationFrames,
                    }))
                  : [];
              const removed = track.clips.splice(idx, 1)[0]!;
              if (cmd.ripple) {
                for (let i = idx; i < track.clips.length; i++) {
                  track.clips[i]!.startFrame = Math.max(
                    0,
                    track.clips[i]!.startFrame - removed.durationFrames,
                  );
                }
              }
              if (track.role === 'primaryNarrative') {
                resyncCaptionsWithPrimaryClips(doc, prevPrimary);
              }
              card = {
                id: nanoid(6),
                icon: 'cut',
                title: 'Clip eliminado',
                detail: `${framesToSec(removed.durationFrames, fps)} s removidos`,
                jumpToSec: framesToSec(removed.startFrame, fps),
              };
            }
            break;
          }
          case 'move_clip': {
            let sourceTrack: (typeof doc.timeline.tracks)[number] | undefined;
            let sourceIdx = -1;
            for (const track of doc.timeline.tracks) {
              const idx = track.clips.findIndex((c) => c.id === cmd.clipId);
              if (idx !== -1) {
                sourceTrack = track;
                sourceIdx = idx;
                break;
              }
            }
            if (!sourceTrack || sourceIdx === -1) break;

            const navBefore = doc.timeline.tracks
              .find((t) => t.role === 'primaryNarrative')
              ?.clips.map((c) => ({
                id: c.id,
                startFrame: c.startFrame,
                endFrame: c.startFrame + c.durationFrames,
              })) ?? [];

            const clip = sourceTrack.clips[sourceIdx]!;
            const targetStartFrame = secToStartFrame(cmd.startSec, fps);

            // Strict Edits track model:
            // - Primary narrative clips ONLY reorder horizontally on primaryNarrative (never extracted to overlays).
            // - Secondary overlay (media) clips ONLY move across broll lanes or create a new broll lane (never into primaryNarrative).
            let destTrack = sourceTrack;
            if (sourceTrack.role === 'primaryNarrative') {
              destTrack = sourceTrack;
            } else if (cmd.trackId === '__new_track__' || cmd.trackId === '__new_overlay__') {
              const newRole = cmd.trackId === '__new_overlay__' ? 'broll' : sourceTrack.role;
              const newType = cmd.trackId === '__new_overlay__' ? 'visual' : sourceTrack.type;
              const sameRoleCount = doc.timeline.tracks.filter((t) => t.role === newRole).length;
              const newTrack: EditorTrack = {
                id: `trk_${newRole}_${nanoid(4)}`,
                name: `${sourceTrack.name} ${sameRoleCount + 1}`,
                role: newRole,
                type: newType,
                stackOrder: (sourceTrack.stackOrder ?? 10) + 1,
                muted: false,
                hidden: false,
                locked: false,
                syncLocked: true,
                clips: [],
              };
              doc.timeline.tracks.push(newTrack);
              destTrack = newTrack;
            } else if (cmd.trackId && cmd.trackId !== sourceTrack.id) {
              const found = doc.timeline.tracks.find((t) => t.id === cmd.trackId);
              if (found && found.role !== 'primaryNarrative') {
                destTrack = found;
              }
            }

            // Remove from source track
            sourceTrack.clips.splice(sourceIdx, 1);

            const movedClip = clip;

            if (destTrack.role === 'primaryNarrative') {
              // Reorder cleanly inside primaryNarrative: when landing on an exact cut point,
              // place movedClip BEFORE the clip that starts at that cut so it matches the drop preview 1:1.
              movedClip.startFrame = targetStartFrame;
              destTrack.clips.push(movedClip);
              destTrack.clips.sort((a, b) => {
                if (a.startFrame !== b.startFrame) return a.startFrame - b.startFrame;
                if (a.id === movedClip.id) return -1;
                if (b.id === movedClip.id) return 1;
                return 0;
              });
              let cursor = 0;
              for (const c of destTrack.clips) {
                c.startFrame = cursor;
                cursor += c.durationFrames;
              }
              resyncCaptionsWithPrimaryClips(doc, navBefore);
            } else {
              // Non-overlapping placement matching client preview (nearest free edge + 1-frame rounding tolerance)
              const others = [...destTrack.clips].sort((a, b) => a.startFrame - b.startFrame);
              let candidate = targetStartFrame;
              const dur = movedClip.durationFrames;
              for (const other of others) {
                const otherEnd = other.startFrame + other.durationFrames;
                if (candidate < otherEnd - 1 && candidate + dur > other.startFrame + 1) {
                  const snapBefore = other.startFrame - dur;
                  const snapAfter = otherEnd;
                  const distBefore = snapBefore >= 0 ? Math.abs(targetStartFrame - snapBefore) : Infinity;
                  const distAfter = Math.abs(targetStartFrame - snapAfter);
                  candidate = distBefore < distAfter ? snapBefore : snapAfter;
                }
              }
              movedClip.startFrame = Math.max(0, candidate);
              destTrack.clips.push(movedClip);
              destTrack.clips.sort((a, b) => a.startFrame - b.startFrame);
            }

            // Clean up empty extra tracks (keep at least 1 track per core role)
            if (sourceTrack !== destTrack && sourceTrack.clips.length === 0) {
              const sameRole = doc.timeline.tracks.filter((t) => t.role === sourceTrack.role);
              if (sameRole.length > 1) {
                doc.timeline.tracks = doc.timeline.tracks.filter((t) => t.id !== sourceTrack.id);
              }
            }
            break;
          }
          case 'set_clip_layout': {
            this.applyLayoutToClip(doc, cmd.clipId, cmd.layout, cmd.assetIds, cmd.splitRatio);
            card = {
              id: nanoid(6),
              icon: 'layout',
              title: 'Layout actualizado',
              detail: SCENE_LAYOUT_SPECS[cmd.layout].label,
              jumpToSec: 0,
            };
            break;
          }
          case 'set_clip_cutout': {
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === cmd.clipId);
              if (clip?.kind === 'narrative') {
                clip.properties.personMatte = cmd.cutoutEnabled;
                card = {
                  id: nanoid(6),
                  icon: 'cutout',
                  title: cmd.cutoutEnabled ? 'Recorte activado' : 'Recorte desactivado',
                  detail: 'Quitar fondo automáticamente',
                  jumpToSec: framesToSec(clip.startFrame, fps),
                };
              } else if (clip?.kind === 'media') {
                clip.video = { ...(clip.video ?? { treatment: 'full' }), personMatte: cmd.cutoutEnabled };
              }
            }
            break;
          }
          case 'set_hook_config': {
            const graphics = ensureTrack(doc, 'graphics', 'graphics', 'Hooks y texto', 20);
            const existing = cmd.clipId
              ? graphics.clips.find((c) => c.id === cmd.clipId && c.kind === 'graphic')
              : graphics.clips.find((c) => c.kind === 'graphic');
            if (cmd.layer === 'behind') {
              doc.appearance.personFx = { ...(doc.appearance.personFx ?? {}), personFront: true };
            }
            if (existing && existing.kind === 'graphic') {
              (existing.block as Record<string, unknown>).text = cmd.text;
              (existing.block as Record<string, unknown>).style = cmd.styleId;
              (existing.block as Record<string, unknown>).personLayer = cmd.layer;
              if (cmd.color !== undefined) (existing.block as Record<string, unknown>).color = cmd.color;
              if (cmd.fontFamily !== undefined) (existing.block as Record<string, unknown>).fontFamily = cmd.fontFamily;
            } else {
              const hookClip: GraphicTimelineClip = {
                id: `hook_${nanoid(6)}`,
                kind: 'graphic',
                startFrame: 0,
                durationFrames: secToFrames(3, fps),
                enabled: true,
                anchor: { type: 'timeline' },
                block: {
                  text: cmd.text,
                  style: cmd.styleId,
                  personLayer: cmd.layer,
                  ...(cmd.color ? { color: cmd.color } : {}),
                  ...(cmd.fontFamily ? { fontFamily: cmd.fontFamily } : {}),
                } as unknown as GraphicTimelineClip['block'],
              };
              graphics.clips.push(hookClip);
            }
            card = {
              id: nanoid(6),
              icon: 'hook',
              title: 'Hook actualizado',
              detail: `"${cmd.text}" · ${cmd.layer === 'behind' ? 'Detrás de ti' : 'Delante de ti'}`,
              jumpToSec: 0,
            };
            break;
          }
          case 'add_text_block': {
            const graphics = ensureTrack(doc, 'graphics', 'graphics', 'Hooks y texto', 20);
            const clip: GraphicTimelineClip = {
              id: `txt_${nanoid(6)}`,
              kind: 'graphic',
              startFrame: secToStartFrame(cmd.startSec, fps),
              durationFrames: secToFrames(cmd.durationSec, fps),
              enabled: true,
              anchor: { type: 'timeline' },
              block: { text: cmd.text, style: cmd.styleId ?? 'bold' } as unknown as GraphicTimelineClip['block'],
            };
            graphics.clips.push(clip);
            card = {
              id: nanoid(6),
              icon: 'text',
              title: 'Texto añadido',
              detail: `"${cmd.text}"`,
              jumpToSec: cmd.startSec,
            };
            break;
          }
          case 'add_element_from_library': {
            if (!resolvedElement) {
              throw new Error(`Library element not found: ${cmd.libraryItemId}`);
            }
            const graphics = ensureTrack(doc, 'graphics', 'graphics', 'Hooks y texto', 20);
            // REPLACE, not stack: when replacing a text/species clip, inherit
            // its timing and remove it so graphics never pile up.
            let startSec = cmd.startSec;
            let dur = cmd.durationSec;
            if (cmd.replaceClipId) {
              const idx = graphics.clips.findIndex(
                (c) => c.id === cmd.replaceClipId && c.kind === 'graphic',
              );
              if (idx === -1) {
                throw new Error(`Graphic clip to replace not found: ${cmd.replaceClipId}`);
              }
              const old = graphics.clips[idx] as Extract<
                (typeof graphics.clips)[number],
                { kind: 'graphic' }
              >;
              if (dur === undefined) dur = Math.max(0.2, old.durationFrames / fps);
              startSec = framesToSec(old.startFrame, fps);
              graphics.clips.splice(idx, 1);
            }
            dur ??= 3;
            const clip: GraphicTimelineClip = {
              id: `el_${nanoid(6)}`,
              kind: 'graphic',
              startFrame: secToStartFrame(startSec, fps),
              durationFrames: secToFrames(dur, fps),
              enabled: true,
              anchor: { type: 'timeline' },
              block: {
                text: resolvedElement.label,
                html: resolvedElement.html,
                style: 'bold',
                personLayer: 'front',
                libraryItemId: cmd.libraryItemId,
                // Denormalized so preview/export can run the motion without a library lookup.
                timelineBody: resolvedElement.timelineBody,
                ...(resolvedElement.lottieJson ? { lottieJson: resolvedElement.lottieJson } : {}),
              } as unknown as GraphicTimelineClip['block'],
            };
            graphics.clips.push(clip);
            card = {
              id: nanoid(6),
              icon: 'hook',
              title: 'Elemento añadido',
              detail: resolvedElement.label,
              jumpToSec: cmd.startSec,
            };
            break;
          }
          case 'update_text_block': {
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === cmd.clipId && c.kind === 'graphic');
              if (clip && clip.kind === 'graphic') {
                const block = clip.block as Record<string, unknown>;
                if (cmd.text !== undefined) block.text = cmd.text;
                if (cmd.html !== undefined) block.html = cmd.html;
                if (cmd.styleId !== undefined) block.style = cmd.styleId;
                if (cmd.fontSizePt !== undefined) block.fontSizePt = cmd.fontSizePt;
                if (cmd.color !== undefined) block.color = cmd.color;
                if (cmd.fontFamily !== undefined) block.fontFamily = cmd.fontFamily;
                if (cmd.x !== undefined) block.x = cmd.x;
                if (cmd.y !== undefined) block.y = cmd.y;
                if (cmd.scale !== undefined) block.scale = cmd.scale;
                if (cmd.rotation !== undefined) block.rotation = cmd.rotation;
                card = {
                  id: nanoid(6),
                  icon: 'text',
                  title: 'Texto actualizado',
                  detail: cmd.fontSizePt ? `${cmd.fontSizePt} pt` : (cmd.text ?? 'Estilo actualizado'),
                  jumpToSec: framesToSec(clip.startFrame, fps),
                };
              }
            }
            break;
          }
          case 'toggle_captions': {
            const capTrack = doc.timeline.tracks.find((t) => t.role === 'managedCaptions');
            if (capTrack) capTrack.hidden = !cmd.enabled;
            break;
          }
          case 'edit_caption_word': {
            const capTrack = doc.timeline.tracks.find((t) => t.role === 'managedCaptions');
            const clip = capTrack?.clips.find((c) => c.id === cmd.clipId && c.kind === 'caption');
            if (clip && clip.kind === 'caption') {
              const block = clip.block as Record<string, unknown>;
              const words = String(block.text ?? '').split(' ');
              if (cmd.wordIndex >= 0 && cmd.wordIndex < words.length) {
                words[cmd.wordIndex] = cmd.text;
                block.text = words.join(' ');
              }
            }
            break;
          }
          case 'add_audio_from_library': {
            if (resolvedAudioItem?.filePath && !doc.assets[cmd.libraryItemId]) {
              doc.assets[cmd.libraryItemId] = {
                id: cmd.libraryItemId,
                kind: 'audio',
                label: resolvedAudioItem.name,
                locator: {
                  remoteUrl: `/api/library/assets/${basename(resolvedAudioItem.filePath)}`,
                },
                metadata: {
                  durationSec: resolvedAudioDurSec ?? 30,
                  hasAudio: true,
                },
              };
            }
            const rawDurSec = resolvedAudioDurSec ?? doc.assets[cmd.libraryItemId]?.metadata?.durationSec ?? 30;
            const audioCategory: 'voiceover' | 'music' | 'sfx' = cmd.libraryItemId.startsWith('vo_')
              ? 'voiceover'
              : cmd.libraryItemId.startsWith('sfx_') || (rawDurSec <= 4.5 && !cmd.libraryItemId.startsWith('bed_'))
                ? 'sfx'
                : 'music';
            const startFrame = secToStartFrame(cmd.startSec, fps);
            let durationFrames = secToFrames(rawDurSec, fps);

            // Auto-trim music beds to the active visual timeline duration so a 30s bed
            // never extends a shorter video (e.g. 26s) past its visual end.
            if (audioCategory === 'music') {
              const visualEndFrame = doc.timeline.tracks
                .filter((t) => t.type === 'visual')
                .reduce(
                  (max, t) =>
                    t.clips.reduce(
                      (m, c) => (c.enabled !== false ? Math.max(m, c.startFrame + c.durationFrames) : m),
                      max,
                    ),
                  0,
                );
              if (visualEndFrame > startFrame && startFrame + durationFrames > visualEndFrame) {
                durationFrames = Math.max(fps, visualEndFrame - startFrame);
              }
            }

            const audioTrack = ensureNonOverlappingAudioTrack(doc, audioCategory, startFrame, durationFrames);
            const clip: AudioTimelineClip = {
              id: `aud_${nanoid(6)}`,
              kind: 'audio',
              assetId: cmd.libraryItemId,
              startFrame,
              durationFrames,
              sourceInSec: 0,
              enabled: true,
              anchor: { type: 'timeline' },
              properties: {
                volumeDb: cmd.volumeDb,
                ...(cmd.fadeInSec !== undefined ? { fadeInSec: cmd.fadeInSec } : {}),
                ...(cmd.fadeOutSec !== undefined ? { fadeOutSec: cmd.fadeOutSec } : {}),
                ...(cmd.ducking !== undefined ? { ducking: cmd.ducking } : {}),
              } as unknown as AudioTimelineClip['properties'],
            };
            audioTrack.clips.push(clip);
            card = {
              id: nanoid(6),
              icon: 'audio',
              title: 'Audio añadido',
              detail: `Desde librería (${cmd.volumeDb} dB)`,
              jumpToSec: cmd.startSec,
            };
            break;
          }
          case 'add_clip': {
            const targetTrack = cmd.trackId
              ? doc.timeline.tracks.find((t) => t.id === cmd.trackId)
              : ensureTrack(doc, 'primaryNarrative', 'visual', 'Video principal', 0);
            if (targetTrack) {
              const endFrame = targetTrack.clips.reduce(
                (max, c) => Math.max(max, c.startFrame + c.durationFrames),
                0,
              );
              const startFrame = cmd.startSec !== undefined ? secToStartFrame(cmd.startSec, fps) : endFrame;
              const assetDur = doc.assets[cmd.assetId]?.metadata.durationSec ?? 5;
              const clip: NarrativeTimelineClip = {
                id: `clip_${nanoid(6)}`,
                kind: 'narrative',
                assetId: cmd.assetId,
                startFrame,
                durationFrames: secToFrames(assetDur, fps),
                sourceInSec: 0,
                sourceOutSec: assetDur,
                enabled: true,
                properties: { treatment: 'full' },
              };
              targetTrack.clips.push(clip);
              card = {
                id: nanoid(6),
                icon: 'layout',
                title: 'Clip añadido',
                detail: `${assetDur} s`,
                jumpToSec: framesToSec(startFrame, fps),
              };
            }
            break;
          }
          case 'set_audio_volume': {
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === cmd.clipId);
              if (clip?.kind === 'audio') {
                (clip.properties as Record<string, unknown>).volumeDb = cmd.volumeDb;
              } else if (clip?.kind === 'narrative') {
                clip.properties.volumeDb = cmd.volumeDb;
              } else if (clip?.kind === 'media') {
                clip.video = { ...(clip.video ?? { treatment: 'full' }), volumeDb: cmd.volumeDb };
              }
            }
            break;
          }
          case 'set_audio_fade': {
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === cmd.clipId);
              if (clip?.kind === 'audio') {
                const props = clip.properties as Record<string, unknown>;
                if (cmd.fadeInSec !== undefined) props.fadeInSec = cmd.fadeInSec;
                if (cmd.fadeOutSec !== undefined) props.fadeOutSec = cmd.fadeOutSec;
              } else if (clip?.kind === 'narrative') {
                if (cmd.fadeInSec !== undefined) clip.properties.audioFadeInSec = cmd.fadeInSec;
                if (cmd.fadeOutSec !== undefined) clip.properties.audioFadeOutSec = cmd.fadeOutSec;
              }
            }
            break;
          }
          case 'set_caption_style': {
            const prev = (doc.appearance.captionStyle ?? {}) as Record<string, unknown>;
            // Belt and suspenders with the zod band: captions must stay on screen.
            const cy = typeof cmd.y === 'number' ? Math.min(8, Math.max(-35, cmd.y)) : undefined;
            doc.appearance.captionStyle = {
              ...prev,
              ...(cmd.styleId !== undefined ? { preset: cmd.styleId } : {}),
              ...(cmd.color !== undefined ? { color: cmd.color } : {}),
              ...(cmd.fontFamily !== undefined ? { fontFamily: cmd.fontFamily } : {}),
              ...(cmd.x !== undefined ? { x: cmd.x } : {}),
              ...(cy !== undefined ? { y: cy } : {}),
              ...(cmd.scale !== undefined ? { scale: cmd.scale } : {}),
              ...(cmd.rotation !== undefined ? { rotation: cmd.rotation } : {}),
            } as unknown as EditorDocumentV2['appearance']['captionStyle'];
            card = {
              id: nanoid(6),
              icon: 'caption',
              title: 'Subtítulos actualizados',
              detail: cmd.styleId ?? 'Posición y estilo',
              jumpToSec: 0,
            };
            break;
          }
          case 'add_overlay_media': {
            const broll = ensureTrack(doc, 'broll', 'visual', 'Overlay / B-roll', 10);
            const clip: MediaTimelineClip = {
              id: `ov_${nanoid(6)}`,
              kind: 'media',
              assetId: cmd.assetId,
              startFrame: secToStartFrame(cmd.startSec, fps),
              durationFrames: secToFrames(cmd.durationSec, fps),
              sourceInSec: 0,
              sourceOutSec: cmd.durationSec,
              enabled: true,
            };
            broll.clips.push(clip);
            card = {
              id: nanoid(6),
              icon: 'layout',
              title: 'Overlay añadido',
              detail: `${cmd.durationSec} s`,
              jumpToSec: cmd.startSec,
            };
            break;
          }
          case 'add_overlay_from_library': {
            if (!libraryItem?.filePath) throw new LibraryReuseError('El fondo no tiene un archivo disponible.');
            const fileName = basename(libraryItem.filePath);
            const kind = libraryBackgroundKind(fileName);
            const dur = Math.min(cmd.durationSec ?? 3, libraryItem.durationSec || Infinity);
            doc.assets[libraryItem.id] = {
              id: libraryItem.id,
              kind,
              label: libraryItem.name,
              locator: { remoteUrl: `/api/library/assets/${fileName}` },
              metadata: { durationSec: libraryItem.durationSec, hasAudio: false },
            };
            const broll = ensureTrack(doc, 'broll', 'visual', 'Overlay / B-roll', 10);
            broll.clips.push({
              id: `libov_${nanoid(6)}`,
              kind: 'media',
              assetId: libraryItem.id,
              startFrame: secToStartFrame(cmd.startSec, fps),
              durationFrames: secToFrames(dur, fps),
              sourceInSec: 0,
              sourceOutSec: dur,
              enabled: true,
            });
            card = {
              id: nanoid(6),
              icon: 'hook',
              title: 'Recurso de librería añadido',
              detail: `${dur} s`,
              jumpToSec: cmd.startSec,
            };
            break;
          }
          case 'update_overlay_transform': {
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === cmd.clipId);
              if (clip && (clip.kind === 'media' || clip.kind === 'narrative')) {
                clip.box = cmd.box;
              }
            }
            break;
          }
          case 'remove_audio': {
            for (const track of doc.timeline.tracks) {
              if (track.type === 'audio') {
                track.clips = track.clips.filter((c) => c.id !== cmd.clipId);
              }
            }
            break;
          }
        }
      },
      undoGroupId,
    );

    return { ...res, card };
  }

  /**
   * Keeps an existing EditorDocumentV2 in sync when a user records a new take or selects
   * a different take for a scene from the Tomas view and returns directly to the Editor.
   */
  async syncSceneSelectedTake(
    projectId: string,
    sceneId: string,
  ): Promise<{ document: EditorDocumentV2; canUndo: boolean; canRedo: boolean } | null> {
    const meta = await this.store.getProjectMeta(projectId);
    if (!meta) return null;
    const existingDoc = await this.store.getDocument<EditorDocumentV2>(projectId);
    if (!existingDoc) return null;

    const navTrackExisting = existingDoc.timeline.tracks.find((t) => t.role === 'primaryNarrative');
    if (!navTrackExisting || navTrackExisting.clips.length === 0) return null;

    const sceneIndex = meta.scenes.findIndex((s) => s.id === sceneId);
    if (sceneIndex === -1) return null;
    const scene = meta.scenes[sceneIndex]!;
    const selectedTake = scene.takes.find((t) => t.selected) ?? scene.takes[0];
    if (!selectedTake) return null;

    return this.commitMutation(projectId, 'sync_scene_take', 'manual', (doc) => {
      const fps = doc.canvas.fps || DEFAULT_FPS;
      const navTrack = ensureTrack(doc, 'primaryNarrative', 'visual', 'Video principal', 0);

      const mediaFilename = selectedTake.filePath.split('/').pop() ?? selectedTake.filePath;
      const durSec = Math.max(
        0.5,
        selectedTake.durationSec && selectedTake.durationSec > 0
          ? selectedTake.durationSec
          : scene.targetDurationSec || 3,
      );

      doc.assets[selectedTake.assetId] = {
        id: selectedTake.assetId,
        kind: 'video',
        label: `${scene.title} (toma)`,
        locator: {
          remoteUrl: `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaFilename)}`,
        },
        metadata: {
          durationSec: durSec,
          hasAudio: true,
        },
      };

      const mainClipId = `clip_${scene.id}_main`;
      const existingClip = navTrack.clips.find(
        (c): c is NarrativeTimelineClip => c.id === mainClipId && c.kind === 'narrative',
      );

      if (existingClip) {
        existingClip.assetId = selectedTake.assetId;
        existingClip.sourceInSec = 0;
        existingClip.sourceOutSec = durSec;
        existingClip.durationFrames = secToFrames(durSec, fps);
      } else {
        const newClip: NarrativeTimelineClip = {
          id: mainClipId,
          kind: 'narrative',
          assetId: selectedTake.assetId,
          startFrame: 0,
          durationFrames: secToFrames(durSec, fps),
          sourceInSec: 0,
          sourceOutSec: durSec,
          enabled: true,
          properties: { treatment: 'full' },
        };
        const insertAt = Math.min(sceneIndex, navTrack.clips.length);
        navTrack.clips.splice(insertAt, 0, newClip);
      }

      // Magnetic ripple so primaryNarrative stays tightly snapped back-to-back
      let cursor = 0;
      for (const c of navTrack.clips) {
        c.startFrame = cursor;
        cursor += c.durationFrames;
      }

      // Re-align managed captions across all scenes so caption timings stay 100% synced to real clip boundaries & Whisper words
      const captionsTrack = ensureTrack(doc, 'managedCaptions', 'caption', 'Subtítulos', 30);
      const manualCaptions = captionsTrack.clips.filter((c) => !c.id.startsWith('cap_'));
      const syncedCaptions: CaptionTimelineClip[] = [];
      for (const s of meta.scenes) {
        const sClip = navTrack.clips.find(
          (c): c is NarrativeTimelineClip => c.id === `clip_${s.id}_main` && c.kind === 'narrative',
        );
        if (!sClip) continue;
        const sTake = s.takes.find((t) => t.selected) ?? s.takes[0];
        const sDurSec = framesToSec(sClip.durationFrames, fps);
        syncedCaptions.push(
          ...buildSceneCaptionClips(s, sTake, sClip.startFrame, sDurSec, fps),
        );
      }
      captionsTrack.clips = [...manualCaptions, ...syncedCaptions];
    });
  }

  private applyLayoutToClip(
    doc: EditorDocumentV2,
    clipId: string,
    layout: SceneLayoutId,
    extraAssetIds?: string[],
    splitRatio?: number,
  ): void {
    const spec = SCENE_LAYOUT_SPECS[layout];
    const fps = doc.canvas.fps || DEFAULT_FPS;
    if (spec.personFront) {
      doc.appearance.personFx = { ...(doc.appearance.personFx ?? {}), personFront: true };
    }

    const effectiveRatio =
      typeof splitRatio === 'number'
        ? Math.min(0.75, Math.max(0.25, splitRatio))
        : layout === 'reaction_top'
          ? 0.42
          : 0.5;

    let anchorClip: NarrativeTimelineClip | MediaTimelineClip | null = null;
    for (const track of doc.timeline.tracks) {
      const clip = track.clips.find((c) => c.id === clipId);
      if (!clip) continue;
      if (clip.kind === 'narrative') {
        clip.properties.personMatte = spec.defaultCutoutEnabled;
        const navProps = clip.properties as Record<string, unknown>;
        if (layout === 'split_screen') {
          navProps.layoutMode = 'split_bottom';
          navProps.splitRatio = effectiveRatio;
        } else if (layout === 'reaction_top') {
          navProps.layoutMode = 'split_top';
          navProps.splitRatio = effectiveRatio;
        } else if (layout === 'presenter_cutout') {
          navProps.layoutMode = 'presenter_front';
          delete navProps.splitRatio;
        } else {
          navProps.layoutMode = 'full';
          delete navProps.splitRatio;
        }
        anchorClip = clip;
      } else if (clip.kind === 'media') {
        clip.pipLayout = spec.pipLayout;
        clip.video = {
          ...(clip.video ?? { treatment: 'full' }),
          personMatte: spec.defaultCutoutEnabled,
        };
        anchorClip = clip;
      }
    }

    if (!anchorClip) return;

    const startF = anchorClip.startFrame;
    const endF = startF + anchorClip.durationFrames;
    const durSec = framesToSec(anchorClip.durationFrames, fps);

    // Find existing media clips overlapping this time window
    const overlappingMedia: Array<{ track: EditorTrack; clip: MediaTimelineClip }> = [];
    for (const track of doc.timeline.tracks) {
      if (track.role !== 'broll') continue;
      for (const c of track.clips) {
        if (c.kind === 'media' && c.startFrame < endF && c.startFrame + c.durationFrames > startF) {
          overlappingMedia.push({ track, clip: c });
        }
      }
    }

    // 1. Collage layouts (collage_2x2 / collage_3_stack)
    if (spec.collageBoxes && spec.collageBoxes.length > 0) {
      if (extraAssetIds && extraAssetIds.length > 0) {
        const pool = extraAssetIds;
        spec.collageBoxes.forEach((cellBox, cellIdx) => {
          const assetId = pool[cellIdx % pool.length]!;
          const cellTrackId = cellIdx === 0 ? 'track_broll' : `track_broll_cell_${cellIdx + 1}`;
          let cellTrack = doc.timeline.tracks.find((t) => t.id === cellTrackId);
          if (!cellTrack) {
            cellTrack = {
              id: cellTrackId,
              type: 'visual',
              role: 'broll',
              name: `Collage ${cellIdx + 1}`,
              stackOrder: 10 + cellIdx,
              muted: false,
              hidden: false,
              locked: false,
              syncLocked: true,
              clips: [],
            };
            doc.timeline.tracks.push(cellTrack);
          }
          cellTrack.clips = cellTrack.clips.filter(
            (c) => c.startFrame >= endF || c.startFrame + c.durationFrames <= startF,
          );
          const cellClip: MediaTimelineClip = {
            id: `collage_${nanoid(5)}_${cellIdx}`,
            kind: 'media',
            assetId,
            startFrame: startF,
            durationFrames: anchorClip!.durationFrames,
            sourceInSec: 0,
            sourceOutSec: durSec,
            enabled: true,
            box: { x: cellBox.x, y: cellBox.y, w: cellBox.w, h: cellBox.h },
            pipLayout: {
              layout: 'inset',
              borderRadius: cellBox.borderRadius ?? 10,
            } as unknown as MediaTimelineClip['pipLayout'],
            video: { treatment: 'full', audioMuted: true },
          };
          cellTrack.clips.push(cellClip);
        });
      } else if (overlappingMedia.length > 0 && spec.collageBoxes && spec.collageBoxes.length > 0) {
        overlappingMedia.forEach(({ clip: c }, idx) => {
          const cellBox = spec.collageBoxes![idx % spec.collageBoxes!.length]!;
          c.box = { x: cellBox.x, y: cellBox.y, w: cellBox.w, h: cellBox.h };
        });
      }
      return;
    }

    // 2. Clean up extra collage tracks for this time window when switching to a non-collage layout
    for (const track of doc.timeline.tracks) {
      if (track.id.startsWith('track_broll_cell_')) {
        track.clips = track.clips.filter(
          (c) => c.startFrame >= endF || c.startFrame + c.durationFrames <= startF,
        );
      }
    }
    doc.timeline.tracks = doc.timeline.tracks.filter(
      (t) => !t.id.startsWith('track_broll_cell_') || t.clips.length > 0,
    );

    // 2b. When switching to `fullscreen` ("Quitar layout"), remove layout-bound overlays in this window
    if (layout === 'fullscreen') {
      for (const track of doc.timeline.tracks) {
        if (track.role !== 'broll') continue;
        track.clips = track.clips.filter(
          (c) => c.startFrame >= endF || c.startFrame + c.durationFrames <= startF,
        );
      }
      return;
    }

    // 3. Composite 2-layer layouts (split_screen, reaction_top, presenter_cutout, pip_bubble)
    if (spec.pipLayout) {
      const boxByLayout: Record<string, { x: number; y: number; w: number; h: number; borderRadius: number; layer: 'front' | 'behind_person' }> = {
        split_screen: { x: 0, y: 0, w: 1, h: effectiveRatio, borderRadius: 0, layer: 'front' },
        reaction_top: { x: 0, y: effectiveRatio, w: 1, h: 1 - effectiveRatio, borderRadius: 0, layer: 'front' },
        presenter_cutout: { x: 0, y: 0, w: 1, h: 1, borderRadius: 0, layer: 'behind_person' },
        pip_bubble: { x: 0.58, y: 0.07, w: 0.36, h: 0.26, borderRadius: spec.circularMask ? 999 : 20, layer: 'front' },
      };
      const targetBox = boxByLayout[layout];
      if (!targetBox) return;

      const brollTrack = ensureTrack(doc, 'broll', 'visual', 'Overlay / B-roll', 10);
      let primaryOverlay = brollTrack.clips.find(
        (c): c is MediaTimelineClip =>
          c.kind === 'media' && c.startFrame < endF && c.startFrame + c.durationFrames > startF,
      );

      const chosenAssetId = extraAssetIds?.[0];
      if (!primaryOverlay && chosenAssetId) {
        const assetDur = doc.assets[chosenAssetId]?.metadata?.durationSec || durSec;
        primaryOverlay = {
          id: `ov_${nanoid(6)}`,
          kind: 'media',
          assetId: chosenAssetId,
          startFrame: startF,
          durationFrames: anchorClip.durationFrames,
          sourceInSec: 0,
          sourceOutSec: Math.min(durSec, assetDur),
          enabled: true,
          video: { treatment: 'full', audioMuted: true },
        };
        brollTrack.clips.push(primaryOverlay);
      } else if (primaryOverlay && chosenAssetId) {
        primaryOverlay.assetId = chosenAssetId;
      }

      if (primaryOverlay) {
        primaryOverlay.box = { x: targetBox.x, y: targetBox.y, w: targetBox.w, h: targetBox.h };
        primaryOverlay.pipLayout = {
          ...spec.pipLayout,
          borderRadius: targetBox.borderRadius,
          layer: targetBox.layer,
          ...(spec.circularMask ? { circularMask: true } : {}),
        } as unknown as MediaTimelineClip['pipLayout'];
      }
    }
  }

  summarizeTimeline(doc: EditorDocumentV2): TimelineSummary {
    const fps = doc.canvas.fps || DEFAULT_FPS;
    let maxEndFrame = 0;
    const tracks = doc.timeline.tracks.map((track) => {
      const clips = track.clips.map((clip) => {
        const end = clip.startFrame + clip.durationFrames;
        // Disabled clips and hidden tracks don't count toward duration:
        // stale hidden cues otherwise inflate the reported total.
        if (clip.enabled !== false && track.hidden !== true && end > maxEndFrame) maxEndFrame = end;
        return {
          id: clip.id,
          kind: clip.kind,
          startSec: framesToSec(clip.startFrame, fps),
          durationSec: framesToSec(clip.durationFrames, fps),
          assetId: 'assetId' in clip ? clip.assetId : undefined,
          personMatte:
            clip.kind === 'narrative'
              ? clip.properties.personMatte
              : clip.kind === 'media'
                ? clip.video?.personMatte
                : undefined,
          pipLayout: clip.kind === 'media' ? clip.pipLayout?.layout : undefined,
          text:
            clip.kind === 'graphic' || clip.kind === 'caption'
              ? String((clip.block as Record<string, unknown>).text ?? '')
              : undefined,
        };
      });
      return {
        id: track.id,
        role: track.role,
        type: track.type,
        hidden: track.hidden,
        muted: track.muted,
        clipCount: clips.length,
        clips,
      };
    });

    return {
      fps,
      width: doc.canvas.width,
      height: doc.canvas.height,
      totalDurationSec: framesToSec(maxEndFrame, fps),
      personFront: Boolean(doc.appearance.personFx?.personFront),
      tracks,
    };
  }
}
