import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { nanoid } from 'nanoid';
import {
  HookLayerSchema,
  LibraryQuerySchema,
  SceneLayoutIdSchema,
  SceneSchema,
  type CopilotChangeCard,
  type KoraMcpToolName,
} from '@kora/shared';
import type { DocumentService } from '../engine/document-service';
import { generateVideoThumbnail, probeMediaFile } from '../providers/media-probe';
import { resolveFfmpegBin } from '../providers/ffmpeg-bin';
import { buildSpeciesHtml, isSpeciesStyleId } from './species';
import type { LocalFsStore } from '../storage/fs-store';
import type { ProjectWsHub } from '../ws/hub';

const execFileAsync = promisify(execFile);

export interface McpToolContext {
  projectId: string;
  turnId?: string;
  undoGroupId?: string;
  draftJobId?: string;
}

export interface McpToolResult {
  ok: boolean;
  data?: unknown;
  card?: CopilotChangeCard;
  error?: string;
  /** Optional image payload: the stdio server forwards it as MCP image content. */
  image?: { data: string; mimeType: string };
}

/** Keep agent-placed boxes inside the visible frame (0..1 normalized). */
function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Vertical slot system for graphics (y = % from screen center).
 * Professional rule borrowed from short-form editing skills: prefer placement
 * presets over raw coordinates, keep safe zones (top platform UI, bottom
 * captions, right-side buttons), and never stack two simultaneous graphics.
 * -32 = top hook slot, -14 = upper third, +4 = center. +20 is the floor:
 * below that you collide with captions and the safe zone ends.
 */
export const GRAPHIC_SLOT_Y = [-32, -14, 4] as const;
const GRAPHIC_SLOT_MIN_GAP = 10;

