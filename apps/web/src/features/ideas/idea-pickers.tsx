import type { BrandSummary, Idea } from '@kora/shared';
import {
  CaretLeft,
  CaretRight,
  Check,
  FileText,
  LinkSimple,
  ListBullets,
  Plus,
  Sparkle as Sparkles,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { formatRelativeDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const SCRIPT_ICON_COLORS = ['#D9D2FF', '#F8C6D4', '#FCE588', '#B8EED0'] as const;

function resolveBrandName(brands: BrandSummary[], brandId?: string): string {
  return brandId ? brands.find((b) => b.id === brandId)?.name ?? 'Sin marca' : 'Sin marca';
}

/* -------------------------------------------------------------------------- */
/* Shared Radio Lists (eliminates duplication across NewProject/Script/Brief) */
/* -------------------------------------------------------------------------- */

function BriefRadioList({
  briefs,
  brands,
  referenceIdeas = [],
  selectedId,
  onSelect,
}: {
  briefs: Idea[];
  brands: BrandSummary[];
  referenceIdeas?: Idea[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex max-h-[46dvh] flex-col gap-2 overflow-y-auto">
      {briefs.map((brief) => {
        const active = selectedId === brief.id;
        const refNames = brief.referenceIds
          .map((id) => referenceIdeas.find((r) => r.id === id)?.title)
          .filter(Boolean)
          .join(', ');
        return (
          <button
            key={brief.id}
            type="button"
            onClick={() => onSelect(brief.id)}
            className="flex items-center justify-between gap-3 rounded-2xl p-2 text-left transition-colors hover:bg-secondary/50 cursor-pointer"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-foreground">
                <FileText className="size-5" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold">
                  {brief.text || brief.title}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {resolveBrandName(brands, brief.brandId)}
                  {refNames ? ` · ${refNames}` : ''} · {formatRelativeDate(brief.updatedAt)}
                </div>
              </div>
            </div>
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors',
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-transparent',
              )}
            >
              {active ? <Check className="size-3.5" weight="bold" /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ScriptRadioList({
  scripts,
  brands,
  selectedId,
  onSelect,
}: {
  scripts: Idea[];
  brands: BrandSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex max-h-[46dvh] flex-col gap-2 overflow-y-auto">
      {scripts.map((script, idx) => {
        const active = selectedId === script.id;
        const dur = Math.round(script.scenes.reduce((acc, s) => acc + s.targetDurationSec, 0));
        const iconBg = script.noteColor ?? SCRIPT_ICON_COLORS[idx % SCRIPT_ICON_COLORS.length];
        return (
          <button
            key={script.id}
            type="button"
            onClick={() => onSelect(script.id)}
            className="flex items-center justify-between gap-3 rounded-2xl p-2 text-left transition-colors hover:bg-secondary/50 cursor-pointer"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-[#151214]"
                style={{ backgroundColor: iconBg }}
              >
                <ListBullets className="size-5" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold">{script.title}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {script.scenes.length} {script.scenes.length === 1 ? 'escena' : 'escenas'} ·{' '}
                  {dur} s · {resolveBrandName(brands, script.brandId)}
                </div>
              </div>
            </div>
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors',
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-transparent',
              )}
            >
              {active ? <Check className="size-3.5" weight="bold" /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 1. NewProjectSheet (Pages 49, 50, 52)                                      */
/* -------------------------------------------------------------------------- */

export interface NewProjectSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ideas: Idea[];
  brands: BrandSummary[];
  onStartFromScratch: () => void;
  onUseBriefIdea: (idea: Idea) => Promise<void>;
  onUseScriptIdea: (idea: Idea) => Promise<void>;
}

export function NewProjectSheet({
  open,
  onOpenChange,
  ideas,
  brands,
  onStartFromScratch,
  onUseBriefIdea,
  onUseScriptIdea,
}: NewProjectSheetProps) {
  const [view, setView] = useState<'root' | 'brief' | 'script'>('root');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const briefIdeas = ideas.filter((i) => i.kind === 'brief');
  const scriptIdeas = ideas.filter((i) => i.kind === 'script');
  const referenceIdeas = ideas.filter((i) => i.kind === 'reference');

  useEffect(() => {
    if (!open) {
      setView('root');
      setSelectedId(null);
      setBusy(false);
    }
  }, [open]);

  const handleConfirmBrief = async () => {
    const picked = briefIdeas.find((b) => b.id === selectedId);
    if (!picked || busy) return;
    setBusy(true);
    try {
      await onUseBriefIdea(picked);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmScript = async () => {
    const picked = scriptIdeas.find((s) => s.id === selectedId);
    if (!picked || busy) return;
    setBusy(true);
    try {
      await onUseScriptIdea(picked);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom">
        {view === 'root' ? (
          <div className="flex flex-col gap-3">
            <SheetTitle className="text-[20px] font-bold tracking-tight">
              Nuevo proyecto
            </SheetTitle>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  onStartFromScratch();
                }}
                className="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-card p-3.5 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-foreground">
                    <Plus className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold">Desde cero</div>
                    <div className="text-xs text-muted-foreground">
                      Escribe el brief y genera el guión
                    </div>
                  </div>
                </div>
                <CaretRight className="size-4 shrink-0 text-muted-foreground" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setView('brief');
                  setSelectedId(briefIdeas[0]?.id ?? null);
                }}
                className="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-card p-3.5 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-foreground">
                    <FileText className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold">Usando un brief</div>
                    <div className="text-xs text-muted-foreground">
                      Trae uno de tus Ideas ya lleno
                    </div>
                  </div>
                </div>
                <CaretRight className="size-4 shrink-0 text-muted-foreground" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setView('script');
                  setSelectedId(scriptIdeas[0]?.id ?? null);
                }}
                className="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-card p-3.5 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-foreground">
                    <ListBullets className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold">Usando un guión</div>
                    <div className="text-xs text-muted-foreground">
                      Empieza revisando el guión
                    </div>
                  </div>
                </div>
                <CaretRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </div>
          </div>
        ) : view === 'brief' ? (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Volver"
                onClick={() => setView('root')}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground active:scale-[0.92] cursor-pointer"
              >
                <CaretLeft className="size-5" />
              </button>
              <SheetTitle className="text-[19px] font-bold tracking-tight">Elegir brief</SheetTitle>
            </div>

            {briefIdeas.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Aún no tienes briefs guardados en Ideas.
              </p>
            ) : (
              <>
                <BriefRadioList
                  briefs={briefIdeas}
                  brands={brands}
                  referenceIdeas={referenceIdeas}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
                <button
                  type="button"
                  disabled={!selectedId || busy}
                  onClick={() => void handleConfirmBrief()}
                  className="inline-flex h-[52px] w-full items-center justify-center rounded-2xl bg-primary text-[15px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
                >
                  {busy ? 'Creando proyecto…' : 'Usar este brief'}
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Volver"
                onClick={() => setView('root')}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground active:scale-[0.92] cursor-pointer"
              >
                <CaretLeft className="size-5" />
              </button>
              <SheetTitle className="text-[19px] font-bold tracking-tight">Elegir guión</SheetTitle>
            </div>

            {scriptIdeas.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Aún no tienes guiones guardados en Ideas.
              </p>
            ) : (
              <>
                <ScriptRadioList
                  scripts={scriptIdeas}
                  brands={brands}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
                <button
                  type="button"
                  disabled={!selectedId || busy}
                  onClick={() => void handleConfirmScript()}
                  className="inline-flex h-[52px] w-full items-center justify-center rounded-2xl bg-primary text-[15px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
                >
                  {busy ? 'Creando proyecto…' : 'Usar este guión'}
                </button>
              </>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. PickScriptDrawer (reused in BriefStep)                                  */
/* -------------------------------------------------------------------------- */

export interface PickScriptDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scripts: Idea[];
  brands: BrandSummary[];
  onPickScript: (script: Idea) => Promise<void>;
}

export function PickScriptDrawer({
  open,
  onOpenChange,
  scripts,
  brands,
  onPickScript,
}: PickScriptDrawerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(scripts[0]?.id ?? null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setSelectedId(scripts[0]?.id ?? null);
  }, [open, scripts]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom">
        <div className="flex flex-col gap-3.5">
          <SheetTitle className="text-[19px] font-bold tracking-tight">Elegir guión</SheetTitle>

          {scripts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aún no tienes guiones guardados en Ideas.
            </p>
          ) : (
            <>
              <ScriptRadioList
                scripts={scripts}
                brands={brands}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
              <button
                type="button"
                disabled={!selectedId || busy}
                onClick={async () => {
                  const picked = scripts.find((s) => s.id === selectedId);
                  if (!picked) return;
                  setBusy(true);
                  try {
                    await onPickScript(picked);
                    onOpenChange(false);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex h-[52px] w-full items-center justify-center rounded-2xl bg-primary text-[15px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
              >
                {busy ? 'Cargando guión…' : 'Usar este guión'}
              </button>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. PickReferenceSetDrawer                                                  */
/* -------------------------------------------------------------------------- */

export interface PickReferenceSetDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  referenceSets: Idea[];
  onPickReferenceSet: (refSet: Idea) => void;
}

export function PickReferenceSetDrawer({
  open,
  onOpenChange,
  referenceSets,
  onPickReferenceSet,
}: PickReferenceSetDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom">
        <div className="flex flex-col gap-3">
          <SheetTitle className="text-[18px] font-bold tracking-tight">
            Conjuntos de referencias
          </SheetTitle>

          {referenceSets.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Crea conjuntos en Ideas (Referencias) para reutilizarlos en tus briefs.
            </p>
          ) : (
            <div className="flex max-h-[46dvh] flex-col gap-2 overflow-y-auto">
              {referenceSets.map((set) => (
                <button
                  key={set.id}
                  type="button"
                  onClick={() => {
                    onPickReferenceSet(set);
                    onOpenChange(false);
                  }}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3.5 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-foreground">
                      <LinkSimple className="size-4.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-[14.5px] font-semibold">{set.title}</div>
                      <div className="text-xs text-muted-foreground">
                        {set.items.length} {set.items.length === 1 ? 'referencia' : 'referencias'}
                      </div>
                    </div>
                  </div>
                  <CaretRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. NewScriptIdeaSheet (Pages 44 & 45)                                      */
/* -------------------------------------------------------------------------- */

export interface NewScriptIdeaSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  briefIdeas: Idea[];
  brands: BrandSummary[];
  onFromScratch: () => void;
  onFromBrief: (brief: Idea) => void;
}

export function NewScriptIdeaSheet({
  open,
  onOpenChange,
  briefIdeas,
  brands,
  onFromScratch,
  onFromBrief,
}: NewScriptIdeaSheetProps) {
  const [view, setView] = useState<'root' | 'brief'>('root');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setView('root');
      setSelectedId(null);
    }
  }, [open]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom">
        {view === 'root' ? (
          <div className="flex flex-col gap-3">
            <SheetTitle className="text-[20px] font-bold tracking-tight">Nuevo guión</SheetTitle>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setView('brief');
                  setSelectedId(briefIdeas[0]?.id ?? null);
                }}
                className="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-card p-3.5 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-ai-surface text-ai">
                    <Sparkles className="size-5" weight="fill" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold">Desde un brief de Ideas</div>
                    <div className="text-xs text-muted-foreground">
                      La IA lo genera y queda ligado al brief
                    </div>
                  </div>
                </div>
                <CaretRight className="size-4 shrink-0 text-muted-foreground" />
              </button>

              <button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  onFromScratch();
                }}
                className="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-card p-3.5 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-foreground">
                    <FileText className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold">Desde cero</div>
                    <div className="text-xs text-muted-foreground">Escribes las escenas tú</div>
                  </div>
                </div>
                <CaretRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Volver"
                onClick={() => setView('root')}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-foreground active:scale-[0.92] cursor-pointer"
              >
                <CaretLeft className="size-5" />
              </button>
              <SheetTitle className="text-[19px] font-bold tracking-tight">Elegir brief</SheetTitle>
            </div>

            {briefIdeas.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Primero guarda un brief en la pestaña Briefs.
              </p>
            ) : (
              <>
                <BriefRadioList
                  briefs={briefIdeas}
                  brands={brands}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
                <button
                  type="button"
                  disabled={!selectedId}
                  onClick={() => {
                    const picked = briefIdeas.find((b) => b.id === selectedId);
                    if (!picked) return;
                    onOpenChange(false);
                    onFromBrief(picked);
                  }}
                  className="inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface text-[15px] font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
                >
                  <Sparkles className="size-4 text-ai" weight="fill" />
                  <span>Generar guión</span>
                </button>
              </>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
