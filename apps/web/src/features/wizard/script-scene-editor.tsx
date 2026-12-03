import { PencilSimple, Plus, Sparkle as Sparkles, VideoCamera } from '@phosphor-icons/react';
import { DrawerActionHeader } from '@/components/ui/drawer';
import { DurationPickerField } from '@/components/ui/duration-picker';
import { Sheet, SheetContent } from '@/components/ui/sheet';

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

const DURATION_PRESETS = [3, 5, 8, 10] as const;

export interface EditableSceneItem {
  id?: string;
  title: string;
  spokenText: string;
  recordingHint: string;
  targetDurationSec: number;
  requiresRecording?: boolean;
  layout?: string;
  voiceover?: boolean;
  graphicCard?: boolean;
}

const SHOT_LABELS: Record<string, string> = {
  fullscreen: 'Plano',
  presenter_cutout: 'Recorte',
  split_screen: 'Split',
  pip_bubble: 'PiP',
  text_behind: 'Texto detrás',
  reaction_top: 'Reacción',
  collage_2x2: 'Collage',
  collage_3_stack: 'Stack',
  montage_sequence: 'Montaje',
};

export interface SceneCardListProps {
  scenes: EditableSceneItem[];
  onEditScene: (index: number) => void;
  onAddScene: () => void;
}

