import type { ProjectKind } from '@kora/shared';
import { Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

const FORMAT_CHIPS_BY_KIND: Record<ProjectKind, string[]> = {
  product: ['30 s', '60 s', 'Review', 'Demo', 'Talking head', 'Hook pop'],
  app: ['30 s', '45 s', '60 s', 'Showcase', 'Review', 'Tutorial'],
  other: ['30 s', '45 s', '60 s', 'Talking head', 'Storytime', 'Hook pop'],
};

export interface BriefStepProps {
  onClose: () => void;
  onGenerateScript: (draft: {
    kind: ProjectKind;
    text: string;
    selectedFormats: string[];
  }) => void;
}

export function BriefStep({ onClose, onGenerateScript }: BriefStepProps) {
  const [kind, setKind] = useState<ProjectKind>('product');
  const [text, setText] = useState('');
  const [selectedFormats, setSelectedFormats] = useState<string[]>(['30 s']);

  const chips = FORMAT_CHIPS_BY_KIND[kind];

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
      toast.info('Toca el campo de texto para pegar');
    }
  };

  const canContinue = text.trim().length > 0;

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

        {/* Producto / App / Otro (Page 6) */}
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

        {/* Brief Card (Pages 1 & 6) */}
        <section className="flex flex-col gap-2 rounded-[20px] border border-white/[0.06] bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Brief</span>
            <button
              type="button"
              onClick={handlePaste}
              className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
            >
              Pegar
            </button>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 4000))}
            rows={5}
            placeholder="Describe el producto o app, tono, puntos clave y CTA..."
            className="w-full resize-none bg-transparent leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
          />
          <div className="text-right text-[11px] tabular-nums text-muted-foreground">
            {text.length} / 4000
          </div>
        </section>

        {/* Clips / Referencias (Empty ready-to-add state) */}
        <section className="flex flex-col gap-2.5">
          <span className="text-xs font-medium text-muted-foreground">
            {kind === 'app' ? 'Clips entregados' : 'Referencias y clips'}
          </span>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              className="flex h-[88px] w-[88px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-white/[0.08] bg-card text-muted-foreground transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
            >
              <Plus className="size-5 text-foreground" />
              <span className="text-[11px] font-medium">Añadir</span>
            </button>
          </div>
        </section>

        {/* Format Chips */}
        <section className="flex flex-col gap-2.5">
          <span className="text-xs font-medium text-muted-foreground">Formato</span>
          <div className="flex flex-wrap gap-2">
            {chips.map((chip) => {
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
                      : 'border border-white/[0.07] bg-card text-foreground/85',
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
            disabled={!canContinue}
            onClick={() => onGenerateScript({ kind, text: text.trim(), selectedFormats })}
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
