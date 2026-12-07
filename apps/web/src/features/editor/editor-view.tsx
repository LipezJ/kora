import {
  ArrowsLeftRight,
  CaretDown as ChevronDown,
  ClosedCaptioning as Captions,
  CopySimple,
  Crop,
  Gauge,
  Layout as LayoutPanelTop,
  Microphone as Mic,
  MusicNotes as Music,
  PencilSimple,
  Plus,
  Scissors,
  Sparkle as Sparkles,
  SpeakerHigh as Volume2,
  SpeakerSlash,
  Stack as SquareStack,
  Sticker,
  TextAa as Type,
  Trash,
  UserFocus as ScanFace,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { useMemo, useRef, useState } from 'react';
import type { WizardStage } from '@/components/layout/wizard-header';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { usePlaybackClock } from '@/hooks/use-playback-clock';
import { mediaBasename } from '@/lib/format';
import { hookDraftKey, useDraft } from '@/lib/use-draft';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';
import { parseStudioDocument } from './document-parser';
import { EditorDrawers, type EditorToolSheet } from './editor-drawers';
import { EditorExport } from './editor-export';
import { EditorTimeline, type SelectedClipRef } from './editor-timeline';
import { PreviewPlayer } from './preview-player';
import type { WebCodecsPreviewEngine } from './webcodecs-engine';

export interface EditorViewProps {
  projectTitle: string;
  onClose: () => void;
  onOpenLibrary: () => void;
  onNavigateWizardStep: (step: WizardStage) => void;
}

const TOOL_RAIL: Array<{
  id: string;
  label: string;
  icon: typeof Sparkles;
  accent?: boolean;
  sheet?: Exclude<EditorToolSheet, null>;
  action?: () => void;
}> = [
  { id: 'copilot', label: 'Copiloto', icon: Sparkles, accent: true, sheet: 'copilot' },
  { id: 'audio', label: 'Audio', icon: Music, sheet: 'audio' },
  { id: 'hook', label: 'Texto', icon: Type, sheet: 'hook' },
  { id: 'voice', label: 'Voz', icon: Mic, sheet: 'voice' },
  { id: 'captions', label: 'Subtítulos', icon: Captions, sheet: 'captions' },
  { id: 'overlay', label: 'Overlay', icon: SquareStack, sheet: 'overlay' },
  { id: 'cutout', label: 'Recorte', icon: ScanFace, sheet: 'cutout' },
  { id: 'layout', label: 'Layout', icon: LayoutPanelTop, sheet: 'layout' },
];

export function EditorView({
  projectTitle,
  onClose,
  onOpenLibrary,
  onNavigateWizardStep,
}: EditorViewProps) {
  const { api, state, dispatchCommand, undoDocument, redoDocument, renameProject, deleteProject, closeProject } =
    useStudio();
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameName, setRenameName] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [projectBusy, setProjectBusy] = useState(false);
  const [sheet, setSheet] = useState<EditorToolSheet>(null);
  const [selectedClip, setSelectedClip] = useState<SelectedClipRef | null>(null);
  const [transitionAtSec, setTransitionAtSec] = useState<number | null>(null);
  // Borrador persistente por clip: si la pestaña se descarta, el texto sin guardar se restaura.
  const hookScopeId = selectedClip?.kind === 'graphic' ? selectedClip.id : 'new';
  const [hookText, setHookText] = useDraft(hookDraftKey(hookScopeId), '');
  const [hookLayer, setHookLayer] = useState<'front' | 'behind'>('behind');
  const [hookStyle, setHookStyle] = useState<string>('bold');
  const [hookColor, setHookColor] = useState<string>('#FCE588');
  const [hookFont, setHookFont] = useState<string>('sans');
  const [copilotInput, setCopilotInput] = useState('');

  const engineRef = useRef<WebCodecsPreviewEngine | null>(null);

  const timeline = useMemo(() => parseStudioDocument(state.document), [state.document]);
  const clock = usePlaybackClock({ totalDurationSec: timeline.totalDurationSec });

  const assetThumbnails = useMemo(() => {
    const map: Record<string, string> = {};
    const projectId = state.summary?.id;
    if (!projectId) return map;
    for (const scene of state.scenes) {
      for (const take of scene.takes) {
        const thumb = mediaBasename(take.thumbnailPath);
        if (thumb) {
          map[`take_${take.id}`] = api.getMediaUrl(projectId, thumb);
        }
      }
    }
    return map;
  }, [api, state.scenes, state.summary?.id]);

  const title = state.summary?.title ?? projectTitle;
  const hasClips = timeline.narrativeClips.length > 0;

  const handleTogglePlay = () => {
    engineRef.current?.unlockAudio();
    clock.togglePlay();
  };

  const handleSplitSelected = () => {
    if (!selectedClip) return;
    const atSec = clock.getCurrentSec();
    if (atSec <= selectedClip.startSec + 0.15 || atSec >= selectedClip.endSec - 0.15) return;
    void dispatchCommand({
      type: 'split_clip',
      clipId: selectedClip.id,
      atSec: Number(atSec.toFixed(2)),
    });
    setSelectedClip(null);
  };

  const handleRenameProject = async () => {
    const clean = renameName.trim();
    if (!clean || projectBusy) return;
    setProjectBusy(true);
    try {
      await renameProject(clean);
      toast.success('Nombre actualizado');
      setRenameOpen(false);
    } catch (err) {
      toast.error('No se pudo renombrar', err instanceof Error ? err.message : undefined);
    } finally {
      setProjectBusy(false);
    }
  };

  const handleDeleteProject = async () => {
    const projectId = state.summary?.id ?? state.activeProjectId;
    if (!projectId || projectBusy) return;
    setProjectBusy(true);
    try {
      await deleteProject(projectId);
      closeProject();
      setDeleteOpen(false);
      onClose();
    } catch (err) {
      toast.error('No se pudo eliminar', err instanceof Error ? err.message : undefined);
    } finally {
      setProjectBusy(false);
    }
  };

  const handleDeleteSelected = () => {
    if (!selectedClip) return;
    void dispatchCommand({
      type: 'delete_clip',
      clipId: selectedClip.id,
      ripple: selectedClip.kind === 'narrative',
    });
    setSelectedClip(null);
  };

  const handleDuplicateSelected = () => {
    if (!selectedClip) return;
    void dispatchCommand({ type: 'duplicate_clip', clipId: selectedClip.id });
    setSelectedClip(null);
  };

  const handleToggleClipMute = () => {
    if (!selectedClip) return;
    const nextMuted = !selectedClip.muted;
    void dispatchCommand({
      type: 'set_clip_mute',
      clipId: selectedClip.id,
      muted: nextMuted,
    });
    setSelectedClip({ ...selectedClip, muted: nextMuted });
  };

  const selectedClipTools = useMemo(() => {
    if (!selectedClip) return [];
    const actions: Array<{
      id: string;
      label: string;
      icon: typeof Scissors;
      destructive?: boolean;
      onClick: () => void;
    }> = [
      {
        id: 'deselect',
        label: 'Cerrar',
        icon: X,
        onClick: () => setSelectedClip(null),
      },
    ];

    if (selectedClip.kind === 'narrative') {
      actions.push(
        { id: 'split', label: 'Dividir', icon: Scissors, onClick: handleSplitSelected },
        { id: 'speed', label: 'Velocidad', icon: Gauge, onClick: () => setSheet('speed') },
        { id: 'framing', label: 'Encuadre', icon: Crop, onClick: () => setSheet('framing') },
        { id: 'voice', label: 'Volumen', icon: Volume2, onClick: () => setSheet('voice') },
        {
          id: 'mute',
          label: selectedClip.muted ? 'Activar' : 'Silenciar',
          icon: selectedClip.muted ? Volume2 : SpeakerSlash,
          onClick: handleToggleClipMute,
        },
        { id: 'duplicate', label: 'Duplicar', icon: CopySimple, onClick: handleDuplicateSelected },
        {
          id: 'replace',
          label: 'Reemplazar',
          icon: ArrowsLeftRight,
          onClick: () => setSheet('replace'),
        },
        { id: 'layout', label: 'Layout', icon: LayoutPanelTop, onClick: () => setSheet('layout') },
        { id: 'cutout', label: 'Recorte', icon: ScanFace, onClick: () => setSheet('cutout') },
      );
    } else if (selectedClip.kind === 'media') {
      const ovClip = timeline.mediaOverlayClips.find((c) => c.id === selectedClip.id);
      const overlappingNav = ovClip
        ? timeline.narrativeClips.find(
            (n) => n.startSec < ovClip.endSec && n.endSec > ovClip.startSec,
          )
        : undefined;
      const isSplitOverlay =
        overlappingNav?.layoutMode === 'split_bottom' || overlappingNav?.layoutMode === 'split_top';

      actions.push(
        { id: 'layout', label: 'Layout', icon: LayoutPanelTop, onClick: () => setSheet('layout') },
        ...(isSplitOverlay && overlappingNav
          ? [
              {
                id: 'invert-split',
                label: 'Invertir',
                icon: ArrowsLeftRight,
                onClick: () => {
                  const nextLayout =
                    overlappingNav.layoutMode === 'split_bottom' ? 'reaction_top' : 'split_screen';
                  void dispatchCommand({
                    type: 'set_clip_layout',
                    clipId: overlappingNav.id,
                    layout: nextLayout,
                  });
                },
              },
            ]
          : []),
        {
          id: 'replace',
          label: 'Cambiar',
          icon: ArrowsLeftRight,
          onClick: () => setSheet('replace'),
        },
        ...(ovClip?.slot
          ? [
              {
                id: 'fill-slot',
                label: ovClip.slot.empty ? 'Rellenar' : 'Cambiar recurso',
                icon: WarningCircle,
                onClick: () => setSheet('slots'),
              },
            ]
          : timeline.mediaOverlayClips.some((c) => c.slot?.parentClipId === selectedClip.id)
            ? [
                {
                  id: 'slots',
                  label: `Recursos (${timeline.mediaOverlayClips.filter((c) => c.slot?.parentClipId === selectedClip.id && c.slot?.empty).length})`,
                  icon: WarningCircle,
                  onClick: () => setSheet('slots'),
                },
              ]
            : []),
        { id: 'split', label: 'Dividir', icon: Scissors, onClick: handleSplitSelected },
        { id: 'voice', label: 'Volumen', icon: Volume2, onClick: () => setSheet('voice') },
        {
          id: 'mute',
          label: selectedClip.muted ? 'Activar' : 'Silenciar',
          icon: selectedClip.muted ? Volume2 : SpeakerSlash,
          onClick: handleToggleClipMute,
        },
        { id: 'overlay', label: 'Posición', icon: SquareStack, onClick: () => setSheet('overlay') },
        { id: 'duplicate', label: 'Duplicar', icon: CopySimple, onClick: handleDuplicateSelected },
        { id: 'cutout', label: 'Quitar fondo', icon: ScanFace, onClick: () => setSheet('cutout') },
      );
    } else if (selectedClip.kind === 'graphic') {
      const isElement =
        timeline.graphicClips.find((g) => g.id === selectedClip.id)?.html != null;
      actions.push(
        isElement
          ? { id: 'edit-element', label: 'Cambiar', icon: Sticker, onClick: () => setSheet('elementos') }
          : { id: 'edit-hook', label: 'Editar', icon: PencilSimple, onClick: () => setSheet('hook') },
        { id: 'duplicate', label: 'Duplicar', icon: CopySimple, onClick: handleDuplicateSelected },
      );
    } else if (selectedClip.kind === 'caption') {
      actions.push(
        {
          id: 'edit-caption',
          label: 'Editar',
          icon: PencilSimple,
          onClick: () => setSheet('captions'),
        },
        { id: 'duplicate', label: 'Duplicar', icon: CopySimple, onClick: handleDuplicateSelected },
      );
    } else if (selectedClip.kind === 'audio') {
      actions.push(
        { id: 'edit-audio', label: 'Volumen', icon: Music, onClick: () => setSheet('audio') },
        {
          id: 'mute-audio',
          label: selectedClip.muted ? 'Activar' : 'Silenciar',
          icon: selectedClip.muted ? Volume2 : SpeakerSlash,
          onClick: handleToggleClipMute,
        },
        { id: 'duplicate', label: 'Duplicar', icon: CopySimple, onClick: handleDuplicateSelected },
      );
    }

    actions.push({
      id: 'delete',
      label: 'Eliminar',
      icon: Trash,
      destructive: true,
      onClick: handleDeleteSelected,
    });
    return actions;
  }, [selectedClip, clock, dispatchCommand]);

  const activeEditingGraphic = useMemo(
    () =>
      selectedClip?.kind === 'graphic'
        ? timeline.graphicClips.find((g) => g.id === selectedClip.id) ?? null
        : null,
    [selectedClip, timeline.graphicClips],
  );

  const draftHook = useMemo(
    () =>
      sheet === 'hook' && hookText.trim()
        ? {
            text: hookText,
            styleId: hookStyle,
            layer: hookLayer,
            color: hookColor,
            fontFamily: hookFont,
            x: activeEditingGraphic?.x ?? 0,
            y: activeEditingGraphic?.y ?? 0,
            scale: activeEditingGraphic?.scale ?? 1,
            rotation: activeEditingGraphic?.rotation ?? 0,
          }
        : null,
    [sheet, hookText, hookStyle, hookLayer, hookColor, hookFont, activeEditingGraphic],
  );

  return (
    <div className="flex h-dvh flex-col bg-background pt-[env(safe-area-inset-top,0px)]">
      {/* Top Bar */}
      <header className="flex h-13 w-full shrink-0 items-center justify-between gap-2 px-3.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
          >
            <X className="size-5" />
          </button>
          <Menu>
            <MenuTrigger className="flex min-w-0 items-center gap-1 rounded-xl px-2 py-1 text-[15px] font-semibold tracking-tight text-foreground transition-colors hover:bg-secondary/70 active:scale-[0.97] cursor-pointer">
              <span className="truncate">{title}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
            </MenuTrigger>
            <MenuContent
              side="bottom"
              align="start"
              sideOffset={8}
              collisionPadding={16}
              className="z-50 flex w-[184px] flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-popover/96 shadow-2xl backdrop-blur-xl outline-none transition-[transform,opacity] duration-200 ease-[var(--ease-out)] [@starting-style]:scale-95 [@starting-style]:opacity-0"
            >
              <MenuItem
                value="brief"
                label="Ver brief"
                onSelect={() => onNavigateWizardStep(1)}
                className="flex h-11 items-center justify-between px-4 text-[14px] font-medium text-foreground outline-none transition-colors data-[highlighted]:bg-secondary/70 cursor-pointer"
              >
                <span>Brief</span>
              </MenuItem>
              <MenuItem
                value="script"
                label="Ver guión"
                onSelect={() => onNavigateWizardStep(2)}
                className="flex h-11 items-center justify-between px-4 text-[14px] font-medium text-foreground outline-none transition-colors data-[highlighted]:bg-secondary/70 cursor-pointer"
              >
                <span>Guión</span>
              </MenuItem>
              <MenuItem
                value="scenes"
                label="Ver tomas"
                onSelect={() => onNavigateWizardStep(3)}
                className="flex h-11 items-center justify-between px-4 text-[14px] font-medium text-foreground outline-none transition-colors data-[highlighted]:bg-secondary/70 cursor-pointer"
              >
                <span>Tomas</span>
              </MenuItem>
              <MenuItem
                value="rename"
                label="Renombrar proyecto"
                onSelect={() => {
                  setRenameName(state.summary?.title ?? '');
                  setRenameOpen(true);
                }}
                className="flex h-11 items-center justify-between px-4 text-[14px] font-medium text-foreground outline-none transition-colors data-[highlighted]:bg-secondary/70 cursor-pointer"
              >
                <span>Renombrar</span>
              </MenuItem>
              <MenuItem
                value="delete"
                label="Eliminar proyecto"
                onSelect={() => setDeleteOpen(true)}
                className="flex h-11 items-center justify-between px-4 text-[14px] font-medium text-destructive outline-none transition-colors data-[highlighted]:bg-destructive/10 cursor-pointer"
              >
                <span>Eliminar proyecto</span>
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>

        {hasClips && state.activeProjectId && (
          <EditorExport
            key={state.activeProjectId}
            projectId={state.activeProjectId}
            poster={assetThumbnails[timeline.narrativeClips[0]?.assetId ?? '']}
          />
        )}
      </header>

      {/* WebCodecs + Canvas 9:16 Interactive Preview Player */}
      <PreviewPlayer
        timeline={timeline}
        clock={clock}
        hasClips={hasClips}
        selectedClip={selectedClip}
        onSelectClip={setSelectedClip}
        onOpenClipEdit={(kind) => {
          if (kind === 'graphic') {
            const isElement =
              selectedClip?.kind === 'graphic' &&
              timeline.graphicClips.find((g) => g.id === selectedClip.id)?.html != null;
            // Custom elements are not text: re-tapping opens the library, never the text drawer.
            if (isElement) {
              onOpenLibrary();
              return;
            }
            setSheet('hook');
            return;
          }
          setSheet('captions');
        }}
        onDispatchCommand={dispatchCommand}
        engineRef={engineRef}
        draftHook={draftHook}
        layoutSheetOpen={sheet === 'layout'}
        onTogglePlay={handleTogglePlay}
      />

      {/* Interactive Multi-Track Timeline with Scrollable Time Ruler & Pinch-to-Zoom */}
      <EditorTimeline
        timeline={timeline}
        clock={clock}
        hasClips={hasClips}
        canUndo={state.canUndoDoc}
        canRedo={state.canRedoDoc}
        assetThumbnails={assetThumbnails}
        selectedClip={selectedClip}
        onSelectClip={setSelectedClip}
        onSelectTransition={(atSec) => {
          setTransitionAtSec(atSec);
          setSheet('transition');
        }}
        onTogglePlay={handleTogglePlay}
        onUndo={() => void undoDocument()}
        onRedo={() => void redoDocument()}
        onDispatchCommand={dispatchCommand}
        onAddClip={() => onNavigateWizardStep(3)}
      />

      {/* Bottom Tool Rail: Smooth Emil ease-out cross-fade between Default and Clip-Selected modes (zero layout shift) */}
      <footer className="w-full shrink-0 bg-background pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pt-2">
        <div className="relative h-[54px] w-full overflow-hidden">
          {/* Default Project Tools */}
          <div
            aria-hidden={Boolean(selectedClip)}
            className={cn(
              'no-scrollbar absolute inset-0 flex items-center gap-1 overflow-x-auto px-3 transition-[opacity,transform,filter] duration-180 ease-[var(--ease-out)] sm:justify-center sm:px-6',
              selectedClip
                ? 'pointer-events-none scale-[0.98] opacity-0 blur-[2px]'
                : 'scale-100 opacity-100 blur-0',
            )}
          >
            {[
              ...TOOL_RAIL,
              {
                id: 'elementos',
                label: 'Elementos',
                icon: Sticker,
                sheet: 'elementos' as const,
              },
            ].map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  type="button"
                  tabIndex={selectedClip ? -1 : 0}
                  onClick={() => {
                    if (tool.action) tool.action();
                    else if (tool.sheet) setSheet(tool.sheet);
                  }}
                  className="flex min-w-[60px] shrink-0 flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium text-foreground/85 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
                >
                  <Icon
                    className={cn('size-5', tool.accent && 'text-ai')}
                    weight={tool.accent ? 'fill' : 'bold'}
                  />
                  <span className={cn(tool.accent && 'text-ai')}>{tool.label}</span>
                </button>
              );
            })}
          </div>

          {/* Clip-Selected Contextual Tools */}
          <div
            aria-hidden={!selectedClip}
            className={cn(
              'no-scrollbar absolute inset-0 flex items-center gap-1 overflow-x-auto px-3 transition-[opacity,transform,filter] duration-180 ease-[var(--ease-out)] sm:justify-center sm:px-6',
              selectedClip
                ? 'scale-100 opacity-100 blur-0'
                : 'pointer-events-none scale-[0.98] opacity-0 blur-[2px]',
            )}
          >
            {selectedClipTools.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  type="button"
                  tabIndex={selectedClip ? 0 : -1}
                  onClick={tool.onClick}
                  className={cn(
                    'flex min-w-[60px] shrink-0 flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer',
                    tool.destructive ? 'text-destructive' : 'text-foreground/85',
                  )}
                >
                  <Icon className="size-5" weight="bold" />
                  <span>{tool.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </footer>

      {/* Sheet: Copiloto (Fase 7 will wire live streaming chat + change cards) */}
      <Sheet open={sheet === 'copilot'} onOpenChange={(o) => !o && setSheet(null)}>
        <SheetContent side="bottom">
          <div className="mb-4 grid grid-cols-[2.25rem_1fr_2.25rem] items-center">
            <span className="w-9" aria-hidden="true" />
            <div className="flex items-center justify-center gap-1.5 text-[16px] font-semibold tracking-tight text-foreground">
              <Sparkles className="size-4 text-ai" weight="fill" />
              <span>Copiloto</span>
            </div>
            <button
              type="button"
              aria-label="Cerrar Copiloto"
              onClick={() => setSheet(null)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground/85 transition-transform duration-150 ease-[var(--ease-out)] hover:bg-secondary active:scale-[0.92] cursor-pointer"
            >
              <ChevronDown className="size-5" />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!copilotInput.trim()) return;
              setCopilotInput('');
            }}
            className="flex h-12 items-center gap-2 rounded-full border border-border bg-background pl-3.5 pr-1.5"
          >
            <Plus className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={copilotInput}
              onChange={(e) => setCopilotInput(e.target.value)}
              placeholder="Pide otro ajuste..."
              className="w-full bg-transparent text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <button
              type="button"
              aria-label="Dictar por voz"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
            >
              <Mic className="size-4" />
            </button>
          </form>
        </SheetContent>
      </Sheet>

      {/* All Manual Editor Drawers */}
      <EditorDrawers
        sheet={sheet}
        transitionAtSec={transitionAtSec}
        onClose={() => setSheet(null)}
        timeline={timeline}
        clock={clock}
        selectedClip={selectedClip}
        hookText={hookText}
        hookLayer={hookLayer}
        hookStyle={hookStyle}
        hookColor={hookColor}
        hookFont={hookFont}
        onHookTextChange={setHookText}
        onHookLayerChange={setHookLayer}
        onHookStyleChange={setHookStyle}
        onHookColorChange={setHookColor}
        onHookFontChange={setHookFont}
        onDispatchCommand={dispatchCommand}
        onOpenLibrary={onOpenLibrary}
      />

      {/* Rename project */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent showClose={false} className="max-w-sm">
          <DialogTitle>Renombrar proyecto</DialogTitle>
          <input
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            maxLength={80}
            placeholder="Nombre del proyecto"
            className="h-12 rounded-2xl border border-border bg-background px-4 text-[15px] text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setRenameOpen(false)}
              className="inline-flex h-11 items-center justify-center rounded-2xl border border-border bg-card text-sm font-semibold text-foreground cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={projectBusy}
              onClick={() => void handleRenameProject()}
              className="inline-flex h-11 items-center justify-center rounded-2xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50 cursor-pointer"
            >
              Guardar
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete project */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent showClose={false} className="max-w-sm">
          <DialogTitle>¿Eliminar el proyecto?</DialogTitle>
          <DialogDescription>
            Se eliminará “{state.summary?.title ?? projectTitle}” con su guion, tomas y
            borrador. Esta acción no se puede deshacer.
          </DialogDescription>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setDeleteOpen(false)}
              className="inline-flex h-11 items-center justify-center rounded-2xl border border-border bg-card text-sm font-semibold text-foreground cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={projectBusy}
              onClick={() => void handleDeleteProject()}
              className="inline-flex h-11 items-center justify-center rounded-2xl bg-destructive px-4 text-sm font-semibold text-destructive-foreground disabled:opacity-50 cursor-pointer"
            >
              Eliminar
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
