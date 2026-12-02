import {
  SCENE_LAYOUT_SPECS,
  countReadyScenes,
  getSceneReadiness,
  type SceneLayoutId,
} from '@kora/shared';
import { Check, Plus, Sparkles, UserRound } from 'lucide-react';
import { useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

const LAYOUT_IDS: SceneLayoutId[] = [
  'fullscreen',
  'presenter_cutout',
  'split_screen',
  'pip_bubble',
  'text_behind',
  'reaction_top',
];

export interface ScenesStepProps {
  onBack: () => void;
  onBuildDraft: () => void;
}

export function ScenesStep({ onBack, onBuildDraft }: ScenesStepProps) {
  const { state } = useStudio();
  const [layoutSheetOpen, setLayoutSheetOpen] = useState(false);
  const [selectedLayout, setSelectedLayout] = useState<SceneLayoutId>('presenter_cutout');
  const [autoCutout, setAutoCutout] = useState(true);

  const readiness = countReadyScenes(state.scenes);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title="Escenas"
        subtitle={`${readiness.ready} de ${readiness.total} listas`}
        step={3}
        leftAction="back"
        onLeftAction={onBack}
      />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3 px-4 pb-32 pt-2">
        {state.scenes.length === 0 ? (
          <section className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-base font-semibold">No hay escenas todavía</p>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Vuelve al paso anterior para generar o añadir escenas.
            </p>
          </section>
        ) : (
          state.scenes.map((scene, idx) => {
            const isReady = getSceneReadiness(scene) === 'ready';
            const spec = SCENE_LAYOUT_SPECS[scene.layout];
            return (
              <div key={scene.id} className="relative flex gap-3">
                <div className="flex flex-col items-center pt-4">
                  {isReady ? (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--status-ready)] text-[#0b0b0e]">
                      <Check className="size-3.5" strokeWidth={3} />
                    </span>
                  ) : (
                    <span className="h-5 w-5 shrink-0 rounded-full border-2 border-[var(--status-missing)] bg-background" />
                  )}
                  {idx < state.scenes.length - 1 ? (
                    <span className="mt-1 w-px flex-1 bg-white/12" />
                  ) : null}
                </div>

                <article className="flex flex-1 flex-col gap-3 rounded-[20px] border border-white/[0.06] bg-card p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[14px] font-semibold">
                      {idx + 1} · {scene.title}
                    </h3>
                    <span
                      className={cn(
                        'text-xs font-medium',
                        isReady ? 'text-muted-foreground' : 'text-[var(--status-missing)]',
                      )}
                    >
                      {isReady ? `${Math.round(scene.targetDurationSec)} s` : 'Falta tu toma'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {!isReady ? (
                        <>
                          <button
                            type="button"
                            aria-label="Subir clip"
                            className="flex h-14 w-11 items-center justify-center rounded-xl border border-white/10 bg-secondary text-foreground active:scale-[0.96] cursor-pointer"
                          >
                            <Plus className="size-4" />
                          </button>
                          <button
                            type="button"
                            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                          >
                            <span className="h-2.5 w-2.5 rounded-full bg-[var(--status-record)]" />
                            Grabar ahora
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {scene.takes.length > 0 ? `${scene.takes.length} tomas` : 'Clip listo'}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLayout(scene.layout);
                        setAutoCutout(scene.cutoutEnabled);
                        setLayoutSheetOpen(true);
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-secondary px-3 text-xs font-medium text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                    >
                      <UserRound className="size-3.5 text-ai" />
                      {spec.label}
                    </button>
                  </div>
                </article>
              </div>
            );
          })
        )}
      </main>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.06] bg-background/94 backdrop-blur-lg pb-[max(0.85rem,env(safe-area-inset-bottom,0px))] pt-2.5">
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

      {/* Layout Bottom Sheet (Page 9) */}
      <Sheet open={layoutSheetOpen} onOpenChange={setLayoutSheetOpen}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setLayoutSheetOpen(false)}
              className="px-1 text-sm text-muted-foreground cursor-pointer"
            >
              ✕
            </button>
            <SheetTitle>Layout</SheetTitle>
            <button
              type="button"
              onClick={() => setLayoutSheetOpen(false)}
              className="px-1 text-sm font-semibold text-white cursor-pointer"
            >
              ✓
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {LAYOUT_IDS.map((id) => {
              const active = selectedLayout === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedLayout(id)}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-2xl border p-3 text-center transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer',
                    active
                      ? 'border-white bg-white/[0.06] text-white'
                      : 'border-white/[0.07] bg-secondary/60 text-foreground/85',
                  )}
                >
                  <div className="flex h-10 w-7 items-center justify-center rounded-md border border-white/15 bg-[#262030]">
                    <div className="h-3.5 w-3.5 rounded-full bg-[#d8a788]" />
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
    </div>
  );
}
