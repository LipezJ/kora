import { ArrowRight, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

interface DemoScriptCard {
  order: number;
  title: string;
  tag: string;
  timeRange: string;
  spoken: string;
  hintLabel: 'CÓMO GRABARLO' | 'NO NECESITAS GRABAR';
  hintText: string;
  noteTone: 'yellow' | 'mint' | 'pink';
}

const DEMO_SCENES: DemoScriptCard[] = [
  {
    order: 1,
    title: 'Hook',
    tag: 'Talking head · texto detrás',
    timeRange: '0:03',
    spoken: '“Hice esto en 10 minutos. Sin cámara.”',
    hintLabel: 'CÓMO GRABARLO',
    hintText:
      'Plano medio con aire arriba de tu cabeza: ahí va el texto grande detrás de ti. Fondo liso.',
    noteTone: 'yellow',
  },
  {
    order: 2,
    title: 'Showcase',
    tag: 'Clips entregados',
    timeRange: '0:09',
    spoken: 'Historia → Showcase, cortados al beat.',
    hintLabel: 'NO NECESITAS GRABAR',
    hintText: 'Usamos tus clips tal cual. Solo elige el mejor momento de cada uno.',
    noteTone: 'mint',
  },
  {
    order: 3,
    title: 'Review',
    tag: 'Talking head sobre clip',
    timeRange: '0:10',
    spoken: '“Lo que más me sorprendió fue el movimiento de cámara.”',
    hintLabel: 'CÓMO GRABARLO',
    hintText: 'Plano medio, natural. Graba 2 tomas: una más directa y otra reaccionando.',
    noteTone: 'pink',
  },
];

export interface ScriptStepProps {
  projectTitle: string;
  onBack: () => void;
  onNextScenes: () => void;
}

export function ScriptStep({ projectTitle, onBack, onNextScenes }: ScriptStepProps) {
  const [adjustPrompt, setAdjustPrompt] = useState('');

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title={projectTitle}
        subtitle={`${DEMO_SCENES.length} escenas · 45 s`}
        step={2}
        leftAction="back"
        onLeftAction={onBack}
        showRefresh
        onRefresh={() => toast.info('Regenerar guión', 'Conectaremos el agente real en Fase 3')}
      />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pb-28 pt-1">
        {/* AI Banner */}
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-[#d8d0ff]">
            <Sparkles className="size-3.5 shrink-0 text-ai" />
            <span>Usa tus clips entregados</span>
          </div>
          <button
            type="button"
            onClick={() => toast.info('Deshacer cambio de guión')}
            className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white/15 active:scale-[0.96] cursor-pointer"
          >
            Deshacer
          </button>
        </div>

        {/* Script Cards with Pastel Sticky Notes */}
        {DEMO_SCENES.map((scene) => (
          <article
            key={scene.order}
            className="flex flex-col gap-3 rounded-[22px] border border-white/[0.06] bg-card p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-xs font-bold text-[#0b0b0e]">
                  {scene.order}
                </span>
                <span className="text-[15px] font-semibold">{scene.title}</span>
                <span className="truncate rounded-full bg-secondary px-2.5 py-0.5 text-[11px] text-muted-foreground">
                  {scene.tag}
                </span>
              </div>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {scene.timeRange}
              </span>
            </div>

            <p className="text-[16px] font-semibold leading-snug tracking-tight text-foreground">
              {scene.spoken}
            </p>

            {/* Sticky Note Hint */}
            <div
              className={cn(
                'relative overflow-hidden rounded-2xl px-3.5 py-3',
                scene.noteTone === 'yellow' &&
                  'bg-[var(--note-yellow)] text-[var(--note-yellow-ink)]',
                scene.noteTone === 'pink' && 'bg-[var(--note-pink)] text-[var(--note-pink-ink)]',
                scene.noteTone === 'mint' && 'bg-[var(--note-mint)] text-[var(--note-mint-ink)]',
              )}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                {scene.hintLabel}
              </div>
              <p className="mt-1 text-[13.5px] leading-snug font-medium">{scene.hintText}</p>
            </div>
          </article>
        ))}
      </main>

      {/* Sticky Bottom Bar: Pide un ajuste... + Escenas -> */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.06] bg-background/92 backdrop-blur-lg pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-2.5">
        <div className="mx-auto flex w-full max-w-md items-center gap-2.5 px-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!adjustPrompt.trim()) return;
              toast.info('Ajuste pedido', `"${adjustPrompt.trim()}" (se conecta en Fase 3)`);
              setAdjustPrompt('');
            }}
            className="flex h-12 flex-1 items-center gap-2 rounded-2xl border border-white/[0.08] bg-card px-3.5"
          >
            <Sparkles className="size-4 shrink-0 text-ai" />
            <input
              value={adjustPrompt}
              onChange={(e) => setAdjustPrompt(e.target.value)}
              placeholder="Pide un ajuste..."
              className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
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
