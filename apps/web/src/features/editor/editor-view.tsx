import { SCENE_LAYOUT_SPECS, type SceneLayoutId } from '@kora/shared';
import {
  ArrowClockwise as Redo2,
  ArrowCounterClockwise as Undo2,
  CaretDown as ChevronDown,
  ClosedCaptioning as Captions,
  Eye,
  Layout as LayoutPanelTop,
  Microphone as Mic,
  MusicNotes as Music,
  Play,
  Plus,
  Sparkle as Sparkles,
  SpeakerHigh as Volume2,
  Stack as SquareStack,
  TextAa as Type,
  UserFocus as ScanFace,
  X,
} from '@phosphor-icons/react';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { useState } from 'react';
import type { WizardStage } from '@/components/layout/wizard-header';
import { DrawerActionHeader } from '@/components/ui/drawer';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

type ActiveSheet = null | 'copilot' | 'layout' | 'hook';

const LAYOUT_IDS: SceneLayoutId[] = [
  'fullscreen',
  'presenter_cutout',
  'split_screen',
  'pip_bubble',
  'text_behind',
  'reaction_top',
];

const HOOK_STYLES = [
  { id: 'bold', sample: 'BOLD', className: 'font-black tracking-tight text-[#fce588]' },
  { id: 'editorial', sample: 'Editorial', className: 'font-serif italic text-white' },
  {
    id: 'pop',
    sample: 'POP',
    className: 'rounded-md bg-[#ff7833] px-2 py-0.5 text-xs font-black text-[#0b0b0e] -rotate-3',
  },
  {
    id: 'outline',
    sample: 'OUT',
    className: 'font-black tracking-wide text-transparent [-webkit-text-stroke:1.2px_#ffffff]',
  },
  { id: 'caps', sample: 'CAPS', className: 'font-extrabold tracking-widest text-white' },
] as const;

export interface EditorViewProps {
  projectTitle: string;
  onClose: () => void;
  onOpenLibrary: () => void;
  onNavigateWizardStep: (step: WizardStage) => void;
}

