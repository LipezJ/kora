import {
  Captions,
  ChevronDown,
  Eye,
  LayoutPanelTop,
  Mic,
  Music,
  Play,
  Plus,
  Redo2,
  ScanFace,
  Scissors,
  Sparkles,
  SquareStack,
  Type,
  Undo2,
  Volume2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

type ActiveSheet = null | 'copilot' | 'layout' | 'hook';

const HOOK_STYLES = [
  { id: 'bold', label: 'BOLD', sample: 'BOLD', className: 'font-black tracking-tight text-[#fce588]' },
  { id: 'editorial', label: 'Editorial', sample: 'Editorial', className: 'font-serif italic text-white' },
  {
    id: 'pop',
    label: 'POP',
    sample: 'POP',
    className: 'rounded-md bg-[#ff7833] px-2 py-0.5 text-xs font-black text-[#0b0b0e] -rotate-3',
  },
  {
    id: 'outline',
    label: 'OUT',
    sample: 'OUT',
    className: 'font-black tracking-wide text-transparent [-webkit-text-stroke:1.2px_#ffffff]',
  },
  { id: 'caps', label: 'CAPS', sample: 'CAPS', className: 'font-extrabold tracking-widest text-white' },
] as const;

const LAYOUT_GRID = [
  { id: 'fullscreen', label: 'Pantalla completa' },
  { id: 'presenter_cutout', label: 'Presenter · recorte' },
  { id: 'split_screen', label: 'Split-screen' },
  { id: 'pip_bubble', label: 'PiP · burbuja' },
  { id: 'text_behind', label: 'Texto detrás' },
  { id: 'reaction_top', label: 'Reacción arriba' },
] as const;

export interface EditorViewProps {
  projectTitle: string;
  onClose: () => void;
  onOpenLibrary: () => void;
}

export function EditorView({ projectTitle, onClose, onOpenLibrary }: EditorViewProps) {
  const [sheet, setSheet] = useState<ActiveSheet>(null);
  const [hookText, setHookText] = useState('SIN CÁMARA');
  const [hookLayer, setHookLayer] = useState<'front' | 'behind'>('behind');
  const [hookStyle, setHookStyle] = useState<string>('bold');
  const [layout, setLayout] = useState<string>('presenter_cutout');
  const [autoCutout, setAutoCutout] = useState(true);
  const [copilotInput, setCopilotInput] = useState('');

  return (
    <div className="flex h-dvh flex-col bg-background pt-[env(safe-area-inset-top,0px)]">
      {/* Top Bar: X | Title v | 2K | Exportar (Pages 4 & 11) */}
      <header className="mx-auto flex h-13 w-full max-w-md shrink-0 items-center justify-between gap-2 px-3.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Salir del editor"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white/8 active:scale-[0.94] cursor-pointer"
          >
            <X className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => toast.info('Selector de proyecto', 'Se conecta en Fase 5')}
            className="flex min-w-0 items-center gap-1 rounded-full px-1.5 py-1 text-[15px] font-semibold tracking-tight transition-colors hover:bg-white/6 cursor-pointer"
          >
            <span className="truncate">{projectTitle}</span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => toast.info('Calidad: 2K · 30 fps', 'Exportación real en Fase 8')}
            className="text-xs font-semibold text-foreground/85 transition-opacity hover:opacity-100 cursor-pointer"
          >
            2K
          </button>
          <button
            type="button"
            onClick={() => toast.info('Exportar MP4', 'Pipeline FFmpeg se conecta en Fase 8')}
            className="h-8 rounded-full border border-white/12 bg-secondary px-3.5 text-xs font-semibold text-white transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-accent active:scale-[0.96] cursor-pointer"
          >
            Exportar
          </button>
        </div>
      </header>

      {/* Centered 9:16 Preview Canvas */}
      <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 items-center justify-center px-6 py-2">
        <div className="relative flex aspect-[9/16] h-full max-h-[46dvh] flex-col items-center justify-between overflow-hidden rounded-[22px] border border-white/10 bg-gradient-to-b from-[#5d4739] via-[#533f33] to-[#47352b] p-4 shadow-2xl">
          {/* Hook Overlay Preview */}
          {hookLayer === 'behind' ? (
            <div className="pointer-events-none mt-4 text-center">
              <div className="text-[30px] font-black leading-[0.92] tracking-tight text-[#fce588]">
                {hookText || 'SIN CÁMARA'}
              </div>
            </div>
          ) : (
            <div className="z-20 mt-3 -rotate-2 rounded-xl border border-[#ffd88a]/70 bg-[#ff7833] px-3.5 py-2 text-center shadow-lg">
              <p className="text-[13px] font-extrabold leading-tight text-[#0b0b0e]">
                {hookText || '¿Mi piel cambió en 7 días?'}
              </p>
            </div>
          )}

          {/* Stylized creator silhouette placeholder for Fase 2 shell */}
          <div className="pointer-events-none relative z-10 flex flex-col items-center">
            <div className="h-16 w-14 rounded-full border-t-4 border-[#271b16] bg-[#d8a788]" />
            <div className="-mt-1 h-24 w-32 rounded-t-[48px] bg-[#ebe5dd]" />
          </div>

          <span className="sr-only">Vista previa vertical 9:16</span>
        </div>
      </div>

      {/* Transport Row: Play | 00:00 / 00:30 | 1s | Undo Redo */}
      <div className="mx-auto flex h-12 w-full max-w-md shrink-0 items-center justify-between px-5">
        <button
          type="button"
          aria-label="Reproducir"
          onClick={() => toast.info('Reproducción en vivo', 'Se conecta en Fase 5')}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
        >
          <Play className="size-4.5 fill-current" />
        </button>

        <div className="flex items-center gap-4 text-xs tabular-nums">
          <div className="flex flex-col items-center leading-tight">
            <span className="font-semibold text-white">00:00</span>
            <span className="text-[10px] text-muted-foreground">00:30</span>
          </div>
          <span className="h-4 w-px bg-white/12" />
          <span className="text-muted-foreground">1s</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Deshacer"
            onClick={() => toast.info('Deshacer')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Undo2 className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Rehacer"
            onClick={() => toast.info('Rehacer')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Redo2 className="size-4" />
          </button>
        </div>
      </div>

      {/* Multi-Track Color-Coded Timeline with Centered Playhead (Pages 4 & 11) */}
      <section className="relative mx-auto w-full max-w-md shrink-0 border-y border-white/[0.06] bg-[#101014] py-2">
        {/* White Center Playhead Line */}
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-0 left-1/2 top-0 z-20 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_8px_rgba(255,255,255,0.45)]"
        />

        <div className="flex flex-col gap-1.5">
          {/* Track 1: Hook (Orange) */}
          <div className="flex h-8 items-center">
            <div className="flex w-14 shrink-0 items-center justify-center text-muted-foreground">
              <Eye className="size-3.5" />
            </div>
            <div className="relative flex flex-1 items-center overflow-hidden pl-[calc(50%-3.5rem)]">
              <button
                type="button"
                onClick={() => setSheet('hook')}
                className="flex h-7 items-center rounded-lg bg-[var(--track-hook)] px-3 text-[11px] font-bold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer"
              >
                Hook · Pregunta
              </button>
            </div>
          </div>

          {/* Track 2: Subtitles (Violet) */}
          <div className="flex h-8 items-center">
            <div className="flex w-14 shrink-0 items-center justify-center text-muted-foreground">
              <Eye className="size-3.5" />
            </div>
            <div className="flex flex-1 items-center gap-1 overflow-hidden pl-[calc(50%-3.5rem)]">
              <div className="flex h-7 items-center rounded-lg bg-[var(--track-caption)] px-2.5 text-[11px] font-semibold text-white whitespace-nowrap">
                ¿Mi piel cambió…
              </div>
              <div className="flex h-7 items-center rounded-lg bg-[var(--track-caption)] px-2.5 text-[11px] font-semibold text-white whitespace-nowrap">
                Te cuento
              </div>
            </div>
          </div>

          {/* Track 3: Audio (Magenta) */}
          <div className="flex h-8 items-center">
            <div className="flex w-14 shrink-0 items-center justify-center text-muted-foreground">
              <Volume2 className="size-3.5" />
            </div>
            <div className="flex flex-1 items-center overflow-hidden pl-[calc(50%-3.5rem)]">
              <div className="flex h-7 w-full items-center rounded-l-lg bg-[var(--track-audio)] px-2.5 text-[11px] font-semibold text-white whitespace-nowrap">
                Lo-fi glow · Audio sugerido
              </div>
            </div>
          </div>

          {/* Track 4: Video Clips + Add Button */}
          <div className="flex h-11 items-center">
            <div className="flex w-14 shrink-0 items-center justify-center gap-2 text-muted-foreground">
              <Volume2 className="size-3.5" />
              <Mic className="size-3.5" />
            </div>
            <div className="flex flex-1 items-center gap-1 overflow-hidden pl-[calc(50%-3.5rem)]">
              <div className="flex h-10 overflow-hidden rounded-lg border border-white/10">
                <div className="h-full w-10 bg-[#6b5344]" />
                <div className="h-full w-10 bg-[#5c4639]" />
                <div className="h-full w-10 bg-[#695142]" />
              </div>
              <button
                type="button"
                aria-label="Añadir clip"
                onClick={() => toast.info('Añadir clip', 'Timeline interactivo en Fase 6')}
                className="ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Bottom Scrollable Tool Rail (Pages 4 & 11) */}
      <footer className="mx-auto w-full max-w-md shrink-0 bg-background pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pt-2">
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto px-3">
          {[
            { id: 'copilot', label: 'Copiloto', icon: Sparkles, badge: '2', accent: true },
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
                  } else {
                    toast.info(tool.label, 'Control de edición se conecta en Fase 6');
                  }
                }}
                className="relative flex min-w-[60px] shrink-0 flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium text-foreground/85 transition-[transform,color] duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
              >
                <span className="relative flex h-7 w-7 items-center justify-center">
                  <Icon className={cn('size-5', tool.accent && 'text-ai')} />
                  {tool.badge ? (
                    <span className="absolute -right-1.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-ai px-1 text-[9px] font-bold text-[#0b0b0e]">
                      {tool.badge}
                    </span>
                  ) : null}
                </span>
                <span className={cn(tool.accent && 'text-ai')}>{tool.label}</span>
              </button>
            );
          })}
        </div>
      </footer>

      {/* Bottom Sheet: Copiloto (Page 5) */}
      <Sheet open={sheet === 'copilot'} onOpenChange={(o) => !o && setSheet(null)}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setSheet(null)}
              className="px-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              ✕
            </button>
            <SheetTitle className="flex items-center gap-1.5">
              <Sparkles className="size-4 text-ai" />
              Copiloto
            </SheetTitle>
            <button
              type="button"
              onClick={() => setSheet(null)}
              className="px-1 text-white font-semibold cursor-pointer"
            >
              ✓
            </button>
          </div>

          {/* User bubble */}
          <div className="ml-auto max-w-[85%] rounded-2xl bg-secondary px-3.5 py-2.5 text-[13px] font-medium">
            Hook más rápido y LUME15 más grande
          </div>

          {/* Change Cards */}
          <div className="flex flex-col divide-y divide-white/[0.06] rounded-2xl border border-white/[0.07] bg-background/60">
            {[
              { icon: Scissors, title: 'Hook más corto', detail: '3,0 s → 2,2 s', tone: 'bg-[#ff7833]/20 text-[#ff7833]' },
              { icon: Type, title: '“LUME15” más grande', detail: '32 → 48 pt · últimos 3 s', tone: 'bg-[#7b4bff]/20 text-ai' },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.title} className="flex items-center justify-between gap-3 px-3.5 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className={cn('flex h-8 w-8 items-center justify-center rounded-xl', card.tone)}>
                      <Icon className="size-4" />
                    </span>
                    <div>
                      <div className="text-[13px] font-semibold">{card.title}</div>
                      <div className="text-[11px] text-muted-foreground">{card.detail}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toast.info('Saltar al segundo exacto', 'Se conecta en Fase 7')}
                    className="text-xs font-semibold text-ai cursor-pointer"
                  >
                    Ver
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => toast.info('Deshacer turno atómico', 'Se conecta en Fase 7')}
            className="inline-flex w-fit items-center gap-1.5 rounded-full bg-secondary px-3.5 py-2 text-xs font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
          >
            <Undo2 className="size-3.5" />
            Deshacer cambios
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!copilotInput.trim()) return;
              toast.info('Mensaje enviado al Copiloto', 'Streaming real en Fase 7');
              setCopilotInput('');
            }}
            className="flex h-12 items-center gap-2 rounded-full border border-white/10 bg-background px-3"
          >
            <Plus className="size-4 text-muted-foreground" />
            <input
              value={copilotInput}
              onChange={(e) => setCopilotInput(e.target.value)}
              placeholder="Pide otro ajuste..."
              className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <button
              type="button"
              aria-label="Dictar por voz"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-[#0b0b0e] cursor-pointer"
            >
              <Mic className="size-4" />
            </button>
          </form>
        </SheetContent>
      </Sheet>

      {/* Bottom Sheet: Layout (Page 10) */}
      <Sheet open={sheet === 'layout'} onOpenChange={(o) => !o && setSheet(null)}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setSheet(null)}
              className="px-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              ✕
            </button>
            <SheetTitle>Layout</SheetTitle>
            <button
              type="button"
              onClick={() => {
                setSheet(null);
                toast.success('Layout aplicado');
              }}
              className="px-1 font-semibold text-white cursor-pointer"
            >
              ✓
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {LAYOUT_GRID.map((opt) => {
              const active = layout === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLayout(opt.id)}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-2xl border p-3 text-center transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer',
                    active
                      ? 'border-white bg-white/[0.06] text-white'
                      : 'border-white/[0.07] bg-secondary/60 text-foreground/85',
                  )}
                >
                  <div className="flex h-9 w-6 items-center justify-center rounded-md border border-white/15 bg-[#2a2235]">
                    <div className="h-3 w-3 rounded-full bg-[#d8a788]" />
                  </div>
                  <span className="text-xs font-medium">{opt.label}</span>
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

      {/* Bottom Sheet: Hook (Page 12) */}
      <Sheet open={sheet === 'hook'} onOpenChange={(o) => !o && setSheet(null)}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setSheet(null)}
              className="px-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              ✕
            </button>
            <SheetTitle>Hook</SheetTitle>
            <button
              type="button"
              onClick={() => {
                setSheet(null);
                toast.success('Hook actualizado');
              }}
              className="px-1 font-semibold text-white cursor-pointer"
            >
              ✓
            </button>
          </div>

          <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-background px-3.5 py-2">
            <input
              value={hookText}
              onChange={(e) => setHookText(e.target.value)}
              placeholder="Texto del hook..."
              className="min-w-0 flex-1 bg-transparent font-semibold text-foreground focus:outline-none"
            />
            <button
              type="button"
              onClick={() => toast.info('Generar variantes con IA', 'Se conecta en Fase 4')}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-ai-surface px-3 text-xs font-semibold text-ai border border-[var(--ai-border)] active:scale-[0.96] cursor-pointer"
            >
              <Sparkles className="size-3.5" />
              Variantes
            </button>
          </div>

          {/* UI SDK SegmentedControl: Delante de ti / Detrás de ti */}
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
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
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
