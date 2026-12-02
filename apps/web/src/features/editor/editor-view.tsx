import {
  ArrowClockwise as Redo2,
  ArrowCounterClockwise as Undo2,
  CaretDown as ChevronDown,
  ClosedCaptioning as Captions,
  Layout as LayoutPanelTop,
  Microphone as Mic,
  MusicNotes as Music,
  Pause,
  Play,
  Plus,
  Sparkle as Sparkles,
  Stack as SquareStack,
  TextAa as Type,
  UserFocus as ScanFace,
  X,
} from '@phosphor-icons/react';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WizardStage } from '@/components/layout/wizard-header';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { usePlaybackClock } from '@/hooks/use-playback-clock';
import { formatTimecode, mediaBasename } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';
import { parseStudioDocument } from './document-parser';
import { EditorDrawers, type EditorToolSheet } from './editor-drawers';
import { EditorTimeline, type SelectedClipRef } from './editor-timeline';
import { PreviewPlayer } from './preview-player';
import type { WebCodecsPreviewEngine } from './webcodecs-engine';

export interface EditorViewProps {
  projectTitle: string;
  onClose: () => void;
  onOpenLibrary: () => void;
  onNavigateWizardStep: (step: WizardStage) => void;
}

const ZOOM_STEPS = [
  { label: '1s', pxPerSec: 48 },
  { label: '0.5s', pxPerSec: 84 },
  { label: '2s', pxPerSec: 28 },
] as const;

const TOOL_RAIL: Array<{
  id: Exclude<EditorToolSheet, null>;
  label: string;
  icon: typeof Sparkles;
  accent?: boolean;
}> = [
  { id: 'copilot', label: 'Copiloto', icon: Sparkles, accent: true },
  { id: 'audio', label: 'Audio', icon: Music },
  { id: 'hook', label: 'Texto', icon: Type },
  { id: 'voice', label: 'Voz', icon: Mic },
  { id: 'captions', label: 'Subtítulos', icon: Captions },
  { id: 'overlay', label: 'Overlay', icon: SquareStack },
  { id: 'cutout', label: 'Recorte', icon: ScanFace },
  { id: 'layout', label: 'Layout', icon: LayoutPanelTop },
];