export function EditorView({
  projectTitle,
  onClose,
  onOpenLibrary,
  onNavigateWizardStep,
}: EditorViewProps) {
  const { state } = useStudio();
  const [sheet, setSheet] = useState<ActiveSheet>(null);
  const [hookText, setHookText] = useState('');
  const [hookLayer, setHookLayer] = useState<'front' | 'behind'>('behind');
  const [hookStyle, setHookStyle] = useState<string>('bold');
  const [layout, setLayout] = useState<SceneLayoutId>('presenter_cutout');
  const [autoCutout, setAutoCutout] = useState(true);
  const [copilotInput, setCopilotInput] = useState('');

  const title = state.summary?.title ?? projectTitle;

  return (
    <div className="flex h-dvh flex-col bg-background pt-[env(safe-area-inset-top,0px)]">
      {/* Top Bar (Pages 4 & 10) */}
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

      {/* Centered 9:16 Preview Canvas (flat solid surface, zero fake gradients) */}
      <div className="flex min-h-0 w-full flex-1 items-center justify-center px-6 py-2">
        <div className="relative flex aspect-[9/16] h-full max-h-[46dvh] items-center justify-center overflow-hidden rounded-[22px] border border-border bg-card">
          {hookText ? (
            <span className="px-4 text-center text-2xl font-black leading-tight text-[#fce588]">
              {hookText}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">9:16</span>
          )}
        </div>
      </div>

      {/* Transport Row (Pages 4 & 10) */}
      <div className="flex h-12 w-full shrink-0 items-center justify-between px-5 sm:px-6">
        <button
          type="button"
          aria-label="Reproducir"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
        >
          <Play className="size-4.5 fill-current" />
        </button>

        <div className="flex items-center gap-4 text-xs tabular-nums">
          <div className="flex flex-col items-center leading-tight">
            <span className="font-semibold text-foreground">00:00</span>
            <span className="text-[10px] text-muted-foreground">00:00</span>
          </div>
          <span className="h-4 w-px bg-border" />
          <span className="text-muted-foreground">1s</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Deshacer"
            disabled={!state.canUndoDoc}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Undo2 className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Rehacer"
            disabled={!state.canRedoDoc}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground disabled:opacity-35 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Redo2 className="size-4" />
          </button>
        </div>
      </div>

      {/* Multi-Track Timeline Shell (Pages 4 & 10) */}
      <section className="relative w-full shrink-0 border-y border-border bg-card py-2">
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-0 left-1/2 top-0 z-20 w-[2px] -translate-x-1/2 bg-foreground"
        />

        <div className="flex flex-col gap-1.5">
          <div className="flex h-8 items-center">
            <div className="flex w-14 shrink-0 items-center justify-center text-muted-foreground">
              <Eye className="size-3.5" />
            </div>
            <div className="h-7 flex-1" />
          </div>

          <div className="flex h-8 items-center">
            <div className="flex w-14 shrink-0 items-center justify-center text-muted-foreground">
              <Eye className="size-3.5" />
            </div>
            <div className="h-7 flex-1" />
          </div>

          <div className="flex h-8 items-center">
            <div className="flex w-14 shrink-0 items-center justify-center text-muted-foreground">
              <Volume2 className="size-3.5" />
            </div>
            <div className="h-7 flex-1" />
          </div>

          <div className="flex h-11 items-center">
            <div className="flex w-14 shrink-0 items-center justify-center gap-2 text-muted-foreground">
              <Volume2 className="size-3.5" />
              <Mic className="size-3.5" />
            </div>
            <div className="flex flex-1 items-center pl-[calc(50%-3.5rem)]">
              <button
                type="button"
                aria-label="Añadir clip"
                className="ml-2 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Bottom Scrollable Tool Rail (Pages 4 & 10) */}
      <footer className="w-full shrink-0 bg-background pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pt-2">
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto px-3 sm:justify-center sm:px-6">
          {[
            { id: 'copilot', label: 'Copiloto', icon: Sparkles, accent: true },
            { id: 'layout', label: 'Layout', icon: LayoutPanelTop },
            { id: 'audio', label: 'Audio', icon: Music },
            { id: 'hook', label: 'Texto', icon: Type },
            { id: 'voice', label: 'Voz', icon: Mic },
            { id: 'captions', label: 'Subtítulos', icon: Captions },
            { id: 'overlay', label: 'Overlay', icon: SquareStack },
            { id: 'cutout', label: 'Recorte', icon: ScanFace },
          ].map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => {
                  if (tool.id === 'copilot' || tool.id === 'layout' || tool.id === 'hook') {
                    setSheet(tool.id);
                  }
                }}
                className="flex min-w-[60px] shrink-0 flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium text-foreground/85 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
              >
                <Icon className={cn('size-5', tool.accent && 'text-ai')} />
                <span className={cn(tool.accent && 'text-ai')}>{tool.label}</span>
              </button>
            );
          })}
        </div>
      </footer>

      {/* Sheet: Copiloto (6 · Editor + Copiloto IA — centered title + collapse chevron, NO X/Check) */}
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

      {/* Sheet: Layout (Page 9) */}
      <Sheet open={sheet === 'layout'} onOpenChange={(o) => !o && setSheet(null)}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Layout"
            onCancel={() => setSheet(null)}
            onConfirm={() => setSheet(null)}
          />

          <div className="grid grid-cols-2 gap-2.5">
            {LAYOUT_IDS.map((id) => {
              const active = layout === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLayout(id)}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-2xl border p-3 text-center transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer',
                    active
                      ? 'border-white bg-white/[0.06] text-white'
                      : 'border-white/[0.07] bg-secondary/60 text-foreground/85',
                  )}
                >
                  <div className="flex h-9 w-6 items-center justify-center rounded-md border border-white/15 bg-[#262030]">
                    <div className="h-3 w-3 rounded-full bg-[#d8a788]" />
                  </div>
                  <span className="text-xs font-medium">{SCENE_LAYOUT_SPECS[id].label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between rounded-2xl bg-secondary/50 px-3.5 py-3">
            <span className="text-sm font-medium">Quitar fondo automáticamente</span>
            <Switch checked={autoCutout} onCheckedChange={setAutoCutout} />
          </div>
        </SheetContent>
      </Sheet>

      {/* Sheet: Hook (Page 11) */}
      <Sheet open={sheet === 'hook'} onOpenChange={(o) => !o && setSheet(null)}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Hook"
            onCancel={() => setSheet(null)}
            onConfirm={() => setSheet(null)}
          />

          <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-background px-3.5 py-2">
            <input
              value={hookText}
              onChange={(e) => setHookText(e.target.value)}
              placeholder="Texto del hook..."
              className="min-w-0 flex-1 bg-transparent font-semibold text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <button
              type="button"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[var(--ai-border)] bg-ai-surface px-3 text-xs font-semibold text-ai active:scale-[0.96] cursor-pointer"
            >
              <Sparkles className="size-3.5" />
              Variantes
            </button>
          </div>

          <SegmentedControl
            value={hookLayer}
            onValueChange={(next) => {
              if (next) setHookLayer(next);
            }}
            className="w-full"
          >
            <SegmentedControlItem value="front">Delante de ti</SegmentedControlItem>
            <SegmentedControlItem value="behind">Detrás de ti</SegmentedControlItem>
          </SegmentedControl>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Estilo</span>
              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  onOpenLibrary();
                }}
                className="text-xs font-semibold text-ai cursor-pointer"
              >
                Librería
              </button>
            </div>
            <div className="no-scrollbar -mx-1.5 -my-1.5 flex gap-2 overflow-x-auto p-1.5">
              {HOOK_STYLES.map((st) => {
                const active = hookStyle === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setHookStyle(st.id)}
                    className={cn(
                      'flex h-16 w-[76px] shrink-0 items-center justify-center rounded-2xl border bg-background transition-[transform,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                      active ? 'border-white' : 'border-white/[0.08]',
                    )}
                  >
                    <span className={cn('text-sm', st.className)}>{st.sample}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
