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
import type { LocalFsStore } from '../storage/fs-store';
import type { ProjectWsHub } from '../ws/hub';

export interface McpToolContext {
  projectId: string;
  turnId?: string;
  undoGroupId?: string;
}

export interface McpToolResult {
  ok: boolean;
  data?: unknown;
  card?: CopilotChangeCard;
  error?: string;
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

    switch (tool) {
      // ---------- Group A: Context, Script & Scenes ----------
      case 'get_project_context': {
        const meta = await this.store.getProjectMeta(projectId);
        if (!meta) return { ok: false, error: 'Project not found' };
        const brandKit = meta.brandId ? await this.store.getBrand(meta.brandId) : null;
        return {
          ok: true,
          data: {
            id: meta.id,
            title: meta.title,
            brandId: meta.brandId,
            brand: meta.brand,
            brandKit,
            brief: meta.brief,
            scenes: meta.scenes,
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
        const removeSilences = args.removeSilences !== false;
        const res = await this.docs.assembleDraftFromScenes(
          projectId,
          { removeSilences },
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
        return { ok: true, data: { sceneClipCount: res.sceneClipCount }, card };
      }

      case 'remove_silences': {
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
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'caption',
          title: enabled ? 'Subtítulos activados' : 'Subtítulos ocultados',
          detail: typeof args.styleId === 'string' ? `Estilo ${args.styleId}` : 'Sincronizados',
          jumpToSec: 0,
        };
        this.emitCard(ctx, card);
        return { ok: true, data: { enabled, canUndo: res.canUndo }, card };
      }

      case 'place_graphic_or_hook': {
        const text = String(args.text ?? '').trim();
        const layer = HookLayerSchema.parse(args.layer ?? 'front');
        const styleId = typeof args.styleId === 'string' ? args.styleId : 'bold';
        const res = await this.docs.applyManualCommand(
          projectId,
          {
            type: 'set_hook_config',
            clipId: typeof args.clipId === 'string' ? args.clipId : undefined,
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

      case 'add_or_update_audio': {
        const libraryItemId = String(args.libraryItemId ?? '');
        const startSec = typeof args.startSec === 'number' ? args.startSec : 0;
        const volumeDb = typeof args.volumeDb === 'number' ? args.volumeDb : -12;
        const res = await this.docs.applyManualCommand(
          projectId,
          { type: 'add_audio_from_library', libraryItemId, startSec, volumeDb },
          'agent',
          undoGroupId,
        );
        this.emitCard(ctx, res.card);
        return { ok: true, data: { libraryItemId, volumeDb }, card: res.card };
      }

      case 'add_transition': {
        const atSec = typeof args.atSec === 'number' ? args.atSec : 0;
        const effect = typeof args.effect === 'string' ? args.effect : 'dissolve';
        const durationSec = typeof args.durationSec === 'number' ? args.durationSec : 0.35;
        await this.docs.commitMutation(
          projectId,
          `transition:${effect}`,
          'agent',
          (doc) => {
            const fps = doc.canvas.fps || 30;
            doc.timeline.transitions = doc.timeline.transitions ?? [];
            doc.timeline.transitions.push({
              id: `tr_${nanoid(6)}`,
              startFrame: Math.round(atSec * fps),
              durationFrames: Math.max(2, Math.round(durationSec * fps)),
              effect: effect as NonNullable<typeof doc.timeline.transitions>[number]['effect'],
            });
          },
          undoGroupId,
        );
        const card: CopilotChangeCard = {
          id: nanoid(6),
          icon: 'layout',
          title: 'Transición añadida',
          detail: `${effect} · ${durationSec} s`,
          jumpToSec: atSec,
        };
        this.emitCard(ctx, card);
        return { ok: true, data: { effect, atSec }, card };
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
        });
        const res = await this.store.listLibrary(query);
        return { ok: true, data: res };
      }

      case 'save_hook_to_library': {
        const item = await this.store.createLibraryItem({
          name: String(args.name ?? 'Hook IA'),
          category: 'hook',
          style: typeof args.style === 'string' ? args.style : 'Editorial',
          brand: typeof args.brand === 'string' ? args.brand : undefined,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : ['ia'],
          source: 'ai',
          durationSec: typeof args.durationSec === 'number' ? args.durationSec : 2.5,
          element: {
            seedId: nanoid(8),
            innerHtml: String(args.innerHtml ?? '<h1>HOOK</h1>'),
            timelineBody: String(args.timelineBody ?? 'tl.from("h1",{opacity:0,duration:0.35},0);'),
            label: String(args.label ?? args.name ?? 'Hook IA'),
          },
        });
        return { ok: true, data: { item } };
      }
    }
  }
}
