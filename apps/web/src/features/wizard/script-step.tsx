import { SCENE_LAYOUT_SPECS, type Scene } from '@kora/shared';
import { ArrowRight, Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

function formatSecRange(start: number, end: number): string {
  const fmt = (v: number) => {
    const m = Math.floor(v / 60);
    const s = Math.round(v % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  };
  return `${fmt(start)}–${fmt(end)}`;
}

export interface ScriptStepProps {
  projectTitle: string;
  onBack: () => void;
  onNextScenes: () => void;
}

export function ScriptStep({ projectTitle, onBack, onNextScenes }: ScriptStepProps) {
  const { state, generateScript, adjustScript, undoScript, updateScene } = useStudio();
  const [adjustPrompt, setAdjustPrompt] = useState('');
  const [busy, setBusy] = useState(false);

  const [editingScene, setEditingScene] = useState<Scene | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSpoken, setEditSpoken] = useState('');
  const [editHint, setEditHint] = useState('');
  const [editDuration, setEditDuration] = useState('5');
  const [savingScene, setSavingScene] = useState(false);

  const totalSec = state.scenes.reduce((acc, s) => acc + s.targetDurationSec, 0);
  const deliveredCount =
    state.brief?.attachments.filter((a) => a.role === 'delivered_clip').length ?? 0;

  const openEditorForScene = (scene: Scene) => {
    setEditingScene(scene);
    setEditTitle(scene.title);
    setEditSpoken(scene.spokenText);
    setEditHint(scene.recordingHint);
    setEditDuration(String(Math.round(scene.targetDurationSec)));
  };

  const handleSaveScene = async () => {
    if (!editingScene) return;
    setSavingScene(true);
    try {
      const parsedDur = Math.max(1, Number(editDuration) || editingScene.targetDurationSec);
      await updateScene(editingScene.id, {
        title: editTitle.trim() || editingScene.title,
        spokenText: editSpoken.trim(),
        recordingHint: editHint.trim(),
        targetDurationSec: parsedDur,
      });
      setEditingScene(null);
    } catch (err) {
      toast.error('No se pudo guardar la escena', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingScene(false);
    }
  };

  const handleRegenerate = async () => {
    setBusy(true);
    try {
      await generateScript(true);
      toast.success('Guión regenerado');
    } catch (err) {
      toast.error('No se pudo regenerar', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async () => {
    setBusy(true);
    try {
      await undoScript();
      toast.info('Cambio deshecho');
    } catch (err) {
      toast.error('No se pudo deshacer', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const instruction = adjustPrompt.trim();
    if (!instruction || busy) return;
    setBusy(true);
    try {
      await adjustScript(instruction);
      setAdjustPrompt('');
      toast.success('Guión actualizado');
    } catch (err) {
      toast.error('No se pudo aplicar el ajuste', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  let cursorSec = 0;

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
        onRefresh={() => void handleRegenerate()}
      />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pb-28 pt-1">
        {state.scenes.length > 0 ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-[#d8d0ff]">
              <Sparkles className="size-3.5 shrink-0 text-ai" />
              <span>
                {deliveredCount > 0
                  ? `Usa tus ${deliveredCount} clips entregados`
                  : 'Generado desde tu brief'}
              </span>
            </div>
            {state.canUndoScript ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUndo()}
                className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
              >
                Deshacer
              </button>
            ) : null}
          </div>
        ) : null}

        {state.scenes.length === 0 ? (
          <section className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-base font-semibold">Aún no hay escenas en este guión</p>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Toca el botón de regenerar arriba o pide un ajuste abajo para crearlas.
            </p>
          </section>
        ) : (
          state.scenes.map((scene, idx) => {
            const start = cursorSec;
            const end = start + scene.targetDurationSec;
            cursorSec = end;

            const noteTone = !scene.requiresRecording
              ? 'mint'
              : idx % 2 === 0
                ? 'yellow'
                : 'pink';
            const tagLabel = !scene.requiresRecording
              ? 'Clips entregados'
              : SCENE_LAYOUT_SPECS[scene.layout]?.label;

            return (
              <article
                key={scene.id}
                onClick={() => openEditorForScene(scene)}
                className="flex flex-col gap-3 rounded-[22px] border border-white/[0.06] bg-card p-4 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.99] cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-xs font-bold text-[#0b0b0e]">
                      {idx + 1}
                    </span>
                    <span className="truncate text-[15px] font-semibold">{scene.title}</span>
                    {tagLabel ? (
                      <span className="truncate rounded-full bg-secondary px-2.5 py-0.5 text-[11px] text-muted-foreground">
                        {tagLabel}
                      </span>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {formatSecRange(start, end)}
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

      {/* Bottom Bar: Pide un ajuste... + Escenas -> */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.06] bg-background/94 backdrop-blur-lg pb-[max(0.85rem,env(safe-area-inset-bottom,0px))] pt-2.5">
        <div className="mx-auto flex w-full max-w-md items-center gap-2.5 px-4">
          <form
            onSubmit={(e) => void handleAdjustSubmit(e)}
            className="flex h-12 flex-1 items-center gap-2 rounded-2xl border border-white/[0.08] bg-card px-3.5"
          >
            {busy ? (
              <Loader2 className="size-4 shrink-0 animate-spin text-ai" />
            ) : (
              <Sparkles className="size-4 shrink-0 text-ai" />
            )}
            <input
              value={adjustPrompt}
              onChange={(e) => setAdjustPrompt(e.target.value)}
              disabled={busy}
              enterKeyHint="send"
              placeholder="Pide un ajuste..."
              className="w-full bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </form>

          <Button
            className="h-12 rounded-2xl px-5 text-[14px]"
            disabled={busy}
            onClick={onNextScenes}
          >
            Escenas
            <ArrowRight className="size-4" />
          </Button>
        </div>
      </div>

      {/* Inline Scene Edit Bottom Sheet */}
      <Sheet open={Boolean(editingScene)} onOpenChange={(o) => !o && setEditingScene(null)}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setEditingScene(null)}
              className="px-1 text-sm text-muted-foreground cursor-pointer"
            >
              ✕
            </button>
            <SheetTitle>Editar escena</SheetTitle>
            <button
              type="button"
              disabled={savingScene}
              onClick={() => void handleSaveScene()}
              className="px-1 text-sm font-semibold text-white cursor-pointer"
            >
              {savingScene ? '…' : '✓'}
            </button>
          </div>

          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-[1fr_84px] gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Escena</span>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="h-10 rounded-xl border border-white/10 bg-background px-3 text-foreground focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Segundos</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={120}
                  value={editDuration}
                  onChange={(e) => setEditDuration(e.target.value)}
                  className="h-10 rounded-xl border border-white/10 bg-background px-3 text-foreground focus:outline-none"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">Lo que dices</span>
              <textarea
                rows={3}
                value={editSpoken}
                onChange={(e) => setEditSpoken(e.target.value)}
                className="rounded-xl border border-white/10 bg-background p-3 text-foreground focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">Cómo grabarlo</span>
              <textarea
                rows={3}
                value={editHint}
                onChange={(e) => setEditHint(e.target.value)}
                className="rounded-xl border border-white/10 bg-background p-3 text-foreground focus:outline-none"
              />
            </label>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