export function SceneCardList({ scenes, onEditScene, onAddScene }: SceneCardListProps) {
  return (
    <>
      {scenes.map((scene, idx) => {
        const noteStyle = getSceneNoteStyle(idx, scene.requiresRecording ?? true);
        return (
          <article
            key={scene.id ?? `${idx}-${scene.title}`}
            onClick={() => onEditScene(idx)}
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
                  onEditScene(idx);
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
            ) : (
              <p className="text-sm text-muted-foreground">Toca para escribir lo que dices…</p>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex h-6 items-center rounded-full bg-secondary px-2.5 text-[11px] font-semibold text-foreground/85">
                {scene.graphicCard ? 'Tarjeta' : (SHOT_LABELS[scene.layout ?? ''] ?? 'Plano')}
              </span>
              <span className="inline-flex h-6 items-center rounded-full bg-secondary px-2.5 text-[11px] font-semibold text-foreground/85">
                {scene.voiceover ? 'Voz en off' : scene.requiresRecording === false ? 'Entregado' : 'A cámara'}
              </span>
            </div>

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
      })}

      <button
        type="button"
        onClick={onAddScene}
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-transparent text-[14px] font-medium text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary/40 active:scale-[0.985] cursor-pointer"
      >
        <Plus className="size-4" />
        Añadir escena
      </button>
    </>
  );
}

export type SceneShotType = 'camera' | 'voiceover' | 'card';

export interface SceneEditDrawerProps {
  open: boolean;
  mode: 'edit' | 'create';
  sceneIndex: number;
  requiresRecording?: boolean;
  shotType?: SceneShotType;
  title: string;
  spokenText: string;
  recordingHint: string;
  durationSec: number;
  saving?: boolean;
  onChangeTitle: (value: string) => void;
  onChangeSpokenText: (value: string) => void;
  onChangeRecordingHint: (value: string) => void;
  onChangeDurationSec: (value: number) => void;
  onChangeShotType?: (value: SceneShotType) => void;
  onQuickRewrite?: (style: 'reescribir' | 'corto' | 'divertido') => void;
  onCancel: () => void;
  onConfirm: () => void;
}

const SHOT_TYPE_OPTIONS: Array<{ id: SceneShotType; label: string; hint: string }> = [
  { id: 'camera', label: 'Cámara', hint: 'Te grabas hablando' },
  { id: 'voiceover', label: 'Voz en off', hint: 'Tu voz sobre B-roll' },
  { id: 'card', label: 'Tarjeta', hint: 'Diseño full-screen, sin grabar' },
];

export function SceneEditDrawer({
  open,
  mode,
  sceneIndex,
  requiresRecording = true,
  shotType = 'camera',
  title,
  spokenText,
  recordingHint,
  durationSec,
  saving = false,
  onChangeTitle,
  onChangeSpokenText,
  onChangeRecordingHint,
  onChangeDurationSec,
  onChangeShotType,
  onQuickRewrite,
  onCancel,
  onConfirm,
}: SceneEditDrawerProps) {
  const drawerNoteStyle = getSceneNoteStyle(sceneIndex, requiresRecording);

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onCancel()}>
      <SheetContent side="bottom">
        <DrawerActionHeader
          title={
            mode === 'create'
              ? 'Nueva escena'
              : `Escena ${sceneIndex + 1} · ${title || ''}`
          }
          onCancel={onCancel}
          onConfirm={onConfirm}
          confirmDisabled={saving}
        />

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Tipo de plano</span>
            <div className="grid grid-cols-3 gap-2">
              {SHOT_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeShotType?.(opt.id)}
                  className={
                    shotType === opt.id
                      ? 'flex flex-col items-center gap-0.5 rounded-2xl border border-primary bg-primary/10 px-2 py-2.5 cursor-pointer'
                      : 'flex flex-col items-center gap-0.5 rounded-2xl border border-border bg-card px-2 py-2.5 cursor-pointer'
                  }
                >
                  <span className="text-[13px] font-semibold text-foreground">{opt.label}</span>
                  <span className="text-center text-[10.5px] leading-tight text-muted-foreground">
                    {opt.hint}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {mode === 'create' ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Nombre</span>
              <input
                value={title}
                onChange={(e) => onChangeTitle(e.target.value)}
                placeholder="Ej. Demo, Testimonio, CTA..."
                className="h-11 rounded-2xl border border-border bg-secondary/50 px-3.5 text-[16px] font-medium text-foreground focus:outline-none"
              />
            </label>
          ) : null}

          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Lo que dices</span>
            <textarea
              rows={3}
              value={spokenText}
              onChange={(e) => onChangeSpokenText(e.target.value)}
              placeholder="Escribe lo que dirás frente a cámara..."
              className="rounded-2xl border border-border bg-secondary/60 p-3.5 text-[17px] font-bold leading-snug text-foreground placeholder:font-normal placeholder:text-muted-foreground focus:outline-none"
            />

            {mode === 'edit' && onQuickRewrite ? (
              <div className="no-scrollbar -mx-1.5 -my-1 flex items-center gap-2 overflow-x-auto px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => onQuickRewrite('reescribir')}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--ai-border)] bg-ai-surface px-3.5 py-1.5 text-xs font-semibold text-ai transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                >
                  <Sparkles className="size-3.5 text-ai" weight="fill" />
                  Reescribir
                </button>
                <button
                  type="button"
                  onClick={() => onQuickRewrite('corto')}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--ai-border)] bg-ai-surface px-3.5 py-1.5 text-xs font-semibold text-ai transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                >
                  <Sparkles className="size-3.5 text-ai" weight="fill" />
                  Más corto
                </button>
                <button
                  type="button"
                  onClick={() => onQuickRewrite('divertido')}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--ai-border)] bg-ai-surface px-3.5 py-1.5 text-xs font-semibold text-ai transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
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
              value={recordingHint}
              onChange={(e) => onChangeRecordingHint(e.target.value)}
              placeholder="Plano, luz, postura o detalle clave..."
              className="rounded-2xl p-3.5 text-[15px] font-medium leading-snug focus:outline-none"
              style={{
                backgroundColor: drawerNoteStyle.bg,
                color: drawerNoteStyle.ink,
              }}
            />
          </label>

          <DurationPickerField
            label="Duración"
            value={durationSec}
            onChange={onChangeDurationSec}
            presets={DURATION_PRESETS}
            minSec={1}
            maxSec={60}
            stepSec={1}
            scaleLabels={['1 s', '15 s', '30 s', '1 min']}
            hint="Desliza para elegir la duración exacta de esta escena."
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
