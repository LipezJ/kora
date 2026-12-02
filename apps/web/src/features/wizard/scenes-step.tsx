import type { SceneLayoutId } from '@kora/shared';
import { Check, Sparkles, UserRound } from 'lucide-react';
import { useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

const LAYOUT_OPTIONS: Array<{ id: SceneLayoutId; label: string }> = [
  { id: 'fullscreen', label: 'Pantalla completa' },
  { id: 'presenter_cutout', label: 'Presenter · recorte' },
  { id: 'split_screen', label: 'Split-screen' },
  { id: 'pip_bubble', label: 'PiP · burbuja' },
  { id: 'text_behind', label: 'Texto detrás' },
  { id: 'reaction_top', label: 'Reacción arriba' },
];

export interface ScenesStepProps {
  onBack: () => void;
  onBuildDraft: () => void;
}

export function ScenesStep({ onBack, onBuildDraft }: ScenesStepProps) {
  const [layoutSheetOpen, setLayoutSheetOpen] = useState(false);
  const [selectedLayout, setSelectedLayout] = useState<SceneLayoutId>('presenter_cutout');
  const [autoCutout, setAutoCutout] = useState(true);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title="Escenas"
        subtitle="3 de 4 listas"
        step={3}
        leftAction="back"
        onLeftAction={onBack}
      />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3 px-4 pb-32 pt-2">
        {[
          {
            order: 1,
            title: 'Hook',
            ready: true,
            meta: '3 s',
            layoutLabel: 'Texto detrás',
            thumbs: ['Tú'],
          },
          {
            order: 2,
            title: 'Showcase',
            ready: true,
            meta: '9 s',
            layoutLabel: 'Pantalla completa',
            thumbs: ['Clip', 'Clip'],
          },
          {
            order: 3,
            title: 'Review',
            ready: true,
            meta: '10 s',
            layoutLabel: 'Presenter',
            thumbs: ['Clip', 'Tú'],
          },
          {
            order: 4,
            title: 'Tutorial',
            ready: false,
            meta: 'Falta tu toma',
            layoutLabel: 'PiP',
            thumbs: ['Pantalla'],
          },
        ].map((scene, idx, arr) => (
          <div key={scene.order} className="relative flex gap-3">
            {/* Vertical status rail */}
            <div className="flex flex-col items-center pt-4">
              {scene.ready ? (
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--status-ready)] text-[#0b0b0e]">
                  <Check className="size-3.5" strokeWidth={3} />
                </span>
              ) : (
                <span className="h-5 w-5 shrink-0 rounded-full border-2 border-[var(--status-missing)] bg-background" />
              )}
              {idx < arr.length - 1 ? (
                <span className="mt-1 w-px flex-1 bg-white/12" />
              ) : null}
            </div>

            {/* Scene Card */}
            <article className="flex flex-1 flex-col gap-3 rounded-[20px] border border-white/[0.06] bg-card p-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold">
                  {scene.order} · {scene.title}
                </h3>
                <span
                  className={cn(
                    'text-xs font-medium',
                    scene.ready ? 'text-muted-foreground' : 'text-[var(--status-missing)]',
                  )}
                >
                  {scene.meta}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {scene.thumbs.map((t, i) => (
                    <div
                      key={`${scene.order}-${i}`}
                      className="relative flex h-16 w-11 items-end justify-center overflow-hidden rounded-xl border border-white/10 bg-gradient-to-b from-[#5d4739] to-[#2c231e] pb-1"
                    >
                      <span className="rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                        {t}
                      </span>
                    </div>
                  ))}

                  {!scene.ready ? (
                    <button
                      type="button"
                      onClick={() =>
                        toast.info('Grabar toma desde cámara', 'Se conecta en Fase 4')
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                    >
                      <span className="h-2.5 w-2.5 rounded-full bg-[var(--status-record)]" />
                      Grabarme
                    </button>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={() => setLayoutSheetOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-secondary px-3 text-xs font-medium text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-accent active:scale-[0.96] cursor-pointer"
                >
                  <UserRound className="size-3.5 text-ai" />
                  {scene.layoutLabel}
                </button>
              </div>
            </article>
          </div>
        ))}
      </main>

      {/* Bottom Sticky CTA */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.06] bg-background/92 backdrop-blur-lg pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-2.5">
        <div className="mx-auto flex w-full max-w-md flex-col gap-1.5 px-4">
          <Button size="cta" onClick={onBuildDraft}>
            <Sparkles className="size-4" />
            Generar borrador
          </Button>
          <p className="text-center text-[11px] text-muted-foreground">
            Toca el layout de cada escena para cambiarlo.
          </p>
        </div>
      </div>

      {/* Layout Bottom Sheet (Page 10) */}
      <Sheet open={layoutSheetOpen} onOpenChange={setLayoutSheetOpen}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setLayoutSheetOpen(false)}
              className="text-sm text-muted-foreground hover:text-foreground cursor-pointer px-1"
            >
              ✕
            </button>
            <SheetTitle>Layout</SheetTitle>
            <button
              type="button"
              onClick={() => {
                setLayoutSheetOpen(false);
                toast.success('Layout actualizado');
              }}
              className="text-sm font-semibold text-white cursor-pointer px-1"
            >
              ✓
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {LAYOUT_OPTIONS.map((opt) => {
              const active = selectedLayout === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedLayout(opt.id)}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-2xl border p-3 text-center transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer',
                    active
                      ? 'border-white bg-white/[0.06] text-white'
                      : 'border-white/[0.07] bg-secondary/60 text-foreground/85 hover:bg-secondary',
                  )}
                >
                  <div className="flex h-10 w-7 items-center justify-center rounded-md border border-white/15 bg-[#2a2235]">
                    <div className="h-3.5 w-3.5 rounded-full bg-[#e3b599]" />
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
    </div>
  );
}
