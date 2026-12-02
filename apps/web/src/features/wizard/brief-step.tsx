import type { ProjectKind } from '@kora/shared';
import { FileText, Link2, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

const FORMAT_CHIPS = ['30 s', '45 s', '60 s', 'Showcase', 'Review', 'Tutorial', 'Talking head', 'Hook pop'];

export interface BriefStepProps {
  onClose: () => void;
  onGenerateScript: (draft: {
    kind: ProjectKind;
    text: string;
    selectedFormats: string[];
  }) => void;
}

export function BriefStep({ onClose, onGenerateScript }: BriefStepProps) {
  const [kind, setKind] = useState<ProjectKind>('app');
  const [text, setText] = useState(
    'Reel de 45 s para Higgsfield: mostrar 3 resultados que ya generé, mi reacción honesta y cómo los hice paso a paso. CTA: link en bio.',
  );
  const [selectedFormats, setSelectedFormats] = useState<string[]>(['45 s', 'Showcase', 'Review', 'Tutorial']);

  const toggleChip = (chip: string) => {
    setSelectedFormats((prev) =>
      prev.includes(chip) ? prev.filter((c) => c !== chip) : [...prev, chip],
    );
  };

  const handlePaste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setText(clip.slice(0, 4000));
        toast.info('Brief pegado');
      }
    } catch {
      toast.info('Toca el cuadro de texto para pegar tu brief');
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title="Nuevo proyecto"
        step={1}
        leftAction="close"
        onLeftAction={onClose}
      />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-4 pb-8 pt-2">
        <div>
          <h2 className="text-[26px] font-bold leading-tight tracking-tight">
            ¿Qué vamos a grabar?
          </h2>
          <p className="mt-1.5 text-[14px] leading-snug text-muted-foreground">
            {kind === 'app'
              ? 'Pega el brief y suma los clips que ya te entregaron.'
              : 'Pega el brief de la marca. Armamos el guión con indicaciones por escena.'}
          </p>
        </div>

        {/* UI SDK SegmentedControl: Producto / App / Otro */}
        <SegmentedControl
          value={kind}
          onValueChange={(next) => {
            if (next) setKind(next);
          }}
          className="w-full"
        >
          <SegmentedControlItem value="product">Producto</SegmentedControlItem>
          <SegmentedControlItem value="app">App</SegmentedControlItem>
          <SegmentedControlItem value="other">Otro</SegmentedControlItem>
        </SegmentedControl>

        {/* Brief Card */}
        <section className="flex flex-col gap-2 rounded-[20px] border border-white/[0.06] bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Brief</span>
            <button
              type="button"
              onClick={handlePaste}
              className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-accent active:scale-[0.96] cursor-pointer"
            >
              Pegar
            </button>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 4000))}
            rows={4}
            placeholder="Pega aquí las indicaciones de la marca o la idea del video..."
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
          />
          <div className="text-right text-[11px] tabular-nums text-muted-foreground">
            {text.length} / 4000
          </div>
        </section>

        {/* Delivered clips / References strip */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              {kind === 'app' ? 'Clips entregados' : 'Referencias y clips'}
            </span>
            {kind === 'app' ? (
              <span className="text-xs tabular-nums text-muted-foreground">3 · 0:38</span>
            ) : null}
          </div>

          {kind === 'app' ? (
            <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
              {[
                { label: 'Historia', dur: '0:08', bg: 'from-[#344966] to-[#1e2636]' },
                { label: 'Showcase', dur: '0:06', bg: 'from-[#6d3d64] to-[#2e1e30]' },
                { label: 'Pantalla', dur: '0:24', bg: 'from-[#22252d] to-[#13151a]' },
              ].map((clip) => (
                <div key={clip.label} className="flex w-[86px] shrink-0 flex-col gap-1.5">
                  <div
                    className={cn(
                      'relative flex h-[118px] w-full items-end rounded-2xl border border-white/10 bg-gradient-to-b p-2',
                      clip.bg,
                    )}
                  >
                    <span className="rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                      {clip.dur}
                    </span>
                  </div>
                  <span className="truncate text-center text-[11px] text-muted-foreground">
                    {clip.label}
                  </span>
                </div>
              ))}
              <button
                type="button"
                onClick={() => toast.info('Subida real de clips', 'Se conecta en Fase 3')}
                className="flex h-[118px] w-[86px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-white/15 bg-card text-muted-foreground transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-white/30 hover:text-foreground active:scale-[0.96] cursor-pointer"
              >
                <Plus className="size-5" />
                <span className="text-[11px] font-medium">Añadir</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => toast.info('Adjuntar archivo o link', 'Se conecta en Fase 3')}
                className="flex h-[68px] w-[68px] shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-card text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary active:scale-[0.95] cursor-pointer"
              >
                <Plus className="size-5" />
              </button>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-2xl border border-white/[0.06] bg-card px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2 text-foreground">
                  <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">Brand_guidelines.pdf</span>
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Link2 className="size-3.5 shrink-0" />
                  <span className="truncate">Reel de referencia</span>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Format chips */}
        <section className="flex flex-col gap-2.5">
          <span className="text-xs font-medium text-muted-foreground">Formato</span>
          <div className="flex flex-wrap gap-2">
            {FORMAT_CHIPS.map((chip) => {
              const active = selectedFormats.includes(chip);
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => toggleChip(chip)}
                  className={cn(
                    'h-9 rounded-full px-4 text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                    active
                      ? 'bg-white text-[#0b0b0e]'
                      : 'bg-card text-foreground/85 border border-white/[0.07] hover:bg-secondary',
                  )}
                >
                  {chip}
                </button>
              );
            })}
          </div>
        </section>

        {/* Primary White CTA */}
        <div className="mt-auto flex flex-col gap-2 pt-2">
          <Button
            size="cta"
            onClick={() => onGenerateScript({ kind, text, selectedFormats })}
          >
            <Sparkles className="size-4" />
            Generar guión
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Podrás editar cada escena antes de grabar.
          </p>
        </div>
      </main>
    </div>
  );
}