export function EditorView({
  projectTitle,
  onClose,
  onOpenLibrary,
  onNavigateWizardStep,
}: EditorViewProps) {
  const { api, state, dispatchCommand, undoDocument, redoDocument } = useStudio();
  const [sheet, setSheet] = useState<EditorToolSheet>(null);
  const [selectedClip, setSelectedClip] = useState<SelectedClipRef | null>(null);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [hookText, setHookText] = useState('');
  const [hookLayer, setHookLayer] = useState<'front' | 'behind'>('behind');
  const [hookStyle, setHookStyle] = useState<string>('bold');
  const [copilotInput, setCopilotInput] = useState('');

  const engineRef = useRef<WebCodecsPreviewEngine | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);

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

  const activeZoom = ZOOM_STEPS[zoomIndex] ?? ZOOM_STEPS[0];
  const title = state.summary?.title ?? projectTitle;
  const hasClips = timeline.narrativeClips.length > 0;

  // Imperatively drive timecode at 60/120Hz (0 React re-renders)
  useEffect(() => {
    return clock.subscribe((sec) => {
      if (timecodeRef.current) {
        timecodeRef.current.textContent = formatTimecode(sec);
      }
    });
  }, [clock]);

  const handleTogglePlay = () => {
    engineRef.current?.unlockAudio();
    clock.togglePlay();
  };

  const handleEditSelectedClip = (clip: SelectedClipRef) => {
    if (clip.kind === 'graphic') setSheet('hook');
    else if (clip.kind === 'caption') setSheet('captions');
    else if (clip.kind === 'audio') setSheet('audio');
    else if (clip.kind === 'media') setSheet('overlay');
    else setSheet('layout');
  };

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
            </MenuContent>
          </Menu>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs font-semibold text-foreground/85">2K</span>
          <button
            type="button"
            className="h-8 rounded-full border border-border bg-secondary px-3.5 text-xs font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
          >
            Exportar
          </button>
        </div>
      </header>

      {/* WebCodecs + Canvas 9:16 Preview Player */}
      <PreviewPlayer
        timeline={timeline}
        clock={clock}
        hasClips={hasClips}
        engineRef={engineRef}
        draftHook={
          sheet === 'hook' && hookText.trim()
            ? { text: hookText, styleId: hookStyle, layer: hookLayer }
            : null
        }
        onTogglePlay={handleTogglePlay}
      />

      {/* Transport Row matching 5 · Editor@2x.png: Play | 00:00 / 00:30 | 1s | Undo Redo */}
      <div className="flex h-12 w-full shrink-0 items-center justify-between px-5 sm:px-6">
        <div className="flex items-center gap-4">
          <button
            type="button"
            aria-label={clock.playing ? 'Pausar' : 'Reproducir'}
            disabled={!hasClips}
            onClick={handleTogglePlay}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            {clock.playing ? (
              <Pause className="size-5" weight="fill" />
            ) : (
              <Play className="size-5" weight="fill" />
            )}
          </button>
          <span className="h-4 w-px bg-border" />
        </div>

        <div className="flex items-center gap-5 text-xs tabular-nums">
          <div className="flex flex-col items-center leading-tight">
            <span ref={timecodeRef} className="font-mono text-[13px] font-semibold text-foreground">
              {formatTimecode(0)}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {formatTimecode(timeline.totalDurationSec)}
            </span>
          </div>
          <span className="h-4 w-px bg-border" />
          <button
            type="button"
            aria-label="Cambiar escala del timeline"
            onClick={() => setZoomIndex((i) => (i + 1) % ZOOM_STEPS.length)}
            className="rounded-lg px-2 py-1 font-mono text-xs text-muted-foreground hover:bg-secondary/70 hover:text-foreground active:scale-[0.94] cursor-pointer"
          >
            {activeZoom.label}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="mr-2 h-4 w-px bg-border" />
          <button
            type="button"
            aria-label="Deshacer"
            disabled={!state.canUndoDoc}
            onClick={() => void undoDocument()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Undo2 className="size-4.5" />
          </button>
          <button
            type="button"
            aria-label="Rehacer"
            disabled={!state.canRedoDoc}
            onClick={() => void redoDocument()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Redo2 className="size-4.5" />
          </button>
        </div>
      </div>

      {/* Interactive Multi-Track Timeline */}
      <EditorTimeline
        timeline={timeline}
        clock={clock}
        pxPerSec={activeZoom.pxPerSec}
        assetThumbnails={assetThumbnails}
        selectedClip={selectedClip}
        onSelectClip={setSelectedClip}
        onEditSelectedClip={handleEditSelectedClip}
        onDispatchCommand={dispatchCommand}
        onAddClip={() => onNavigateWizardStep(3)}
      />

      {/* Bottom Scrollable Tool Rail */}
      <footer className="w-full shrink-0 bg-background pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pt-2">
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto px-3 sm:justify-center sm:px-6">
          {TOOL_RAIL.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => setSheet(tool.id)}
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

      {/* All Manual Editor Drawers (Layout, Texto/Hook, Audio, Voz, Subtítulos, Overlay, Recorte) */}
      <EditorDrawers
        sheet={sheet}
        onClose={() => setSheet(null)}
        timeline={timeline}
        clock={clock}
        selectedClip={selectedClip}
        hookText={hookText}
        hookLayer={hookLayer}
        hookStyle={hookStyle}
        onHookTextChange={setHookText}
        onHookLayerChange={setHookLayer}
        onHookStyleChange={setHookStyle}
        onDispatchCommand={dispatchCommand}
        onOpenLibrary={onOpenLibrary}
      />
    </div>
  );
}