export function pickFreeGraphicSlot(occupiedY: number[]): number {
  let best: number = GRAPHIC_SLOT_Y[0]!;
  let bestScore = Infinity;
  for (let i = 0; i < GRAPHIC_SLOT_Y.length; i++) {
    const s = GRAPHIC_SLOT_Y[i]!;
    const near = occupiedY.filter((o) => Math.abs(o - s) < GRAPHIC_SLOT_MIN_GAP).length;
    const score = near * 100 + i;
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

/**
 * Caption y band (offset % from screen center; captions anchor at 87% H).
 * Outside [-35, +8] the box leaves the visible frame, so clamp: an agent
 * must never be able to push subtitles off-screen.
 */
export function clampCaptionY(v: unknown): number {
  return clampNum(typeof v === 'number' ? v : 0, -35, 8);
}

function clampOverlayBox(box: { x?: number; y?: number; w?: number; h?: number }): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const w = clampNum(typeof box.w === 'number' ? box.w : 0.38, 0.05, 1);
  const h = clampNum(typeof box.h === 'number' ? box.h : 0.28, 0.05, 1);
  return {
    x: clampNum(typeof box.x === 'number' ? box.x : 0.56, 0, 1 - w),
    y: clampNum(typeof box.y === 'number' ? box.y : 0.08, 0, 1 - h),
    w,
    h,
  };
}

/**
 * Per-turn tool usage registry. Lets routes verify what an agent turn actually
 * did (e.g. whether it rebuilt the draft) and warn when a turn undoes its own
 * work (e.g. assemble called twice). Keyed by turnId, consumed once.
 */
const turnToolCalls = new Map<string, Map<string, number>>();

export function recordTurnToolCall(turnId: string | undefined, tool: KoraMcpToolName): void {
  if (!turnId) return;
  let counts = turnToolCalls.get(turnId);
  if (!counts) {
    if (turnToolCalls.size > 500) turnToolCalls.clear();
    counts = new Map();
    turnToolCalls.set(turnId, counts);
  }
  counts.set(tool, (counts.get(tool) ?? 0) + 1);
}

/** How many times the current turn already called a tool (including this call). */
export function countTurnTool(turnId: string | undefined, tool: KoraMcpToolName): number {
  if (!turnId) return 0;
  return turnToolCalls.get(turnId)?.get(tool) ?? 0;
}

/** Returns the tools called during a turn and forgets them. */
export function takeTurnTools(turnId: string): Set<string> {
  const counts = turnToolCalls.get(turnId);
  turnToolCalls.delete(turnId);
  return new Set(counts?.keys() ?? []);
}

export class KoraMcpToolExecutor {
  constructor(
    private readonly store: LocalFsStore,
    private readonly docs: DocumentService,
    private readonly ws: ProjectWsHub,
  ) {}

  private emitCard(ctx: McpToolContext, card?: CopilotChangeCard): void {
    if (!card || !ctx.turnId) return;
    this.ws.emit(ctx.projectId, {
      event: 'agent:change_card',
      payload: { turnId: ctx.turnId, card },
    });
  }

  async execute(
    tool: KoraMcpToolName,
    args: Record<string, unknown>,
    ctx: McpToolContext,
  ): Promise<McpToolResult> {
    const { projectId, undoGroupId } = ctx;
    recordTurnToolCall(ctx.turnId, tool);

    switch (tool) {
      // ---------- Group A: Context, Script & Scenes ----------
      case 'get_project_context': {
        const meta = await this.store.getProjectMeta(projectId);
        if (!meta) return { ok: false, error: 'Project not found' };
        const brandKit = meta.brandId ? await this.store.getBrand(meta.brandId) : null;
        const cleanBrief = {
          ...meta.brief,
          attachments: meta.brief.attachments.filter(
            (a) => !a.id.startsWith('mot_') && !a.id.startsWith('gen_'),
          ),
        };
        const existingDoc = await this.docs.ensureDocument(projectId).catch(() => null);
        const docFps = existingDoc?.canvas.fps || 60;
        const baseClips = (existingDoc?.timeline.tracks ?? [])
          .filter((t) => t.role === 'primaryNarrative' || t.id.startsWith('track_voiceover'))
          .flatMap((t) =>
            t.clips
              .filter((c) => c.enabled !== false)
              .map((c) => {
                const aid = (c as unknown as { assetId?: string }).assetId;
                const asset = aid ? existingDoc?.assets[aid] : undefined;
                return {
                  trackId: t.id,
                  clipId: c.id,
                  assetId: aid,
                  kind: c.kind,
                  startSec: Number((c.startFrame / docFps).toFixed(2)),
                  endSec: Number(((c.startFrame + c.durationFrames) / docFps).toFixed(2)),
                  transcriptText: asset?.metadata?.transcriptText,
                };
              }),
          );
        return {
          ok: true,
          data: {
            id: meta.id,
            title: meta.title,
            brandId: meta.brandId,
            brand: meta.brand,
            brandKit,
            brief: cleanBrief,
            scenes: meta.scenes,
            baseClips,
          },
        };
      }

      case 'set_script_scenes': {
        const rawScenes = Array.isArray(args.scenes) ? args.scenes : [];
        const reason = typeof args.reason === 'string' ? args.reason : 'Generado por agente';
        const parsed = rawScenes.map((s, idx) =>
          SceneSchema.parse({
            ...(s as Record<string, unknown>),
            id: (s as Record<string, unknown>).id ?? nanoid(8),
            order: idx,
          }),
        );
        const meta = await this.store.replaceScenesWithRevision(projectId, parsed, reason);
        if (!meta) return { ok: false, error: 'Project not found' };
        this.ws.emit(projectId, {
          event: 'script:updated',
          payload: { scenes: meta.scenes, canUndoScript: meta.scriptHistory.length > 0 },
        });
        return { ok: true, data: { sceneCount: meta.scenes.length, scenes: meta.scenes } };
      }

      case 'update_scene': {
        const sceneId = String(args.sceneId ?? '');
        const patch = (args.patch ?? {}) as Record<string, unknown>;
        const updated = await this.store.updateScene(projectId, sceneId, patch);
        if (!updated) return { ok: false, error: 'Scene not found' };
        const meta = await this.store.getProjectMeta(projectId);
        if (meta) {
          this.ws.emit(projectId, {
            event: 'script:updated',
            payload: { scenes: meta.scenes, canUndoScript: meta.scriptHistory.length > 0 },
          });
        }
        return { ok: true, data: { scene: updated } };
      }

      case 'propose_hook_variants': {
        const sceneId = typeof args.sceneId === 'string' ? args.sceneId : undefined;
        const variants = Array.isArray(args.variants)
          ? args.variants.map(String).filter(Boolean)
          : [];
        if (sceneId && variants.length > 0) {
          const meta = await this.store.getProjectMeta(projectId);
          const scene = meta?.scenes.find((s) => s.id === sceneId);
          if (scene) {
            await this.store.updateScene(projectId, sceneId, {
              hook: {
                text: scene.hook?.text ?? variants[0]!,
                layer: scene.hook?.layer ?? 'front',
                styleId: scene.hook?.styleId ?? 'bold',
                variants,
              },
            });
          }
        }
        return { ok: true, data: { variants } };
      }

      // ---------- Group B: @pireel/studio-engine Editing ----------
      case 'get_timeline_state': {
        const doc = await this.docs.ensureDocument(projectId);
        return { ok: true, data: this.docs.summarizeTimeline(doc) };
      }

      case 'get_scene_transcripts': {
        const meta = await this.store.getProjectMeta(projectId);
        if (!meta) return { ok: false, error: 'Project not found' };
        const transcripts = meta.scenes.map((s) => {
          const selected = s.takes.find((t) => t.selected);
          return {
            sceneId: s.id,
            title: s.title,
            assetId: selected?.assetId,
            transcriptStatus: selected?.transcriptStatus ?? 'none',
            text: selected?.transcriptText ?? '',
            words: selected?.words ?? [],
          };
        });
        return { ok: true, data: { transcripts } };
      }

      case 'assemble_draft_from_scenes': {
        if (ctx.draftJobId) return { ok: false, error: 'Este borrador ya tiene su base ensamblada por Kora. Edita la línea de tiempo existente.' };
        const removeSilences = args.removeSilences !== false;
        // Rebuilding twice in one turn wipes the edits placed after the first
        // build. Say so loudly instead of silently discarding work.
        const rebuildWarning =
          countTurnTool(ctx.turnId, 'assemble_draft_from_scenes') > 1
            ? 'WARNING: timeline rebuilt again — every edit placed before this call was reset. Re-apply layouts, graphics and transitions AFTER the last assemble.'
            : undefined;
        const res = await this.docs.assembleDraftFromScenes(
          projectId,
          { removeSilences, fresh: args.fresh === true },
          undoGroupId,
        );
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'layout',
          title: 'Borrador ensamblado',
          detail: `${res.sceneClipCount} escenas montadas`,
          jumpToSec: 0,
        };
        this.emitCard(ctx, card);
        return {
          ok: true,
          data: { sceneClipCount: res.sceneClipCount, ...(rebuildWarning ? { warning: rebuildWarning } : {}) },
          card,
        };
      }

      case 'remove_silences': {
        if (ctx.draftJobId) return { ok: false, error: 'La limpieza inicial ya se aplicó al ensamblar el borrador.' };
        const thresholdSec = typeof args.thresholdSec === 'number' ? args.thresholdSec : 0.6;
        const res = await this.docs.assembleDraftFromScenes(
          projectId,
          { removeSilences: true, silenceThresholdSec: thresholdSec },
          undoGroupId,
        );
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'cut',
          title: 'Silencios limpiados',
          detail: `Pausas > ${thresholdSec} s recortadas`,
          jumpToSec: 0,
        };
        this.emitCard(ctx, card);
        return { ok: true, data: { summary: this.docs.summarizeTimeline(res.document) }, card };
      }

      case 'remove_words': {
        const clipId = String(args.clipId ?? '');
        const cutStartSec = Number(args.startSec ?? 0);
        const cutEndSec = Number(args.endSec ?? 0);
        if (!clipId || cutEndSec <= cutStartSec) {
          return { ok: false, error: 'clipId, startSec and endSec (> startSec) are required' };
        }
        const res = await this.docs.applyManualCommand(
          projectId,
          { type: 'trim_clip', clipId, sourceInSec: cutEndSec },
          'agent',
          undoGroupId,
        );
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'cut',
          title: 'Palabras removidas',
          detail: `${cutStartSec.toFixed(1)} s – ${cutEndSec.toFixed(1)} s`,
          jumpToSec: cutStartSec,
        };
        this.emitCard(ctx, card);
        return { ok: true, data: { canUndo: res.canUndo }, card };
      }

      case 'split_or_trim_clip': {
        const clipId = String(args.clipId ?? '');
        if (typeof args.atSec === 'number') {
          const res = await this.docs.applyManualCommand(
            projectId,
            { type: 'split_clip', clipId, atSec: args.atSec },
            'agent',
            undoGroupId,
          );
          this.emitCard(ctx, res.card);
          return { ok: true, data: { canUndo: res.canUndo }, card: res.card };
        }
        const res = await this.docs.applyManualCommand(
          projectId,
          {
            type: 'trim_clip',
            clipId,
            durationSec: typeof args.durationSec === 'number' ? args.durationSec : undefined,
            sourceInSec: typeof args.sourceInSec === 'number' ? args.sourceInSec : undefined,
            sourceOutSec: typeof args.sourceOutSec === 'number' ? args.sourceOutSec : undefined,
          },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return { ok: true, data: { canUndo: res.canUndo }, card: res.card };
      }

      case 'set_clip_framing_or_zoom': {
        const clipId = String(args.clipId ?? '');
        const scale = Math.max(1, Math.min(3, Number(args.scale ?? 1.12)));
        const focusX = typeof args.focusX === 'number' ? Math.max(0, Math.min(1, args.focusX)) : 0.5;
        const focusY = typeof args.focusY === 'number' ? Math.max(0, Math.min(1, args.focusY)) : 0.5;
        let jumpToSec = 0;
        await this.docs.commitMutation(
          projectId,
          `zoom:${scale}`,
          'agent',
          (doc) => {
            const fps = doc.canvas.fps || 30;
            for (const track of doc.timeline.tracks) {
              const clip = track.clips.find((c) => c.id === clipId);
              if (!clip) continue;
              jumpToSec = Number((clip.startFrame / fps).toFixed(2));
              if (clip.kind === 'narrative') {
                clip.properties.zoom = {
                  scale,
                  anchorX: focusX,
                  anchorY: focusY,
                } as unknown as typeof clip.properties.zoom;
              } else if (clip.kind === 'media') {
                clip.anchorX = focusX;
                clip.anchorY = focusY;
                clip.video = {
                  ...(clip.video ?? { treatment: 'full' }),
                  zoom: { scale, anchorX: focusX, anchorY: focusY } as unknown as NonNullable<
                    typeof clip.video
                  >['zoom'],
                };
              }
            }
          },
          undoGroupId,
        );
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'layout',
          title: 'Zoom aplicado',
          detail: `${Math.round(scale * 100)}%`,
          jumpToSec,
        };
        this.emitCard(ctx, card);
        return { ok: true, data: { clipId, scale, focusX, focusY }, card };
      }

      case 'apply_scene_layout': {
        const clipId = String(args.clipId ?? '');
        const layout = SceneLayoutIdSchema.parse(args.layout);
        const assetIds = Array.isArray(args.assetIds)
          ? args.assetIds.map((id) => String(id)).filter(Boolean)
          : undefined;
        const res = await this.docs.applyManualCommand(
          projectId,
          { type: 'set_clip_layout', clipId, layout, assetIds },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return { ok: true, data: { layout, assetIds }, card: res.card };
      }

      case 'toggle_person_cutout': {
        const clipId = String(args.clipId ?? '');
        const cutoutEnabled = Boolean(args.enabled ?? args.cutoutEnabled ?? true);
        const res = await this.docs.applyManualCommand(
          projectId,
          { type: 'set_clip_cutout', clipId, cutoutEnabled },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return { ok: true, data: { cutoutEnabled }, card: res.card };
      }

      case 'set_captions': {
        const enabled = args.enabled !== false;
        const res = await this.docs.applyManualCommand(
          projectId,
          { type: 'toggle_captions', enabled },
          'agent',
          undoGroupId,
        );
        // The catalog advertises real styles: apply them instead of dropping styleId.
        // Position applies even without a style change (e.g. just moving captions).
        let appliedStyle: string | undefined;
        const wantsStyle =
          typeof args.styleId === 'string' ||
          args.color !== undefined ||
          args.x !== undefined ||
          args.y !== undefined ||
          args.scale !== undefined ||
          args.rotation !== undefined;
        if (wantsStyle) {
          const allowedStyles = [
            'classic',
            'minimal',
            'pop_yellow',
            'karaoke',
            'hormozi',
            'editorial_mix',
            'highlighter_tape',
          ];
          if (typeof args.styleId === 'string' && !allowedStyles.includes(args.styleId)) {
            throw new Error(`Unknown caption style "${args.styleId}". Use one of: ${allowedStyles.join(', ')}.`);
          }
          const styleRes = await this.docs.applyManualCommand(
            projectId,
            {
              type: 'set_caption_style',
              ...(typeof args.styleId === 'string' ? { styleId: args.styleId } : {}),
              ...(typeof args.color === 'string' ? { color: args.color } : {}),
              ...(typeof args.x === 'number' ? { x: clampNum(args.x, -100, 100) } : {}),
              ...(args.y !== undefined ? { y: clampCaptionY(args.y) } : {}),
              ...(typeof args.scale === 'number' ? { scale: clampNum(args.scale, 0.5, 2.5) } : {}),
              ...(typeof args.rotation === 'number' ? { rotation: clampNum(args.rotation, -180, 180) } : {}),
            },
            'agent',
            undoGroupId,
          );
          if (typeof args.styleId === 'string') appliedStyle = args.styleId;
          void styleRes;
        }
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'caption',
          title: enabled ? 'Subtítulos activados' : 'Subtítulos ocultados',
          detail: appliedStyle ? `Estilo ${appliedStyle}` : 'Sincronizados',
          jumpToSec: 0,
        };
        this.emitCard(ctx, card);
        return { ok: true, data: { enabled, styleId: appliedStyle, canUndo: res.canUndo }, card };
      }

      case 'place_graphic_or_hook': {
        const text = String(args.text ?? '').trim();
        const rawHtml = typeof args.html === 'string' && args.html.trim() ? args.html.trim() : undefined;
        // Native species: the agent picks a styleId, the server renders the
        // native HTML — same string feeds preview DOM and export Chrome raster.
        const speciesHtml =
          !rawHtml && isSpeciesStyleId(args.styleId)
            ? buildSpeciesHtml(args.styleId, text, typeof args.color === 'string' ? args.color : undefined)
            : undefined;
        const html = rawHtml ?? speciesHtml;
        const layer = HookLayerSchema.parse(args.layer ?? 'front');
        const styleId = typeof args.styleId === 'string' ? args.styleId : 'bold';
        const startSec = typeof args.startSec === 'number' ? Math.max(0, args.startSec) : undefined;
        const durationSec = typeof args.durationSec === 'number' ? Math.max(0.2, args.durationSec) : undefined;
        const clipId = typeof args.clipId === 'string' ? args.clipId : undefined;

        if (html || startSec !== undefined || durationSec !== undefined || typeof args.x === 'number' || typeof args.y === 'number' || typeof args.slot === 'string') {
          let createdId = clipId ?? `gfx_${nanoid(6)}`;
          // Slot auto-placement: when the agent omits y, assign the first
          // free vertical slot for the clip's time window so simultaneous
          // graphics can never stack on each other. Explicit y always wins.
          const slotByName: Record<string, number> = { top: -32, upper: -14, center: 4 };
          let autoY: number | undefined;
          let slotAuto = false;
          const preDoc = await this.docs.ensureDocument(projectId);
          const preFps = preDoc.canvas.fps || 30;
          type GraphicClip = Extract<
            (typeof preDoc.timeline.tracks)[number]['clips'][number],
            { kind: 'graphic' }
          >;
          const preGfx = (
            preDoc.timeline.tracks.find((t) => t.role === 'graphics')?.clips ?? []
          ).filter(
            (c): c is GraphicClip => c.kind === 'graphic' && (!clipId || c.id !== clipId),
          );
          const winStart = startSec ?? 0;
          const winEnd = winStart + (durationSec ?? 3);
          const occupiedY = preGfx
            .filter((c) => {
              const s = c.startFrame / preFps;
              return s < winEnd && s + c.durationFrames / preFps > winStart;
            })
            .map((c) => {
              const by = (c.block as unknown as Record<string, unknown> | undefined)?.y;
              return typeof by === 'number' ? by : -32;
            });
          if (typeof args.y === 'number') {
            autoY = clampNum(args.y, -44, 44);
          } else if (typeof args.slot === 'string' && args.slot in slotByName) {
            autoY = slotByName[args.slot]!;
          } else if (!clipId || !preGfx.some((c) => c.id === clipId)) {
            autoY = pickFreeGraphicSlot(occupiedY);
            slotAuto = true;
          }
          const overlapWarning =
            typeof args.y === 'number' && occupiedY.some((o) => Math.abs(o - autoY!) < GRAPHIC_SLOT_MIN_GAP)
              ? `Overlaps another graphic in the same time window; consider y=${pickFreeGraphicSlot(occupiedY.concat([autoY!]))} or omit y for auto-slot.`
              : undefined;
          await this.docs.commitMutation(
            projectId,
            html ? 'Overlay HTML/SVG' : `Gráfico: ${text.slice(0, 24)}`,
            'agent',
            (doc) => {
              const fps = doc.canvas.fps || 30;
              if (layer === 'behind') {
                doc.appearance.personFx = { ...(doc.appearance.personFx ?? {}), personFront: true };
              }
              let gfxTrack = doc.timeline.tracks.find((t) => t.role === 'graphics');
              if (!gfxTrack) {
                gfxTrack = {
                  id: 'track_graphics',
                  type: 'graphics',
                  role: 'graphics',
                  name: 'Hooks y texto',
                  muted: false,
                  hidden: false,
                  locked: false,
                  syncLocked: true,
                  stackOrder: 20,
                  clips: [],
                };
                doc.timeline.tracks.push(gfxTrack);
              }
              const existing = clipId ? gfxTrack.clips.find((c) => c.id === clipId && c.kind === 'graphic') : undefined;
              // Keep text inside the visible frame: offsets are % from center.
              // ±44 keeps even scaled text on screen; rotation is bounded by schema.
              const blockPatch: Record<string, unknown> = {
                ...(text ? { text } : {}),
                ...(html ? { html } : {}),
                ...(speciesHtml && typeof args.styleId === 'string' ? { species: args.styleId } : {}),
                style: styleId,
                personLayer: layer,
                ...(typeof args.color === 'string' ? { color: args.color } : {}),
                ...(typeof args.x === 'number' ? { x: clampNum(args.x, -44, 44) } : {}),
                ...(autoY !== undefined ? { y: autoY } : {}),
                ...(typeof args.scale === 'number' ? { scale: clampNum(args.scale, 0.4, 3) } : {}),
                ...(typeof args.rotation === 'number' ? { rotation: clampNum(args.rotation, -180, 180) } : {}),
              };
              if (existing && existing.kind === 'graphic') {
                createdId = existing.id;
                if (startSec !== undefined) existing.startFrame = Math.round(startSec * fps);
                if (durationSec !== undefined) existing.durationFrames = Math.max(1, Math.round(durationSec * fps));
                existing.block = {
                  ...(existing.block as unknown as Record<string, unknown>),
                  ...blockPatch,
                } as unknown as typeof existing.block;
              } else {
                gfxTrack.clips.push({
                  id: createdId,
                  kind: 'graphic',
                  startFrame: Math.round((startSec ?? 0) * fps),
                  durationFrames: Math.max(1, Math.round((durationSec ?? 3) * fps)),
                  enabled: true,
                  anchor: { type: 'timeline' },
                  block: blockPatch as unknown as never,
                });
              }
            },
            undoGroupId,
          );
          const card: CopilotChangeCard = {
            id: nanoid(6),
            icon: html ? 'hook' : 'text',
            title: html ? 'Overlay HTML/SVG colocado' : 'Gráfico actualizado',
            detail: text || 'Overlay personalizado',
            jumpToSec: startSec ?? 0,
          };
          this.emitCard(ctx, card);
          return {
            ok: true,
            data: {
              clipId: createdId,
              text,
              hasHtml: Boolean(html),
              layer,
              y: autoY,
              slotAuto,
              ...(overlapWarning ? { overlapWarning } : {}),
            },
            card,
          };
        }

        const res = await this.docs.applyManualCommand(
          projectId,
          {
            type: 'set_hook_config',
            clipId,
            text,
            layer,
            styleId,
            libraryHookId: typeof args.libraryHookId === 'string' ? args.libraryHookId : undefined,
          },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return { ok: true, data: { text, layer, styleId }, card: res.card };
      }

      case 'place_or_update_overlay': {
        const clipId = typeof args.clipId === 'string' ? args.clipId : undefined;
        // Live slot: creator fills it later in the editor. Empty slots carry
        // this placeholder assetId (no file, skipped by preview/export).
        const SLOT_EMPTY_ASSET_ID = '__slot_empty';
        const slotDecl =
          typeof args.slotLabel === 'string' && args.slotLabel.trim()
            ? {
                label: args.slotLabel.trim().slice(0, 60),
                accepts:
                  args.slotAccepts === 'image' || args.slotAccepts === 'video'
                    ? args.slotAccepts
                    : ('any' as const),
                ...(typeof args.slotParentClipId === 'string' && args.slotParentClipId
                  ? { parentClipId: args.slotParentClipId }
                  : {}),
              }
            : undefined;
        const assetId =
          typeof args.assetId === 'string'
            ? args.assetId
            : slotDecl && !clipId
              ? SLOT_EMPTY_ASSET_ID
              : undefined;
        const startSec = typeof args.startSec === 'number' ? Math.max(0, args.startSec) : 0;
        const durationSec = typeof args.durationSec === 'number' ? Math.max(0.2, args.durationSec) : 4;
        let finalId = clipId ?? `ov_${nanoid(6)}`;
        // Ensure any referenced project attachment is registered in doc.assets so preview never renders black.
        const metaOv = assetId ? await this.store.getProjectMeta(projectId) : null;
        const matchedAtt = assetId ? metaOv?.brief.attachments.find((a) => a.id === assetId) : undefined;
        const { basename: ovBasename } = await import('node:path');
        await this.docs.commitMutation(
          projectId,
          'Overlay actualizado',
          'agent',
          (doc) => {
            if (assetId && !doc.assets[assetId] && matchedAtt?.filePath) {
              const fname = ovBasename(matchedAtt.filePath);
              doc.assets[assetId] = {
                id: assetId,
                kind: matchedAtt.kind === 'image' ? 'image' : 'video',
                label: matchedAtt.label || assetId,
                locator: {
                  remoteUrl: `/api/projects/${projectId}/media/${fname}`,
                },
                metadata: {
                  durationSec: matchedAtt.durationSec ?? durationSec,
                  ...(matchedAtt.width ? { width: matchedAtt.width } : {}),
                  ...(matchedAtt.height ? { height: matchedAtt.height } : {}),
                  hasAudio: false,
                },
              };
            }
            const fps = doc.canvas.fps || 30;
            let targetClip: Record<string, unknown> | undefined;
            if (clipId) {
              for (const t of doc.timeline.tracks) {
                const found = t.clips.find((c) => c.id === clipId && c.kind === 'media');
                if (found) {
                  targetClip = found as unknown as Record<string, unknown>;
                  break;
                }
              }
            }
            if (!targetClip) {
              if (!assetId) throw new Error('assetId is required when creating a new overlay');
              const startF = Math.round(startSec * fps);
              const durF = Math.max(1, Math.round(durationSec * fps));
              const endF = startF + durF;
              // Automatic multi-lane overlay stacking: pick the first broll lane without time overlap
              // so simultaneous overlays (e.g. background panel + floating CTA) never collide.
              let broll = undefined as (typeof doc.timeline.tracks)[number] | undefined;
              for (let lane = 1; lane <= 8; lane++) {
                const laneId = lane === 1 ? 'track_broll' : `track_broll_${lane}`;
                const existing = doc.timeline.tracks.find((t) => t.id === laneId);
                if (existing) {
                  const hasOverlap = existing.clips.some(
                    (c) =>
                      c.enabled !== false &&
                      c.startFrame < endF &&
                      c.startFrame + c.durationFrames > startF,
                  );
                  if (!hasOverlap) {
                    broll = existing;
                    break;
                  }
                  continue;
                }
                broll = {
                  id: laneId,
                  type: 'visual',
                  role: 'broll',
                  name: lane === 1 ? 'Overlay / B-roll' : `Overlay ${lane}`,
                  muted: false,
                  hidden: false,
                  locked: false,
                  syncLocked: true,
                  stackOrder: 10 + (lane - 1),
                  clips: [],
                };
                doc.timeline.tracks.push(broll);
                break;
              }
              if (!broll) {
                broll = doc.timeline.tracks.find((t) => t.role === 'broll')!;
              }
              const newClip = {
                id: finalId,
                kind: 'media' as const,
                assetId,
                startFrame: startF,
                durationFrames: durF,
                sourceInSec: 0,
                sourceOutSec: durationSec,
                enabled: true,
                box: {
                  ...clampOverlayBox({
                    x: typeof args.x === 'number' ? args.x : undefined,
                    y: typeof args.y === 'number' ? args.y : undefined,
                    w: typeof args.w === 'number' ? args.w : undefined,
                    h: typeof args.h === 'number' ? args.h : undefined,
                  }),
                  ...(typeof args.rotation === 'number'
                    ? { rotation: clampNum(args.rotation, -180, 180) }
                    : {}),
                },
                pipLayout: {
                  layout: args.layer === 'behind_person' ? 'presenter' : 'inset',
                  borderRadius: typeof args.borderRadius === 'number' ? args.borderRadius : 16,
                  ...(args.layer ? { layer: args.layer } : {}),
                },
                ...(slotDecl ? { slot: slotDecl } : {}),
                video: { treatment: 'full' as const, audioMuted: true },
              };
              broll.clips.push(newClip as unknown as never);
              return;
            }
            if (typeof args.startSec === 'number') targetClip.startFrame = Math.round(args.startSec * fps);
            if (typeof args.durationSec === 'number') targetClip.durationFrames = Math.max(1, Math.round(args.durationSec * fps));
            const prevBox = (targetClip.box as Record<string, unknown> | undefined) ?? { x: 0.56, y: 0.08, w: 0.38, h: 0.28 };
            const mergedBox = clampOverlayBox({
              x: typeof args.x === 'number' ? args.x : (prevBox.x as number | undefined),
              y: typeof args.y === 'number' ? args.y : (prevBox.y as number | undefined),
              w: typeof args.w === 'number' ? args.w : (prevBox.w as number | undefined),
              h: typeof args.h === 'number' ? args.h : (prevBox.h as number | undefined),
            });
            targetClip.box = {
              ...prevBox,
              ...mergedBox,
              ...(typeof args.rotation === 'number' ? { rotation: clampNum(args.rotation, -180, 180) } : {}),
            };
            const prevPip = (targetClip.pipLayout as Record<string, unknown> | undefined) ?? { layout: 'inset' };
            targetClip.pipLayout = {
              ...prevPip,
              ...(typeof args.borderRadius === 'number' ? { borderRadius: args.borderRadius } : {}),
              ...(args.layer ? { layer: args.layer } : {}),
            };
            if (typeof args.assetId === 'string' && args.assetId) {
              targetClip.assetId = args.assetId;
              targetClip.sourceInSec = 0;
            }
            if (slotDecl) {
              targetClip.slot = {
                ...((targetClip.slot as Record<string, unknown> | undefined) ?? {}),
                ...slotDecl,
              };
            }
          },
          undoGroupId,
        );
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'layout',
          title: 'Overlay posicionado',
          detail: assetId ?? finalId,
          jumpToSec: startSec,
        };
        this.emitCard(ctx, card);
        return {
          ok: true,
          data: {
            clipId: finalId,
            ...(slotDecl
              ? { slot: { ...slotDecl, empty: assetId === SLOT_EMPTY_ASSET_ID } }
              : {}),
          },
          card,
        };
      }

      case 'add_or_update_audio': {
        const libraryItemId = String(args.libraryItemId ?? '');
        const startSec = typeof args.startSec === 'number' ? args.startSec : 0;
        const volumeDb = typeof args.volumeDb === 'number' ? args.volumeDb : -12;
        const res = await this.docs.applyManualCommand(
          projectId,
          {
            type: 'add_audio_from_library',
            libraryItemId,
            startSec,
            volumeDb,
            ...(typeof args.fadeInSec === 'number' ? { fadeInSec: Math.max(0, args.fadeInSec) } : {}),
            ...(typeof args.fadeOutSec === 'number' ? { fadeOutSec: Math.max(0, args.fadeOutSec) } : {}),
            ...(args.ducking === true ? { ducking: true as const } : {}),
          },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return {
          ok: true,
          data: {
            libraryItemId,
            volumeDb,
            fadeInSec: typeof args.fadeInSec === 'number' ? Math.max(0, args.fadeInSec) : undefined,
            fadeOutSec: typeof args.fadeOutSec === 'number' ? Math.max(0, args.fadeOutSec) : undefined,
            ducking: args.ducking === true,
          },
          card: res.card,
        };
      }

      case 'add_transition': {
        const atSec = typeof args.atSec === 'number' ? args.atSec : 0;
        const rawEffect = typeof args.effect === 'string' ? args.effect : 'dissolve';
        const allowed = ['none', 'dissolve', 'flash', 'zoom', 'whip_pan', 'shake'] as const;
        // Never silently swap an invented effect for dissolve: the agent must
        // know it failed so it retries with a real one.
        if (!allowed.includes(rawEffect as (typeof allowed)[number])) {
          throw new Error(`Unknown transition "${rawEffect}". Use one of: ${allowed.join(', ')}.`);
        }
        const effect = rawEffect as (typeof allowed)[number];
        const durationSec = typeof args.durationSec === 'number' ? args.durationSec : 0.35;
        const res = await this.docs.applyManualCommand(
          projectId,
          { type: 'set_transition', atSec, effect, durationSec },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return { ok: true, data: { effect, atSec, durationSec }, card: res.card };
      }

      case 'fetch_reference_media': {
        const rawUrl = String(args.url ?? '').trim();
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(rawUrl);
        } catch {
          return { ok: false, error: 'Invalid URL: pass a direct http(s) media or post URL.' };
        }
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          return { ok: false, error: 'Only http(s) URLs are allowed.' };
        }
        if (parsedUrl.username || parsedUrl.password) {
          return { ok: false, error: 'URLs must not include credentials.' };
        }
        const meta0 = await this.store.getProjectMeta(projectId);
        if (!meta0) return { ok: false, error: 'Project not found' };
        const attId = nanoid(8);
        const mediaDir = this.store.projectMediaDir(projectId);
        const MAX_BYTES = 150 * 1024 * 1024;

        const downloadDirect = async (): Promise<{ filename: string; kind: 'video' | 'image' } | null> => {
          let res: Response;
          try {
            res = await fetch(rawUrl, { redirect: 'follow' });
          } catch {
            return null;
          }
          if (!res.ok || !res.body) return null;
          const ct = (res.headers.get('content-type') ?? '').toLowerCase();
          const pathLower = parsedUrl.pathname.toLowerCase();
          const isVideo =
            ct.startsWith('video/') || /\.(mp4|mov|m4v|webm)(\?|$)/.test(pathLower);
          const isImage =
            ct.startsWith('image/') || /\.(jpe?g|png|webp|gif)(\?|$)/.test(pathLower);
          if (!isVideo && !isImage) return null;
          const ext = isVideo
            ? pathLower.includes('.mov') ? '.mov' : pathLower.includes('.webm') ? '.webm' : '.mp4'
            : pathLower.includes('.png') ? '.png' : pathLower.includes('.webp') ? '.webp' : pathLower.includes('.gif') ? '.gif' : '.jpg';
          const filename = `${attId}${ext}`;
          const buf = await res.arrayBuffer().catch(() => null);
          if (!buf || buf.byteLength === 0 || buf.byteLength > MAX_BYTES) return null;
          await writeFile(join(mediaDir, filename), new Uint8Array(buf));
          return { filename, kind: isVideo ? 'video' : 'image' };
        };

        const downloadWithYtDlp = async (): Promise<{ filename: string; kind: 'video' | 'image' } | null> => {
          try {
            await execFileAsync('yt-dlp', ['--version'], { timeout: 15000 });
          } catch {
            return null;
          }
          const template = join(mediaDir, `${attId}.%(ext)s`);
          try {
            await execFileAsync(
              'yt-dlp',
              [
                '--no-playlist',
                '--max-filesize', '150m',
                '-f', 'bv*+ba/b/best',
                '--merge-output-format', 'mp4',
                '--no-warnings',
                '-o', template,
                rawUrl,
              ],
              { timeout: 180000, maxBuffer: 8 * 1024 * 1024 },
            );
          } catch {
            return null;
          }
          const { readdirSync } = await import('node:fs');
          const hit = readdirSync(mediaDir).find((f) => f.startsWith(`${attId}.`) && !f.endsWith('.thumb.jpg'));
          if (!hit) return null;
          const lower = hit.toLowerCase();
          if (!/\.(mp4|mov|m4v|webm|mkv|jpg|jpeg|png|webp)$/.test(lower)) return null;
          return { filename: hit, kind: /\.(jpg|jpeg|png|webp)$/.test(lower) ? 'image' : 'video' };
        };

        const direct = await downloadDirect();
        const fetched = direct ?? (await downloadWithYtDlp());
        if (!fetched) {
          return {
            ok: false,
            error:
              'Could not fetch media from that URL. Direct media files (mp4/mov/jpg/png/webp) always work; social post links need yt-dlp installed on this machine, and private/login-only content is not accessible.',
          };
        }
        const absPath = join(mediaDir, fetched.filename);
        const label = typeof args.label === 'string' && args.label.trim()
          ? args.label.trim().slice(0, 80)
          : fetched.filename;
        const attachment: Record<string, unknown> = {
          id: attId,
          kind: fetched.kind,
          role: 'reference',
          label,
          filePath: `media/${fetched.filename}`,
        };
        if (fetched.kind === 'video') {
          try {
            const probe = await probeMediaFile(absPath);
            attachment.durationSec = probe.durationSec ?? 0;
            attachment.width = probe.width;
            attachment.height = probe.height;
            const thumbName = `${attId}.thumb.jpg`;
            const okThumb = await generateVideoThumbnail(absPath, join(mediaDir, thumbName));
            if (okThumb) attachment.thumbnailPath = `media/${thumbName}`;
          } catch {
            /* probe/thumbnail best-effort */
          }
        } else {
          attachment.thumbnailPath = `media/${fetched.filename}`;
        }
        await this.store.addAttachment(projectId, attachment as never);
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'layout',
          title: 'Referencia guardada',
          detail: label,
          jumpToSec: 0,
        };
        this.emitCard(ctx, card);
        return {
          ok: true,
          data: {
            attachmentId: attId,
            kind: fetched.kind,
            label,
            thumbnailPath: attachment.thumbnailPath,
          },
          card,
        };
      }

      case 'attach_brand_asset': {
        const metaB = await this.store.getProjectMeta(projectId);
        if (!metaB) return { ok: false, error: 'Project not found' };
        if (!metaB.brandId) {
          return { ok: false, error: 'This project has no brand linked. Ask her which brand this video is for.' };
        }
        const brand = await this.store.getBrand(metaB.brandId);
        const asset = brand?.assets.find((a) => a.id === String(args.brandAssetId ?? ''));
        if (!asset) {
          return { ok: false, error: `Brand asset "${String(args.brandAssetId ?? '')}" not found. Use an exact ID from brandKit.assets.` };
        }
        if (asset.kind !== 'video' && asset.kind !== 'image') {
          return { ok: false, error: `Brand asset "${asset.id}" is not a clip or image.` };
        }
        const { basename } = await import('node:path');
        const srcName = basename(String(asset.filePath ?? ''));
        if (!srcName || srcName.startsWith('.')) {
          return { ok: false, error: `Brand asset "${asset.id}" has no file to copy.` };
        }
        const { copyFile, mkdir } = await import('node:fs/promises');
        const mediaDir = this.store.projectMediaDir(projectId);
        await mkdir(mediaDir, { recursive: true });
        const ext = srcName.includes('.') ? srcName.slice(srcName.lastIndexOf('.')) : '.mp4';
        const attId = nanoid(8);
        const filename = `${attId}${ext}`;
        try {
          await copyFile(join(this.store.brandsAssetsDir, srcName), join(mediaDir, filename));
        } catch {
          return { ok: false, error: `Could not copy brand asset "${asset.id}" into the project.` };
        }
        const label =
          typeof args.label === 'string' && args.label.trim()
            ? args.label.trim().slice(0, 80)
            : asset.label;
        const attachment: Record<string, unknown> = {
          id: attId,
          kind: asset.kind,
          role: 'delivered_clip',
          label,
          filePath: `media/${filename}`,
          ...(typeof asset.durationSec === 'number' ? { durationSec: asset.durationSec } : {}),
          ...(typeof asset.width === 'number' ? { width: asset.width } : {}),
          ...(typeof asset.height === 'number' ? { height: asset.height } : {}),
        };
        // Reuse the brand thumbnail when it exists.
        const brandThumb = basename(String(asset.thumbnailPath ?? ''));
        if (brandThumb && !brandThumb.startsWith('.')) {
          const thumbName = `${attId}.thumb.jpg`;
          try {
            await copyFile(join(this.store.brandsAssetsDir, brandThumb), join(mediaDir, thumbName));
            attachment.thumbnailPath = `media/${thumbName}`;
          } catch {
            /* thumbnail best-effort */
          }
        }
        await this.store.addAttachment(projectId, attachment as never);
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'layout',
          title: 'Clip de marca añadido',
          detail: label,
          jumpToSec: 0,
        };
        this.emitCard(ctx, card);
        return {
          ok: true,
          data: { attachmentId: attId, kind: asset.kind, label, sourceBrandAssetId: asset.id },
          card,
        };
      }

      case 'inspect_reference': {
        const metaR = await this.store.getProjectMeta(projectId);
        if (!metaR) return { ok: false, error: 'Project not found' };
        const att = metaR.brief.attachments.find((a) => a.id === String(args.attachmentId ?? ''));
        if (!att) {
          return { ok: false, error: `Attachment "${String(args.attachmentId ?? '')}" not found. Use an exact ID from get_project_context brief.attachments.` };
        }
        if (att.kind === 'video') {
          return this.execute(
            'inspect_reference_video',
            { projectId, attachmentId: att.id, mode: 'mosaic', grid: '4x4' },
            ctx,
          );
        }
        if (att.kind !== 'image') {
          return { ok: false, error: `Attachment "${att.id}" is ${att.kind}, not an image or video.` };
        }
        const { basename } = await import('node:path');
        const { readFile, rm } = await import('node:fs/promises');
        const srcName = basename(String(att.filePath ?? ''));
        if (!srcName || srcName.startsWith('.')) {
          return { ok: false, error: `Attachment "${att.id}" has no readable file.` };
        }
        const absPath = join(this.store.projectMediaDir(projectId), srcName);
        // Downscale for the model: max 1024px, JPEG. RAM- and token-cheap.
        const viewPath = join(this.store.projectMediaDir(projectId), `view_${nanoid(6)}.jpg`);
        try {
          await execFileAsync(
            resolveFfmpegBin(),
            [
              '-y', '-i', absPath,
              '-vf', 'scale=w=min(iw\\,1024):h=-2',
              '-q:v', '4',
              viewPath,
            ],
            { timeout: 60000 },
          );
          const buf = await readFile(viewPath);
          const probe = await probeMediaFile(absPath).catch(() => null);
          return {
            ok: true,
            data: {
              attachmentId: att.id,
              label: att.label,
              width: probe?.width,
              height: probe?.height,
            },
            image: { data: buf.toString('base64'), mimeType: 'image/jpeg' },
          };
        } catch {
          return { ok: false, error: `Could not read reference image "${att.id}".` };
        } finally {
          await rm(viewPath, { force: true }).catch(() => undefined);
        }
      }

      case 'inspect_reference_video': {
        const metaV = await this.store.getProjectMeta(projectId);
        if (!metaV) return { ok: false, error: 'Project not found' };
        const id = String(args.attachmentId ?? '');
        const projectAttachment = metaV.brief.attachments.find((a) => a.id === id);
        const generated = !projectAttachment && args.mode === 'motion'
          ? (await this.docs.ensureDocument(projectId)).assets[id]
          : undefined;
        const att = projectAttachment ?? (generated?.kind === 'video' && generated.locator.remoteUrl ? {
          id, kind: 'video', label: generated.label ?? id, filePath: generated.locator.remoteUrl,
          durationSec: generated.metadata?.durationSec,
          width: generated.metadata?.width, height: generated.metadata?.height,
        } : undefined);
        if (!att) {
          return { ok: false, error: `Attachment "${String(args.attachmentId ?? '')}" not found.` };
        }
        if (att.kind !== 'video') {
          return { ok: false, error: `Attachment "${att.id}" is ${att.kind}, not a video. Use inspect_reference for images.` };
        }
        const { basename } = await import('node:path');
        const { readFile, rm } = await import('node:fs/promises');
        const srcName = basename(String(att.filePath ?? ''));
        if (!srcName || srcName.startsWith('.')) {
          return { ok: false, error: `Attachment "${att.id}" has no readable video file.` };
        }
        const absPath = join(this.store.projectMediaDir(projectId), srcName);
        const probe = await probeMediaFile(absPath).catch(() => null);
        const totalDur = Math.max(0.5, probe?.durationSec ?? att.durationSec ?? 10);
        const mode = (
          args.mode === 'frame' ||
          args.mode === 'clip_range' ||
          args.mode === 'measure' ||
          args.mode === 'observe' ||
          args.mode === 'motion'
            ? args.mode
            : 'mosaic'
        ) as 'mosaic' | 'frame' | 'clip_range' | 'measure' | 'observe' | 'motion';
        const outPath = join(this.store.projectMediaDir(projectId), `vview_${nanoid(6)}.jpg`);
        const ffmpeg = resolveFfmpegBin();

        try {
          if (mode === 'observe') {
            const { observeReferenceVideoWithOpenMotion } = await import('../providers/hyperframes-engine');
            const timesSec = Array.isArray(args.timesSec) && args.timesSec.length > 0
              ? args.timesSec.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
              : [Math.max(0.2, totalDur * 0.25), Math.max(0.4, totalDur * 0.5), Math.max(0.6, totalDur * 0.75)];
            const obs = await observeReferenceVideoWithOpenMotion({
              videoPath: absPath,
              timesSec,
              roi: typeof args.roi === 'string' ? args.roi : undefined,
              matte: args.matte === 'white' ? 'white' : 'black',
              spritesAtSec: typeof args.atSec === 'number' ? args.atSec : undefined,
            });
            try {
              const imgBuf = obs.contactSheetPath ? await readFile(obs.contactSheetPath) : null;
              return {
                ok: true,
                data: {
                  attachmentId: att.id,
                  label: att.label,
                  mode: 'observe',
                  observations: obs.observations,
                },
                ...(imgBuf ? { image: { data: imgBuf.toString('base64'), mimeType: 'image/jpeg' } } : {}),
              };
            } finally {
              await rm(obs.tmpDir, { recursive: true, force: true }).catch(() => undefined);
            }
          }

          if (mode === 'motion') {
            const { inspectMotionEvidence, measureMotionWithOpenMotion } = await import('../providers/hyperframes-engine');
            if (args.framePairs !== undefined) {
              const pairs = args.framePairs;
              if (!Array.isArray(pairs) || pairs.length < 1 || pairs.length > 12 ||
                  pairs.some((pair) => !Array.isArray(pair) || pair.length !== 2 ||
                    !pair.every(Number.isSafeInteger) || pair[0] < 0 || pair[0] >= pair[1])) {
                return { ok: false, error: 'Provide 1–12 native frame pairs with 0 <= from < to.' };
              }
              const { report, image } = await inspectMotionEvidence({
                videoPath: absPath, startSec: 0, endSec: totalDur, regions: {}, framePairs: pairs,
              });
              return {
                ok: true,
                data: { attachmentId: att.id, mode, motion: report },
                ...(image ? { image: { data: image.toString('base64'), mimeType: 'image/jpeg' } } : {}),
              };
            }
            const startSec = clampNum(typeof args.startSec === 'number' ? args.startSec : 0, 0, Math.max(0, totalDur - 0.2));
            const endSec = clampNum(
              typeof args.endSec === 'number' ? args.endSec : Math.min(totalDur, startSec + 3),
              Math.min(totalDur, startSec + 0.2),
              totalDur,
            );
            if (Array.isArray(args.regions) || args.changeMap === true || args.trackOverlay === true) {
              const regions: Record<string, { roi: string; axis?: [[number, number], [number, number]] }> = Object.create(null);
              for (const item of (Array.isArray(args.regions) ? args.regions : [])) {
                if (typeof item?.label !== 'string' || typeof item.roi !== 'string') {
                  return { ok: false, error: 'Each motion region requires a label and ROI.' };
                }
                if (Object.hasOwn(regions, item.label)) return { ok: false, error: 'Motion region labels must be unique.' };
                const [x, y, w, h] = item.roi.split(',').map(Number);
                if (item.axis?.some(([px, py]: [number, number]) =>
                  px < x || py < y || px >= x + w || py >= y + h
                )) {
                  return { ok: false, error: 'Motion axis anchors must be inside their region.' };
                }
                regions[item.label] = { roi: item.roi, axis: item.axis };
              }
              const { report, image } = await inspectMotionEvidence({
                videoPath: absPath, startSec, endSec, regions,
                changeMap: args.changeMap === true, trackOverlay: args.trackOverlay === true,
              });
              return {
                ok: true,
                data: { attachmentId: att.id, mode, startSec, endSec, motion: report },
                ...(image ? { image: { data: image.toString('base64'), mimeType: 'image/jpeg' } } : {}),
              };
            }
            const motion = await measureMotionWithOpenMotion({
              videoPath: absPath,
              startSec,
              endSec,
              roi: typeof args.roi === 'string' ? args.roi : undefined,
            });
            return {
              ok: true,
              data: {
                attachmentId: att.id,
                label: att.label,
                mode: 'motion',
                startSec,
                endSec,
                motion,
              },
            };
          }

          if (mode === 'measure') {
            const { measureVideoWithHyperframes } = await import('../providers/hyperframes-engine');
            const kind =
              args.measureKind === 'events' ||
              args.measureKind === 'look' ||
              args.measureKind === 'ink' ||
              args.measureKind === 'curve' ||
              args.measureKind === 'probe'
                ? args.measureKind
                : 'cuts';
            const measurement = await measureVideoWithHyperframes({
              videoPath: absPath,
              kind,
              startSec: typeof args.startSec === 'number' ? args.startSec : undefined,
              endSec: typeof args.endSec === 'number' ? args.endSec : undefined,
              atSec: typeof args.atSec === 'number' ? args.atSec : undefined,
            });
            return {
              ok: true,
              data: {
                attachmentId: att.id,
                label: att.label,
                mode: 'measure',
                measureKind: kind,
                measurement,
              },
            };
          }

          if (mode === 'frame') {
            const atSec = clampNum(typeof args.atSec === 'number' ? args.atSec : totalDur / 2, 0, Math.max(0, totalDur - 0.05));
            await execFileAsync(
              ffmpeg,
              [
                '-y',
                '-ss', atSec.toFixed(3),
                '-i', absPath,
                '-frames:v', '1',
                '-vf', 'scale=w=min(iw\\,1080):h=-2',
                '-q:v', '3',
                outPath,
              ],
              { timeout: 60000 },
            );
            const buf = await readFile(outPath);
            return {
              ok: true,
              data: {
                attachmentId: att.id,
                label: att.label,
                mode: 'frame',
                atSec: Math.round(atSec * 100) / 100,
                durationSec: Math.round(totalDur * 100) / 100,
                width: probe?.width ?? att.width,
                height: probe?.height ?? att.height,
              },
              image: { data: buf.toString('base64'), mimeType: 'image/jpeg' },
            };
          }

          // Mosaic or clip_range contact sheet
          const defaultGrid = mode === 'clip_range' ? '3x3' : '4x4';
          const grid = args.grid === '3x3' || args.grid === '5x5' || args.grid === '4x4' ? args.grid : defaultGrid;
          const cols = grid === '5x5' ? 5 : grid === '3x3' ? 3 : 4;
          const totalCells = cols * cols;
          const rangeStart = clampNum(typeof args.startSec === 'number' ? args.startSec : 0, 0, Math.max(0, totalDur - 0.2));
          const rangeEnd = clampNum(
            typeof args.endSec === 'number' ? args.endSec : totalDur,
            Math.min(totalDur, rangeStart + 0.2),
            totalDur,
          );
          const span = Math.max(0.2, rangeEnd - rangeStart);
          const sampleFps = totalCells / span;
          const cellW = cols === 5 ? 240 : cols === 3 ? 360 : 280;

          await execFileAsync(
            ffmpeg,
            [
              '-y',
              '-ss', rangeStart.toFixed(3),
              '-t', span.toFixed(3),
              '-i', absPath,
              '-vf', `fps=${sampleFps.toFixed(4)},scale=${cellW}:-2,tile=${cols}x${cols}:padding=4:margin=4:color=0x111111`,
              '-frames:v', '1',
              '-q:v', '4',
              outPath,
            ],
            { timeout: 90000 },
          );
          const buf = await readFile(outPath);

          // Detect scene cut timestamps on full mosaic mode so agent knows exact pacing & cuts
          let sceneCutsSec: number[] = [];
          if (mode === 'mosaic') {
            try {
              const { stderr } = await execFileAsync(
                ffmpeg,
                ['-i', absPath, '-vf', "select='gt(scene,0.28)',showinfo", '-f', 'null', '-'],
                { timeout: 60000, maxBuffer: 8 * 1024 * 1024 },
              );
              const matches = [...stderr.matchAll(/pts_time:([0-9.]+)/g)];
              sceneCutsSec = matches
                .map((m) => Math.round(parseFloat(m[1]!) * 100) / 100)
                .filter((t) => Number.isFinite(t) && t > 0.15)
                .slice(0, 40);
            } catch {
              sceneCutsSec = [];
            }
          }

          const frameTimestampsSec = Array.from({ length: totalCells }, (_, i) =>
            Math.round((rangeStart + ((i + 0.5) / totalCells) * span) * 100) / 100,
          );

          return {
            ok: true,
            data: {
              attachmentId: att.id,
              label: att.label,
              mode,
              grid,
              rangeStartSec: Math.round(rangeStart * 100) / 100,
              rangeEndSec: Math.round(rangeEnd * 100) / 100,
              durationSec: Math.round(totalDur * 100) / 100,
              width: probe?.width ?? att.width,
              height: probe?.height ?? att.height,
              frameTimestampsSec,
              sceneCutsSec,
              note: 'Cells read left-to-right, top-to-bottom matching frameTimestampsSec. Call mode="frame" at any timestamp to zoom in on typography, colors, or textures.',
            },
            image: { data: buf.toString('base64'), mimeType: 'image/jpeg' },
          };
        } catch (err) {
          return {
            ok: false,
            error: `Could not inspect reference video "${att.id}": ${err instanceof Error ? err.message : 'ffmpeg error'}`,
          };
        } finally {
          await rm(outPath, { force: true }).catch(() => undefined);
        }
      }

      case 'extract_frame_grid': {
        const source =
          args.source === 'timeline' || args.source === 'clip' || args.source === 'reference'
            ? args.source
            : 'reference';
        const count = typeof args.count === 'number' ? Math.round(clampNum(args.count, 4, 25)) : 12;
        const startSec = typeof args.startSec === 'number' ? Math.max(0, args.startSec) : undefined;
        const endSec = typeof args.endSec === 'number' ? Math.max(0.2, args.endSec) : undefined;

        const { basename } = await import('node:path');
        const { readFile, rm, stat } = await import('node:fs/promises');
        const { createHash } = await import('node:crypto');
        const { auditClipMotionVelocity, extractFrameGridFromVideo, extractNativeFrameGrid } = await import('../providers/hyperframes-engine');

        const native = args.startFrame !== undefined || args.frameCount !== undefined;
        if (native && (typeof args.startFrame !== 'number' || typeof args.frameCount !== 'number')) {
          return { ok: false, error: 'Provide both startFrame and frameCount for native sampling.' };
        }

        let videoPath = '';
        let totalDurationSec = 10;
        let label = source;

        if (source === 'timeline') {
          const doc = await this.docs.ensureDocument(projectId);
          const docHash = createHash('sha1').update(JSON.stringify(doc)).digest('hex').slice(0, 12);
          const renderFps = native && doc.canvas.fps === 60 ? 60 : 30;
          const qaFps = native ? renderFps : 10;
          const cacheFile = join(this.store.projectMediaDir(projectId), `_qa_v2_${qaFps}_${docHash}.mp4`);
          const exists = await stat(cacheFile).then(() => true).catch(() => false);
          if (!exists) {
            const { renderDocumentToMp4 } = await import('../providers/export-ffmpeg');
            await renderDocumentToMp4({
              projectDir: this.store.projectDir(projectId),
              document: doc as never,
              resolution: '1080p',
              fps: renderFps,
              outputPath: cacheFile,
              qaFast: true,
              qaNativeFrames: native,
            });
          }
          videoPath = cacheFile;
          const probe = await probeMediaFile(videoPath).catch(() => null);
          totalDurationSec = Math.max(0.5, probe?.durationSec ?? 15);
          label = `Composited timeline (${projectId})`;
        } else {
          const metaG = await this.store.getProjectMeta(projectId);
          if (!metaG) return { ok: false, error: 'Project not found' };
          const idArg = String(args.attachmentId ?? '');
          const att = metaG.brief.attachments.find((a) => a.id === idArg);
          if (att && att.filePath) {
            if (att.kind !== 'video') {
              return { ok: false, error: `Attachment "${att.id}" is ${att.kind}, not a video.` };
            }
            videoPath = join(this.store.projectMediaDir(projectId), basename(att.filePath));
            const probe = await probeMediaFile(videoPath).catch(() => null);
            totalDurationSec = Math.max(0.5, probe?.durationSec ?? att.durationSec ?? 10);
            label = att.label || att.id;
          } else {
            // Also resolve generated motion clips registered in doc.assets (not in brief.attachments).
            const docG = await this.docs.ensureDocument(projectId);
            const docAsset = (docG.assets as Record<string, { label?: string; locator?: { remoteUrl?: string }; metadata?: { durationSec?: number } }>)?.[idArg];
            const remoteUrl = docAsset?.locator?.remoteUrl ?? '';
            const candidateName = remoteUrl ? basename(remoteUrl) : `${idArg}.mp4`;
            const candidatePath = join(this.store.projectMediaDir(projectId), candidateName);
            const candidateWebm = join(this.store.projectMediaDir(projectId), `${idArg}.webm`);
            const hasMain = await stat(candidatePath).then(() => true).catch(() => false);
            const hasWebm = !hasMain && (await stat(candidateWebm).then(() => true).catch(() => false));
            if (!hasMain && !hasWebm) {
              return {
                ok: false,
                error: `Video attachment or generated clip "${idArg}" not found in project.`,
              };
            }
            videoPath = hasMain ? candidatePath : candidateWebm;
            const probe = await probeMediaFile(videoPath).catch(() => null);
            totalDurationSec = Math.max(0.5, probe?.durationSec ?? docAsset?.metadata?.durationSec ?? 10);
            label = docAsset?.label || idArg;
          }
        }

        const grid = native
          ? await extractNativeFrameGrid(videoPath, Number(args.startFrame), Number(args.frameCount))
          : await extractFrameGridFromVideo({ videoPath, startSec, endSec, count, totalDurationSec });
        const motionAudit =
          source === 'timeline' ? await auditClipMotionVelocity(videoPath, 1) : null;
        try {
          const buf = await readFile(grid.gridPath);
          return {
            ok: true,
            data: {
              source,
              label,
              sampling: native ? 'native' : 'uniform',
              ...('frameIndices' in grid ? { frameIndices: grid.frameIndices } : {}),
              grid: `${grid.cols}x${grid.rows}`,
              count: grid.count,
              rangeStartSec: grid.rangeStartSec,
              rangeEndSec: grid.rangeEndSec,
              totalDurationSec: Math.round(totalDurationSec * 100) / 100,
              frameTimestampsSec: grid.frameTimestampsSec,
              ...(motionAudit ? { motionAudit } : {}),
              note: 'Frames read left-to-right, top-to-bottom matching frameTimestampsSec.',
            },
            image: { data: buf.toString('base64'), mimeType: 'image/jpeg' },
          };
        } finally {
          await rm(grid.tmpDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }

      case 'generate_visual_asset': {
        const prompt = String(args.prompt ?? '').trim();
        const label = String(args.label ?? 'Ilustración generada').slice(0, 80);
        const transparent = args.transparent === true;
        const aspectRatio = typeof args.aspectRatio === 'string' ? args.aspectRatio : '1:1';
        const refAttId = typeof args.referenceAttachmentId === 'string' ? args.referenceAttachmentId : undefined;
        const refAtSec = typeof args.referenceAtSec === 'number' ? args.referenceAtSec : undefined;

        if (!prompt) return { ok: false, error: 'prompt is required for generate_visual_asset.' };

        const geminiKey = process.env.GEMINI_API_KEY?.trim();
        const openaiKey = process.env.OPENAI_API_KEY?.trim();
        if (!geminiKey && !openaiKey) {
          return {
            ok: false,
            error:
              'No image generation API key configured on the Kora server. Set GEMINI_API_KEY (recommended: Gemini Flash-Image / Imagen with reference style transfer) or OPENAI_API_KEY (gpt-image-1) in .env to enable high-craft illustration generation.',
          };
        }

        const { basename } = await import('node:path');
        const { readFile, writeFile, rm } = await import('node:fs/promises');
        let refImgBase64: string | null = null;
        let refMime = 'image/jpeg';

        // If a reference attachment (image or video) was provided, extract a style reference frame.
        if (refAttId) {
          const metaG = await this.store.getProjectMeta(projectId);
          const refAtt = metaG?.brief.attachments.find((a) => a.id === refAttId);
          if (refAtt?.filePath) {
            const refPath = join(this.store.projectMediaDir(projectId), basename(refAtt.filePath));
            const tmpRef = join(this.store.projectMediaDir(projectId), `styletmp_${nanoid(6)}.jpg`);
            try {
              if (refAtt.kind === 'video') {
                const at = refAtSec ?? Math.max(0.5, (refAtt.durationSec ?? 4) / 3);
                await execFileAsync(
                  resolveFfmpegBin(),
                  ['-y', '-ss', at.toFixed(2), '-i', refPath, '-frames:v', '1', '-vf', 'scale=w=min(iw\\,1024):h=-2', '-q:v', '3', tmpRef],
                  { timeout: 45000 },
                );
              } else if (refAtt.kind === 'image') {
                await execFileAsync(
                  resolveFfmpegBin(),
                  ['-y', '-i', refPath, '-vf', 'scale=w=min(iw\\,1024):h=-2', '-q:v', '3', tmpRef],
                  { timeout: 45000 },
                );
              }
              refImgBase64 = (await readFile(tmpRef)).toString('base64');
            } catch {
              refImgBase64 = null;
            } finally {
              await rm(tmpRef, { force: true }).catch(() => undefined);
            }
          }
        }

        let pngBuf: Buffer | null = null;
        if (geminiKey) {
          const parts: Array<Record<string, unknown>> = [];
          if (refImgBase64) {
            parts.push({ inline_data: { mime_type: refMime, data: refImgBase64 } });
          }
          parts.push({
            text:
              (refImgBase64
                ? 'Match the EXACT hand-drawn illustration style, brush texture, print grain, line weight, and color palette of the provided reference image. '
                : '') +
              prompt +
              (transparent
                ? ' Place the subject cleanly centered on a pure solid flat background with no shadows touching the edges so it can be cleanly cut out.'
                : ''),
          });
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image-preview:generateContent?key=${encodeURIComponent(geminiKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts }],
                generationConfig: { responseModalities: ['IMAGE'] },
              }),
            },
          );
          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            return { ok: false, error: `Gemini image generation failed (${res.status}): ${errText.slice(0, 240)}` };
          }
          const json = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string }; inline_data?: { data?: string } }> } }>;
          };
          const b64 =
            json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data || p.inline_data?.data)?.inlineData?.data ??
            json.candidates?.[0]?.content?.parts?.find((p) => p.inline_data?.data)?.inline_data?.data;
          if (b64) pngBuf = Buffer.from(b64, 'base64');
        } else if (openaiKey) {
          const sizeMap: Record<string, string> = {
            '1:1': '1024x1024',
            '9:16': '1024x1536',
            '16:9': '1536x1024',
            '4:5': '1024x1536',
          };
          const res = await fetch('https://api.openai.com/v1/images/generations', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${openaiKey}`,
            },
            body: JSON.stringify({
              model: 'gpt-image-1',
              prompt,
              size: sizeMap[aspectRatio] ?? '1024x1024',
              background: transparent ? 'transparent' : 'opaque',
              output_format: 'png',
            }),
          });
          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            return { ok: false, error: `OpenAI image generation failed (${res.status}): ${errText.slice(0, 240)}` };
          }
          const json = (await res.json()) as { data?: Array<{ b64_json?: string }> };
          const b64 = json.data?.[0]?.b64_json;
          if (b64) pngBuf = Buffer.from(b64, 'base64');
        }

        if (!pngBuf) {
          return { ok: false, error: 'Image generation provider returned no image bytes.' };
        }

        const genId = `gen_${nanoid(6)}`;
        const fileName = `${genId}.png`;
        const absPath = join(this.store.projectMediaDir(projectId), fileName);
        await writeFile(absPath, pngBuf);

        // If Gemini generated a non-transparent image and transparent=true was requested, run local rembg cutout.
        if (transparent && geminiKey) {
          const cutOut = join(this.store.projectMediaDir(projectId), `${genId}_cut.png`);
          try {
            await execFileAsync(
              'python3',
              [
                '-c',
                `from PIL import Image;from rembg import remove,new_session;im=Image.open(${JSON.stringify(absPath)});remove(im,session=new_session("u2net")).save(${JSON.stringify(cutOut)})`,
              ],
              { timeout: 120000 },
            );
            const cutBuf = await readFile(cutOut);
            await writeFile(absPath, cutBuf);
            pngBuf = cutBuf;
          } catch {
            /* keep original png if cutout fails */
          } finally {
            await rm(cutOut, { force: true }).catch(() => undefined);
          }
        }

        const probe = await probeMediaFile(absPath).catch(() => null);
        await this.store.addAttachment(projectId, {
          id: genId,
          kind: 'image',
          role: 'delivered_clip',
          label,
          filePath: `media/${fileName}`,
          thumbnailPath: `media/${fileName}`,
          width: probe?.width,
          height: probe?.height,
        });

        await this.docs.commitMutation(
          projectId,
          `Recurso visual generado: ${label}`,
          'agent',
          (doc) => {
            doc.assets[genId] = {
              id: genId,
              kind: 'image',
              label,
              locator: { remoteUrl: `/api/projects/${projectId}/media/${fileName}` },
              metadata: {
                durationSec: 5,
                ...(probe?.width ? { width: probe.width } : {}),
                ...(probe?.height ? { height: probe.height } : {}),
                hasAudio: false,
              },
            };
          },
          undoGroupId,
        );

        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'layout',
          title: 'Ilustración generada',
          detail: label,
          jumpToSec: 0,
        };
        this.emitCard(ctx, card);

        return {
          ok: true,
          data: {
            assetId: genId,
            label,
            width: probe?.width,
            height: probe?.height,
            note: `Embed inside render_motion_clip via <img src="{{asset:${genId}}}" /> or place on timeline via place_or_update_overlay(assetId="${genId}").`,
          },
          image: { data: pngBuf.toString('base64'), mimeType: 'image/png' },
          card,
        };
      }

      case 'render_motion_clip': {
        const html = String(args.html ?? '');
        const label = String(args.label ?? 'Clip animado').slice(0, 80);
        const durationSec = typeof args.durationSec === 'number' ? clampNum(args.durationSec, 0.5, 12) : 3;
        const fps = typeof args.fps === 'number' ? Math.round(clampNum(args.fps, 6, 60)) : 60;
        const width = typeof args.width === 'number' ? Math.round(clampNum(args.width, 360, 1080)) : 1080;
        const height = typeof args.height === 'number' ? Math.round(clampNum(args.height, 360, 1920)) : 1920;
        const backgroundColor = typeof args.backgroundColor === 'string' ? args.backgroundColor : '#F4EFE6';
        const timelineBody = typeof args.timelineBody === 'string' ? args.timelineBody : '';

        if (!html.trim()) return { ok: false, error: 'html is required for render_motion_clip.' };

        // Build map of project attachment IDs -> absolute local file paths for {{asset:ID}} embeds.
        const { basename: motBasename } = await import('node:path');
        const metaMot = await this.store.getProjectMeta(projectId);
        const assetFileMap: Record<string, string> = {};
        for (const a of metaMot?.brief.attachments ?? []) {
          if (a.filePath) {
            assetFileMap[a.id] = join(this.store.projectMediaDir(projectId), motBasename(a.filePath));
          }
        }

        const { auditClipMotionVelocity, renderHyperframesMotionClip } = await import('../providers/hyperframes-engine');
        const { copyFile, readFile, rm } = await import('node:fs/promises');
        const transparent = args.transparent === true;
        const rendered = await renderHyperframesMotionClip({
          html,
          timelineBody,
          durationSec,
          fps,
          width,
          height,
          backgroundColor,
          transparent,
          assetFileMap,
        });

        try {
          const motionId = `mot_${nanoid(6)}`;
          const outExt = transparent && rendered.mp4Path.endsWith('.webm') ? '.webm' : '.mp4';
          const fileName = `${motionId}${outExt}`;
          const destPath = join(this.store.projectMediaDir(projectId), fileName);
          await copyFile(rendered.mp4Path, destPath);
          const thumbName = `${motionId}.thumb.jpg`;
          await copyFile(rendered.mosaicPath, join(this.store.projectMediaDir(projectId), thumbName));
          const mosaicBuf = await readFile(rendered.mosaicPath);

          // NOTE: Generated motion clips live ONLY in doc.assets (never in brief.attachments)
          // so they never pollute the user's "Referencias" rail or bias future regenerations.
          // Register immediately in doc.assets so preview plays it with zero black frames.
          await this.docs.commitMutation(
            projectId,
            `Clip animado generado (${rendered.engine}): ${label}`,
            'agent',
            (doc) => {
              doc.assets[motionId] = {
                id: motionId,
                kind: 'video',
                label,
                locator: {
                  remoteUrl: `/api/projects/${projectId}/media/${fileName}`,
                },
                metadata: {
                  durationSec: rendered.durationSec,
                  width: rendered.width,
                  height: rendered.height,
                  hasAudio: false,
                },
              };
            },
            undoGroupId,
          );

          const card: CopilotChangeCard = {
            id: nanoid(6),
            icon: 'layout',
            title: 'Clip animado generado',
            detail: `${label} (${rendered.durationSec}s @ ${rendered.fps}fps · ${rendered.engine})`,
            jumpToSec: 0,
          };
          this.emitCard(ctx, card);

          const reviewThreshold = typeof args.maxAllowedHoldSec === 'number' &&
            Number.isFinite(args.maxAllowedHoldSec) && args.maxAllowedHoldSec > 0 &&
            args.maxAllowedHoldSec <= 12 ? args.maxAllowedHoldSec : undefined;
          const motionAudit = await auditClipMotionVelocity(destPath, reviewThreshold);

          return {
            ok: true,
            data: {
              assetId: motionId,
              label,
              durationSec: rendered.durationSec,
              width: rendered.width,
              height: rendered.height,
              fps: rendered.fps,
              engine: rendered.engine,
              lintWarnings: rendered.lintWarnings,
              ...(motionAudit ? { motionAudit } : {}),
              note: 'Review the full reveal, readable hold, and exit in the mosaic before placing the clip. If motionAudit flags TOO_SLOW, compare the held frames with the reference to determine whether the pause is intentional. Keep playback at 1x.',
            },
            image: { data: mosaicBuf.toString('base64'), mimeType: 'image/jpeg' },
            card,
          };
        } finally {
          await rm(rendered.tmpDir, { recursive: true, force: true }).catch(() => {});
        }
      }

      case 'make_cutout': {
        const metaC = await this.store.getProjectMeta(projectId);
        if (!metaC) return { ok: false, error: 'Project not found' };
        const src = metaC.brief.attachments.find((a) => a.id === String(args.attachmentId ?? ''));
        if (!src) {
          return { ok: false, error: `Attachment "${String(args.attachmentId ?? '')}" not found. Use an exact ID from get_project_context brief.attachments.` };
        }
        if (src.kind !== 'image') {
          return { ok: false, error: `Attachment "${src.id}" is ${src.kind}, not an image. make_cutout only works on photos.` };
        }
        const { basename } = await import('node:path');
        const { copyFile, rm: rmFile } = await import('node:fs/promises');
        const srcName = basename(String(src.filePath ?? ''));
        if (!srcName || srcName.startsWith('.')) {
          return { ok: false, error: `Attachment "${src.id}" has no readable file.` };
        }
        const absPath = join(this.store.projectMediaDir(projectId), srcName);
        const subject = args.subject === 'person' ? 'person' : 'product';
        const session = subject === 'person' ? 'u2net_human_seg' : 'u2net';
        const outId = `cut_${nanoid(6)}`;
        const outName = `${outId}.png`;
        const tmpIn = join(this.store.projectMediaDir(projectId), `${outId}_in.jpg`);
        try {
          await copyFile(absPath, tmpIn);
          await execFileAsync(
            'python3',
            [
              '-c',
              `from PIL import Image;from rembg import remove,new_session;im=Image.open(${JSON.stringify(tmpIn)});im.thumbnail((640,640));im.save(${JSON.stringify(tmpIn)});remove(im,session=new_session(${JSON.stringify(session)})).save(${JSON.stringify(join(this.store.projectMediaDir(projectId), outName))})`,
            ],
            { timeout: 180000 },
          );
          const cutLabel = String(args.label ?? `cutout: ${src.label ?? src.id}`).slice(0, 80);
          const saved = await this.store.addAttachment(projectId, {
            id: outId,
            kind: 'image',
            role: 'delivered_clip',
            label: cutLabel,
            filePath: `media/${outName}`,
          } as never);
          if (!saved) throw new Error('Could not register cutout attachment');
          return { ok: true, data: { attachmentId: outId, label: cutLabel } };
        } catch (err) {
          return {
            ok: false,
            error: `Cutout failed (${err instanceof Error ? err.message.slice(0, 200) : 'unknown'}). Needs python3 with rembg installed on the server machine.`,
          };
        } finally {
          await rmFile(tmpIn, { force: true }).catch(() => undefined);
        }
      }

      case 'place_library_element': {
        const libraryItemId = String(args.libraryItemId ?? '');
        if (!libraryItemId) return { ok: false, error: 'libraryItemId is required.' };
        const libCheck = await this.store.listLibrary({ category: 'hook' });
        const targetItem = libCheck.items.find((i) => i.id === libraryItemId);
        if (targetItem && targetItem.approved !== true) {
          return {
            ok: false,
            error:
              'Hook sin aprobar: la creadora debe aprobar este hook en /library antes de poder reutilizarlo en proyectos.',
          };
        }
        const startSec = typeof args.startSec === 'number' ? Math.max(0, args.startSec) : 0;
        const params =
          args.params && typeof args.params === 'object' && !Array.isArray(args.params)
            ? Object.fromEntries(
                Object.entries(args.params as Record<string, unknown>).map(([k, v]) => [
                  k,
                  String(v ?? ''),
                ]),
              )
            : undefined;
        const res = await this.docs.applyManualCommand(
          projectId,
          {
            type: 'add_element_from_library',
            libraryItemId,
            startSec,
            ...(typeof args.durationSec === 'number' ? { durationSec: Math.max(0.2, args.durationSec) } : {}),
            ...(typeof args.replaceClipId === 'string' && args.replaceClipId
              ? { replaceClipId: args.replaceClipId }
              : {}),
            ...(params ? { params } : {}),
          },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return { ok: true, data: { libraryItemId, startSec, card: res.card }, card: res.card };
      }

      case 'toggle_track_visibility': {
        const trackId = String(args.trackId ?? '');
        if (!trackId) return { ok: false, error: 'trackId is required.' };
        const res = await this.docs.applyManualCommand(
          projectId,
          { type: 'toggle_track_visibility', trackId, hidden: args.hidden === true },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return { ok: true, data: { trackId, hidden: args.hidden === true } };
      }

      case 'undo_last_turn': {
        const res = await this.docs.undo(projectId);
        return { ok: true, data: { undoneId: res.undoneId, canUndo: res.canUndo } };
      }

      // ---------- Group C: Library ----------
      case 'search_library': {
        const query = LibraryQuerySchema.parse({
          q: typeof args.q === 'string' ? args.q : undefined,
          category: typeof args.category === 'string' ? args.category : undefined,
          brand: typeof args.brand === 'string' ? args.brand : undefined,
          style: typeof args.style === 'string' ? args.style : undefined,
          source: typeof args.source === 'string' ? args.source : undefined,
          // Strict gate: only items explicitly approved by the creator can be reused by the AI agent.
          approvedOnly: true,
        });
        const res = await this.store.listLibrary(query);
        return { ok: true, data: res };
      }

      case 'save_hook_to_library': {
        // Blind saves are rejected: the agent must render the element with
        // preview_element and SEE it via inspect_reference first — that is
        // how the same broken clip gets generated twice otherwise.
        if (projectId && ctx.turnId && countTurnTool(ctx.turnId, 'preview_element') === 0) {
          return {
            ok: false,
            error:
              'Blind save rejected: call preview_element with this exact html, SEE the render with inspect_reference, fix it, and only then save. Unseen elements always ship broken.',
          };
        }
        const coverHtml = String(args.innerHtml ?? '');
        const coverBody = String(args.timelineBody ?? '');
        const rawParams = Array.isArray(args.params)
          ? args.params
              .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
              .map((p) => ({
                key: String(p.key ?? '').trim(),
                label: String(p.label ?? p.key ?? '').trim(),
                defaultValue: String(p.defaultValue ?? ''),
              }))
              .filter((p) => p.key.length > 0)
          : undefined;
        const item = await this.store.createLibraryItem({
          name: String(args.name ?? 'Hook IA'),
          category: 'hook',
          style: typeof args.style === 'string' ? args.style : 'Editorial',
          brand: typeof args.brand === 'string' ? args.brand : undefined,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : ['ia'],
          source: 'ai',
          approved: false,
          durationSec: typeof args.durationSec === 'number' ? args.durationSec : 2.5,
          element: {
            seedId: nanoid(8),
            innerHtml: String(args.innerHtml ?? '<h1>{{headline}}</h1>'),
            timelineBody: String(args.timelineBody ?? 'tl.from("h1",{opacity:0,duration:0.35},0);'),
            label: String(args.label ?? args.name ?? 'Hook IA'),
            ...(rawParams && rawParams.length > 0 ? { params: rawParams } : {}),
          },
        });
        // Cover thumbnail: same Chrome raster as preview/export, best-effort —
        // a missing cover must never fail the save.
        try {
          const { renderElementPreviewPng } = await import('../providers/export-ffmpeg');
          const { copyFile, rm } = await import('node:fs/promises');
          const { pngPath, tmpDir } = await renderElementPreviewPng({
            html: coverHtml,
            fullBleed: true,
            timelineBody: coverBody,
            lottieJson: '',
          });
          try {
            const coverName = `cover_${item.id}.png`;
            await copyFile(pngPath, join(this.store.libraryAssetsDir, coverName));
            await this.store.updateLibraryItem(item.id, {
              previewImagePath: `library/assets/${coverName}`,
            });
          } finally {
            await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
          }
        } catch {
          /* cover stays empty */
        }
        return { ok: true, data: { item } };
      }

      case 'preview_element': {
        const html = String(args.html ?? '');
        const lottieJson = typeof args.lottieJson === 'string' ? args.lottieJson : '';
        if (!html.trim() && !lottieJson.trim()) {
          return { ok: false, error: 'html or lottieJson is required.' };
        }
        const { renderElementPreviewPng } = await import('../providers/export-ffmpeg');
        const { copyFile, rm } = await import('node:fs/promises');
        const { pngPath, tmpDir } = await renderElementPreviewPng({
          html,
          fullBleed: args.fullBleed !== false,
          timelineBody: typeof args.timelineBody === 'string' ? args.timelineBody : '',
          lottieJson,
        });
        try {
          const previewId = `pv_${nanoid(6)}`;
          const fileName = `${previewId}.png`;
          await copyFile(pngPath, join(this.store.projectMediaDir(projectId), fileName));
          const att = await this.store.addAttachment(projectId, {
            id: previewId,
            kind: 'image',
            role: 'reference',
            label: `preview: ${String(args.label ?? 'elemento')}`.slice(0, 80),
            filePath: `media/${fileName}`,
          } as never);
          if (!att) throw new Error('Could not register preview attachment');
          return {
            ok: true,
            data: {
              attachmentId: previewId,
              note: 'Call inspect_reference with this attachmentId to SEE your render. Fix overlaps/legibility and preview again (max 3) before save_hook_to_library.',
            },
          };
        } finally {
          await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        }
      }
    }
  }
}
