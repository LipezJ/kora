import { ArrowRight, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

export interface ScriptStepProps {
  projectTitle: string;
  onBack: () => void;
  onNextScenes: () => void;
}

export function ScriptStep({ projectTitle, onBack, onNextScenes }: ScriptStepProps) {
  const { state } = useStudio();
  const [adjustPrompt, setAdjustPrompt] = useState('');

  const totalSec = state.scenes.reduce((acc, s) => acc + s.targetDurationSec, 0);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title={state.summary?.title ?? projectTitle}
        subtitle={
          state.scenes.length > 0
            ? `${state.scenes.length} escenas · ${Math.round(totalSec)} s`
            : 'Guión'
        }
        step={2}
        leftAction="back"
        onLeftAction={onBack}
        showRefresh
      />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pb-28 pt-1">
        {state.canUndoScript ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-[#d8d0ff]">
              <Sparkles className="size-3.5 shrink-0 text-ai" />
              <span>Generado desde tu brief</span>
            </div>
            <button
              type="button"
              className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
            >
              Deshacer
            </button>
          </div>
        ) : null}

        {state.scenes.length === 0 ? (
          <section className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-base font-semibold">Aún no hay escenas en este guión</p>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Escribe un ajuste abajo o vuelve al brief para generar las escenas.
            </p>
          </section>
        ) : (
          state.scenes.map((scene, idx) => {
            const noteTone = !scene.requiresRecording
              ? 'mint'
              : idx % 2 === 0
                ? 'yellow'
                : 'pink';

            return (
              <article
                key={scene.id}
                className="flex flex-col gap-3 rounded-[22px] border border-white/[0.06] bg-card p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-xs font-bold text-[#0b0b0e]">
                      {idx + 1}
                    </span>
                    <span className="truncate text-[15px] font-semibold">{scene.title}</span>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {Math.round(scene.targetDurationSec)} s
                  </span>
                </div>

                {scene.spokenText ? (
                  <p className="text-[16px] font-semibold leading-snug tracking-tight text-foreground">
                    “{scene.spokenText}”
                  </p>
                ) : null}

                {scene.recordingHint ? (
                  <div
                    className={cn(
                      'rounded-2xl px-3.5 py-3',
                      noteTone === 'yellow' &&
                        'bg-[var(--note-yellow)] text-[var(--note-yellow-ink)]',
                      noteTone === 'pink' && 'bg-[var(--note-pink)] text-[var(--note-pink-ink)]',
                      noteTone === 'mint' && 'bg-[var(--note-mint)] text-[var(--note-mint-ink)]',
                    )}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                      {scene.requiresRecording ? 'CÓMO GRABARLO' : 'NO NECESITAS GRABAR'}
                    </div>
                    <p className="mt-1 text-[13.5px] font-medium leading-snug">
                      {scene.recordingHint}
                    </p>
                  </div>
                ) : null}
              </article>
            );
          })
        )}
      </main>

      {/* Bottom Bar (Pages 2 & 7) */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.06] bg-background/94 backdrop-blur-lg pb-[max(0.85rem,env(safe-area-inset-bottom,0px))] pt-2.5">
        <div className="mx-auto flex w-full max-w-md items-center gap-2.5 px-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!adjustPrompt.trim()) return;
              setAdjustPrompt('');
            }}
            className="flex h-12 flex-1 items-center gap-2 rounded-2xl border border-white/[0.08] bg-card px-3.5"
          >
            <Sparkles className="size-4 shrink-0 text-ai" />
            <input
              value={adjustPrompt}
              onChange={(e) => setAdjustPrompt(e.target.value)}
              placeholder="Pide un ajuste..."
              className="w-full bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </form>

          <Button className="h-12 rounded-2xl px-5 text-[14px]" onClick={onNextScenes}>
            Escenas
            <ArrowRight className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
