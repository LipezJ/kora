import type { Scene } from '@kora/shared';
import {
  ArrowClockwise,
  ArrowUp,
  ArrowUUpLeft,
  CaretRight,
  CircleNotch as Loader2,
  PencilSimple,
  Plus,
  Sparkle as Sparkles,
  VideoCamera,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { WizardHeader, type WizardStage } from '@/components/layout/wizard-header';
import { DrawerActionHeader } from '@/components/ui/drawer';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

export const SCENE_NOTE_STYLES = [
  { bg: '#FCE588', ink: '#2A2208' }, // yellow
  { bg: '#F8C6D4', ink: '#2E1019' }, // pink
  { bg: '#D9D2FF', ink: '#1D1536' }, // lavender
  { bg: '#B8EED0', ink: '#0E291C' }, // mint
  { bg: '#C8E4FF', ink: '#0E2236' }, // sky
] as const;

export function getSceneNoteStyle(index: number, requiresRecording = true) {
  if (!requiresRecording) return SCENE_NOTE_STYLES[3]; // mint
  return SCENE_NOTE_STYLES[index % SCENE_NOTE_STYLES.length];
}

const QUICK_ADJUST_CHIPS = ['Hook más corto', 'Más casual', 'Añadir unboxing'] as const;
const DURATION_PRESETS = [3, 5, 8, 10] as const;

export interface ScriptStepProps {
  projectTitle: string;
  onClose: () => void;
  onSelectStep: (step: WizardStage) => void;
  onNextScenes: () => void;
}

export function ScriptStep({
  projectTitle,
  onClose,
  onSelectStep,
  onNextScenes,
}: ScriptStepProps) {
  const { state, generateScript, adjustScript, undoScript, createScene, updateScene } = useStudio();
  const [adjustPrompt, setAdjustPrompt] = useState('');
  const [busy, setBusy] = useState(false);

  const [drawerMode, setDrawerMode] = useState<null | 'edit' | 'create'>(null);
  const [editingScene, setEditingScene] = useState<Scene | null>(null);
  const [editingIndex, setEditingIndex] = useState<number>(0);
  const [editTitle, setEditTitle] = useState('');
  const [editSpoken, setEditSpoken] = useState('');
  const [editHint, setEditHint] = useState('');
  const [editDuration, setEditDuration] = useState<number>(5);
  const [savingScene, setSavingScene] = useState(false);

  const totalSec = Math.round(state.scenes.reduce((acc, s) => acc + s.targetDurationSec, 0));
  const hasAnyTake = state.scenes.some((s) => s.takes.length > 0);
  const deliveredCount =
    state.brief?.attachments.filter((a) => a.role === 'delivered_clip').length ?? 0;

  const openEditorForScene = (scene: Scene, index: number) => {
    setDrawerMode('edit');
    setEditingScene(scene);
    setEditingIndex(index);
    setEditTitle(scene.title);
    setEditSpoken(scene.spokenText);
    setEditHint(scene.recordingHint);
    const dur = Math.round(scene.targetDurationSec);
    setEditDuration(dur);
  };

  const openCreateScene = () => {
    setDrawerMode('create');
    setEditingScene(null);
    setEditingIndex(state.scenes.length);
    setEditTitle(`Escena ${state.scenes.length + 1}`);
    setEditSpoken('');
    setEditHint('');
    setEditDuration(5);
  };

  const closeDrawer = () => {
    setDrawerMode(null);
    setEditingScene(null);
  };

  const handleSaveScene = async () => {
    setSavingScene(true);
    try {
      if (drawerMode === 'create') {
        await createScene({
          title: editTitle.trim() || `Escena ${state.scenes.length + 1}`,
          spokenText: editSpoken.trim(),
          recordingHint: editHint.trim(),
          targetDurationSec: Math.max(1, editDuration),
        });
        toast.success('Escena añadida');
      } else if (editingScene) {
        await updateScene(editingScene.id, {
          title: editTitle.trim() || editingScene.title,
          spokenText: editSpoken.trim(),
          recordingHint: editHint.trim(),
          targetDurationSec: Math.max(1, editDuration),
        });
      }
      closeDrawer();
    } catch (err) {
      toast.error('No se pudo guardar la escena', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingScene(false);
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

  const runAdjust = async (instruction: string) => {
    const clean = instruction.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      await adjustScript(clean);
      setAdjustPrompt('');
      toast.success('Guión actualizado');
    } catch (err) {
      toast.error('No se pudo aplicar el ajuste', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleSceneQuickRewrite = async (style: 'reescribir' | 'corto' | 'divertido') => {
    if (!editingScene || busy) return;
    const label = editingScene.title;
    const prompt =
      style === 'reescribir'
        ? `Reescribe el diálogo de la escena "${label}" manteniendo la intención`
        : style === 'corto'
          ? `Haz más corto y directo el diálogo de la escena "${label}"`
          : `Haz más divertido y natural el diálogo de la escena "${label}"`;
    closeDrawer();
    await runAdjust(prompt);
  };

  const drawerNoteStyle = getSceneNoteStyle(editingIndex, editingScene?.requiresRecording ?? true);
  const durationOptions = DURATION_PRESETS.includes(editDuration as 3 | 5 | 8 | 10)
    ? [...DURATION_PRESETS]
    : [...DURATION_PRESETS, editDuration].sort((a, b) => a - b);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title={state.summary?.title ?? projectTitle}
        step={2}
        leftAction="close"
        onLeftAction={onClose}
        onSelectStep={onSelectStep}
        completedSteps={{
          1: true,
          2: state.scenes.length > 0,
          3: hasAnyTake,
        }}
      />

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3.5 px-4 pb-52 pt-3 sm:px-6">
        {/* AI Summary Banner (Page 04 & 11 exact) */}
        {state.scenes.length > 0 ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-[#d8d0ff]">
              <Sparkles className="size-3.5 shrink-0 text-ai" weight="fill" />
              <span className="truncate">
                {state.scenes.length} {state.scenes.length === 1 ? 'escena' : 'escenas'} ·{' '}
                {totalSec} s ·{' '}
                {deliveredCount > 0 ? `${deliveredCount} clips entregados` : 'desde tu brief'}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await generateScript(true);
                    toast.success('Guión regenerado');
                  } catch (err) {
                    toast.error(
                      'No se pudo regenerar',
                      err instanceof Error ? err.message : undefined,
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
              >
                <ArrowClockwise className="size-3.5" />
                Regenerar
              </button>
              {state.canUndoScript ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUndo()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                >
                  <ArrowUUpLeft className="size-3.5" />
                  Deshacer
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Scene Cards (Page 04 & 11 exact) */}
        {state.scenes.length === 0 ? (
          <section className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-base font-semibold">Aún no hay escenas en este guión</p>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Añade una escena manual o pide un cambio abajo para crearlas.
            </p>
          </section>
        ) : (
          state.scenes.map((scene, idx) => {
            const noteStyle = getSceneNoteStyle(idx, scene.requiresRecording);
            return (
              <article
                key={scene.id}
                onClick={() => openEditorForScene(scene, idx)}
                className="flex flex-col gap-3 rounded-[22px] border border-border bg-card p-4 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.99] cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
                      {idx + 1}
                    </span>
                    <span className="truncate text-[15px] font-semibold">{scene.title}</span>
                    <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">
                      · {Math.round(scene.targetDurationSec)} s
                    </span>
                  </div>

                  <button
                    type="button"
                    aria-label={`Editar ${scene.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openEditorForScene(scene, idx);
                    }}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground/85 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
                  >
                    <PencilSimple className="size-4" />
                  </button>
                </div>

                {scene.spokenText ? (
                  <p className="text-[17px] font-bold leading-snug tracking-tight text-foreground">
                    “{scene.spokenText}”
                  </p>
                ) : null}

                {scene.recordingHint ? (
                  <div
                    className="flex items-start gap-2.5 rounded-2xl px-3.5 py-3"
                    style={{ backgroundColor: noteStyle.bg, color: noteStyle.ink }}
                  >
                    <VideoCamera className="mt-0.5 size-4 shrink-0 opacity-85" />
                    <p className="text-[13.5px] font-medium leading-snug">{scene.recordingHint}</p>
                  </div>
                ) : null}
              </article>
            );
          })
        )}

        {/* + Añadir escena (Page 04 & 11 exact) */}
        <button
          type="button"
          onClick={openCreateScene}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-transparent text-[14px] font-medium text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary/40 active:scale-[0.985] cursor-pointer"
        >
          <Plus className="size-4" />
          Añadir escena
        </button>
      </main>

      {/* Bottom Sticky Dock: Quick Chips + AI Input + Primary CTA (Page 04 & 11 exact) */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur-lg pb-[max(0.85rem,env(safe-area-inset-bottom,0px))] pt-2.5">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5 px-4 sm:px-6">
          {/* Quick-adjust chips */}
          <div className="no-scrollbar -mx-1.5 -my-1 flex items-center gap-2 overflow-x-auto px-1.5 py-1">
            {QUICK_ADJUST_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={busy}
                onClick={() => void runAdjust(chip)}
                className="shrink-0 rounded-full border border-border bg-card px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/90 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>

          {/* AI input pill */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAdjust(adjustPrompt);
            }}
            className="flex h-12 items-center gap-2 rounded-full border border-border bg-card pl-4 pr-1.5"
          >
            {busy ? (
              <Loader2 className="size-4 shrink-0 animate-spin text-ai" />
            ) : (
              <Sparkles className="size-4 shrink-0 text-ai" weight="fill" />
            )}
            <input
              value={adjustPrompt}
              onChange={(e) => setAdjustPrompt(e.target.value)}
              disabled={busy}
              enterKeyHint="send"
              placeholder="Pide un cambio al guión..."
              className="w-full bg-transparent text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <button
              type="submit"
              aria-label="Enviar ajuste"
              disabled={busy || !adjustPrompt.trim()}
              className={cn(
                'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer',
                adjustPrompt.trim()
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary text-muted-foreground',
              )}
            >
              <ArrowUp className="size-4" />
            </button>
          </form>

          {/* Primary CTA: Listo, a grabar > */}
          <button
            type="button"
            disabled={busy}
            onClick={onNextScenes}
            className="inline-flex h-[52px] w-full items-center justify-center gap-1.5 rounded-2xl bg-primary text-[15px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-50 cursor-pointer"
          >
            <span>Listo, a grabar</span>
            <CaretRight className="size-4" />
          </button>
        </div>
      </div>

      {/* Scene Edit / Create Drawer (Page 05 exact) */}
      <Sheet open={drawerMode !== null} onOpenChange={(o) => !o && closeDrawer()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title={
              drawerMode === 'create'
                ? 'Nueva escena'
                : `Escena ${editingIndex + 1} · ${editTitle || editingScene?.title || ''}`
            }
            onCancel={closeDrawer}
            onConfirm={() => void handleSaveScene()}
            confirmDisabled={savingScene}
          />

          <div className="flex flex-col gap-4">
            {drawerMode === 'create' ? (
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">Nombre</span>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="Ej. Demo, Testimonio, CTA..."
                  className="h-11 rounded-2xl border border-border bg-secondary/50 px-3.5 text-[16px] font-medium text-foreground focus:outline-none"
                />
              </label>
            ) : null}

            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">Lo que dices</span>
              <textarea
                rows={3}
                value={editSpoken}
                onChange={(e) => setEditSpoken(e.target.value)}
                placeholder="Escribe lo que dirás frente a cámara..."
                className="rounded-2xl border border-border bg-secondary/60 p-3.5 text-[17px] font-bold leading-snug text-foreground placeholder:font-normal placeholder:text-muted-foreground focus:outline-none"
              />

              {drawerMode === 'edit' ? (
                <div className="no-scrollbar -mx-1.5 -my-1 flex items-center gap-2 overflow-x-auto px-1.5 py-1">
                  <button
                    type="button"
                    onClick={() => void handleSceneQuickRewrite('reescribir')}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--ai-border)] bg-ai-surface px-3.5 py-1.5 text-xs font-semibold text-[#d8d0ff] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                  >
                    <Sparkles className="size-3.5 text-ai" weight="fill" />
                    Reescribir
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSceneQuickRewrite('corto')}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--ai-border)] bg-ai-surface px-3.5 py-1.5 text-xs font-semibold text-[#d8d0ff] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                  >
                    <Sparkles className="size-3.5 text-ai" weight="fill" />
                    Más corto
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSceneQuickRewrite('divertido')}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--ai-border)] bg-ai-surface px-3.5 py-1.5 text-xs font-semibold text-[#d8d0ff] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                  >
                    <Sparkles className="size-3.5 text-ai" weight="fill" />
                    Más divertido
                  </button>
                </div>
              ) : null}
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Cómo grabarlo</span>
              <textarea
                rows={3}
                value={editHint}
                onChange={(e) => setEditHint(e.target.value)}
                placeholder="Plano, luz, postura o detalle clave..."
                className="rounded-2xl p-3.5 text-[15px] font-medium leading-snug focus:outline-none"
                style={{
                  backgroundColor: drawerNoteStyle.bg,
                  color: drawerNoteStyle.ink,
                }}
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Duración</span>
              <SegmentedControl
                value={String(editDuration)}
                onValueChange={(val) => {
                  const n = Number(val);
                  if (!Number.isNaN(n)) setEditDuration(n);
                }}
                aria-label="Duración de escena"
              >
                {durationOptions.map((sec) => (
                  <SegmentedControlItem key={sec} value={String(sec)}>
                    {sec} s
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
