import type { BrandSummary, Scene, SceneTake } from '@kora/shared';
import { getSceneReadiness } from '@kora/shared';
import {
  CaretLeft,
  CaretRight,
  Check,
  CircleNotch as Loader2,
  Image as ImageIcon,
  Microphone as MicIcon,
  Plus,
  Sparkle as Sparkles,
  Sticker as StickerIcon,
  Tag,
  Trash,
  VideoCamera,
  X,
} from '@phosphor-icons/react';
import { FileInput, FileInputTrigger } from '@ui-sdk/react/file-input';
import { Listbox, ListboxItem } from '@ui-sdk/react/listbox';
import { useEffect, useState } from 'react';
import { WizardHeader, type WizardStage } from '@/components/layout/wizard-header';
import { ClipPreviewOverlay } from '@/components/ui/clip-preview-overlay';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { useLongPress } from '@/hooks/use-long-press';
import { formatTimecode, mediaBasename } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';
import { getSceneNoteStyle } from './script-step';
import { TeleprompterRecorder } from './teleprompter-recorder';

export interface ScenesStepProps {
  projectTitle: string;
  onClose: () => void;
  onSelectStep: (step: WizardStage) => void;
  onBuildDraft: () => void;
  onReturnToEditor?: () => void;
}

export function ScenesStep({
  projectTitle,
  onClose,
  onSelectStep,
  onBuildDraft,
  onReturnToEditor,
}: ScenesStepProps) {
  const { state, api, uploadTake, selectTake, deleteTake, generateAiDraft, updateScene, uploadAttachment, openProject } =
    useStudio();
  const [attaching, setAttaching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [building, setBuilding] = useState(false);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [brandClipsOpen, setBrandClipsOpen] = useState(false);
  const [peekTake, setPeekTake] = useState<{ take: SceneTake; index: number } | null>(null);
  const takeLongPress = useLongPress<{ take: SceneTake; index: number }>({
    onLongPress: setPeekTake,
  });

  const scenes = state.scenes;

  useEffect(() => {
    if (activeIndex >= scenes.length && scenes.length > 0) {
      setActiveIndex(scenes.length - 1);
    }
  }, [activeIndex, scenes.length]);

  const activeScene: Scene | undefined = scenes[activeIndex];
  const projectId = state.activeProjectId;
  const linkedBrand: BrandSummary | undefined = state.brands.find(
    (b) => b.id === state.summary?.brandId,
  );
  const hasAnyTake = scenes.some((s) => s.takes.length > 0);
  const allReady = scenes.length > 0 && scenes.every((s) => getSceneReadiness(s) === 'ready');

  const sceneDeliveredIds = activeScene?.deliveredClipIds ?? [];
  const sceneDelivered = (state.brief?.attachments ?? []).filter((a) =>
    sceneDeliveredIds.includes(a.id),
  );
  const isVoiceScene = activeScene?.voiceover === true;
  const isCardScene = activeScene?.graphicCard === true;

  const handleAttachDelivered = async (files: File[]) => {
    const file = files[0];
    if (!file || !activeScene) return;
    setAttaching(true);
    try {
      const att = await uploadAttachment(file, { role: 'delivered_clip' });
      if (!att) throw new Error('sin respuesta del servidor');
      await updateScene(activeScene.id, {
        deliveredClipIds: [...(activeScene.deliveredClipIds ?? []), att.id],
      });
      toast.success(`${att.label} adjuntado a la escena`);
    } catch (err) {
      toast.error('No se pudo adjuntar el clip', err instanceof Error ? err.message : undefined);
    } finally {
      setAttaching(false);
    }
  };

  const handleDetachDelivered = async (attachmentId: string) => {
    if (!activeScene) return;
    try {
      await updateScene(activeScene.id, {
        deliveredClipIds: (activeScene.deliveredClipIds ?? []).filter((id) => id !== attachmentId),
      });
    } catch (err) {
      toast.error('No se pudo quitar el clip', err instanceof Error ? err.message : undefined);
    }
  };

  const handleUploadTakeFile = async (sceneId: string, file: File) => {
    setUploading(true);
    try {
      await uploadTake(sceneId, file);
      toast.success('Toma guardada');
    } catch (err) {
      toast.error('No se pudo subir la toma', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  const handleFilesSelected = async (files: File[]) => {
    const file = files[0];
    if (!file || !activeScene) return;
    await handleUploadTakeFile(activeScene.id, file);
  };

  const handleBuild = async () => {
    setBuilding(true);
    try {
      await generateAiDraft();
      // Reload from the server before entering: ws events may have been
      // missed while the tab was in the background.
      if (state.activeProjectId) await openProject(state.activeProjectId);
      toast.success('Borrador generado con IA');
      onBuildDraft();
    } catch (err) {
      toast.error('No se pudo generar el borrador', err instanceof Error ? err.message : undefined);
    } finally {
      setBuilding(false);
    }
  };

  const handleAttachBrandClip = async (assetPath: string, label: string) => {
    if (!activeScene) return;
    const filename = mediaBasename(assetPath);
    if (!filename) return;
    setBrandClipsOpen(false);
    setUploading(true);
    try {
      const res = await fetch(api.getBrandAssetUrl(filename));
      if (!res.ok) throw new Error('No se pudo leer el clip de la marca');
      const blob = await res.blob();
      const file = new File([blob], filename, { type: blob.type || 'video/mp4' });
      await uploadTake(activeScene.id, file);
      toast.success(`${label} añadido a la escena`);
    } catch (err) {
      toast.error('No se pudo añadir el clip', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  const noteStyle = activeScene
    ? getSceneNoteStyle(activeIndex, activeScene.requiresRecording)
    : getSceneNoteStyle(0);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title={state.summary?.title ?? projectTitle}
        step={3}
        leftAction="close"
        onLeftAction={onClose}
        onSelectStep={onSelectStep}
        returnToEditor={onReturnToEditor}
        completedSteps={{
          1: true,
          2: scenes.length > 0,
          3: allReady,
        }}
      />

      {scenes.length === 0 || !activeScene ? (
        <main className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <p className="text-base font-semibold">Todavía no hay escenas</p>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Vuelve a Guión para crear tus escenas antes de grabar tomas.
          </p>
          <button
            type="button"
            onClick={() => onSelectStep(2)}
            className="mt-5 inline-flex h-11 items-center justify-center rounded-2xl bg-primary px-5 text-sm font-semibold text-primary-foreground cursor-pointer"
          >
            Ir al guión
          </button>
        </main>
      ) : (
        <>
          {/* Segmented Scene Progress Bar (Page 06 & 12 exact) */}
          <div className="mx-auto w-full max-w-3xl px-4 pt-3 sm:px-6">
            <div
              className="grid gap-1.5"
              style={{ gridTemplateColumns: `repeat(${scenes.length}, minmax(0, 1fr))` }}
            >
              {scenes.map((scene, idx) => {
                const isCurrent = idx === activeIndex;
                const isDone = getSceneReadiness(scene) === 'ready';
                return (
                  <button
                    key={scene.id}
                    type="button"
                    aria-label={`Ir a escena ${idx + 1}: ${scene.title}`}
                    onClick={() => setActiveIndex(idx)}
                    className="py-1.5 cursor-pointer"
                  >
                    <span
                      className={cn(
                        'block h-[3px] w-full rounded-full transition-colors duration-200 ease-[var(--ease-out)]',
                        isCurrent
                          ? 'bg-foreground'
                          : isDone
                            ? 'bg-[#22c55e]'
                            : 'bg-border',
                      )}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Focused Single-Scene Stage (Page 06 & 12 exact) */}
          <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-44 pt-4 sm:px-6">
            <p className="text-[13px] font-medium text-muted-foreground tabular-nums">
              Escena {activeIndex + 1} de {scenes.length} · {activeScene.title} ·{' '}
              {Math.round(activeScene.targetDurationSec)} s
            </p>

            {activeScene.spokenText ? (
              <h2 className="mt-3 text-[26px] font-bold leading-[1.2] tracking-tight text-foreground">
                “{activeScene.spokenText}”
              </h2>
            ) : (
              <h2 className="mt-3 text-[24px] font-bold leading-snug tracking-tight text-foreground">
                {activeScene.title}
              </h2>
            )}

            {activeScene.recordingHint ? (
              <div
                className="mt-5 flex items-start gap-2.5 rounded-2xl px-4 py-3.5"
                style={{ backgroundColor: noteStyle.bg, color: noteStyle.ink }}
              >
                <VideoCamera className="mt-0.5 size-4 shrink-0 opacity-85" />
                <p className="text-[14px] font-medium leading-snug">
                  {activeScene.recordingHint}
                </p>
              </div>
            ) : null}

            {isVoiceScene ? (
              <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-4 py-3.5">
                <MicIcon className="mt-0.5 size-4 shrink-0 text-ai" />
                <p className="text-[13.5px] font-medium leading-snug text-foreground">
                  Voz en off: graba solo tu voz, el video sale de los clips adjuntos de abajo.
                </p>
              </div>
            ) : null}

            {isCardScene ? (
              <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-border bg-card px-4 py-3.5">
                <StickerIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <p className="text-[13.5px] font-medium leading-snug text-foreground">
                  Tarjeta diseñada: no se graba nada, se compone en el editor.
                </p>
              </div>
            ) : null}

            {/* Takes Horizontal Rail (Page 06 & 12 exact) */}
            <section className="mt-7 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-muted-foreground">
                  {activeScene.takes.length > 0
                    ? 'Tus tomas · toca la que se queda'
                    : 'Tus tomas · graba o sube un clip'}
                </span>
                {uploading ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    Guardando…
                  </span>
                ) : null}
              </div>

              <div className="no-scrollbar -mx-1.5 -my-1.5 flex items-stretch gap-2.5 overflow-x-auto p-1.5">
                {activeScene.takes.length > 0 ? (
                  <Listbox
                    orientation="horizontal"
                    aria-label="Tomas de la escena"
                    value={
                      activeScene.takes.find((t) => t.selected)?.id ??
                      activeScene.takes[0]?.id ??
                      null
                    }
                    onValueChange={(val) => {
                      if (takeLongPress.consumeLongPress()) return;
                      if (val) void selectTake(activeScene.id, val);
                    }}
                    className="flex shrink-0 items-stretch gap-2.5"
                  >
                    {activeScene.takes.map((take, idx) => {
                      const thumb = mediaBasename(take.thumbnailPath);
                      const thumbUrl =
                        thumb && projectId ? api.getMediaUrl(projectId, thumb) : null;
                      const selectedId =
                        activeScene.takes.find((t) => t.selected)?.id ?? activeScene.takes[0]?.id;
                      const isSelected = selectedId === take.id;

                      return (
                        <ListboxItem
                          key={take.id}
                          value={take.id}
                          label={`Toma ${idx + 1}`}
                          {...takeLongPress.getHandlers({ take, index: idx })}
                          className={cn(
                            'relative h-[136px] w-[84px] shrink-0 overflow-hidden rounded-2xl bg-card select-none outline-none transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                            isSelected
                              ? 'ring-2 ring-foreground ring-offset-2 ring-offset-background'
                              : 'border border-border opacity-75',
                          )}
                        >
                          {thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt={`Toma ${idx + 1}`}
                              draggable={false}
                              className="pointer-events-none h-full w-full object-cover select-none"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center bg-secondary text-xs text-muted-foreground">
                              #{idx + 1}
                            </div>
                          )}
                          <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                            {formatTimecode(take.durationSec)}
                          </span>
                        </ListboxItem>
                      );
                    })}
                  </Listbox>
                ) : null}

                {/* Carrete (Gallery Upload via UI SDK FileInput) */}
                <FileInput
                  accept="video/*,image/*"
                  onValueChange={(files) => void handleFilesSelected(files)}
                >
                  <FileInputTrigger
                    aria-label="Subir desde carrete"
                    className="flex h-[136px] w-[84px] shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-card px-2 text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                  >
                    <ImageIcon className="size-5 text-foreground/85" />
                    <span className="text-[12px] font-medium text-foreground/90">Carrete</span>
                  </FileInputTrigger>
                </FileInput>

                {/* Brand Clips Card (if project has a linked brand) */}
                {linkedBrand ? (
                  <button
                    type="button"
                    onClick={() => setBrandClipsOpen(true)}
                    className="flex h-[136px] w-[84px] shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-card px-2 text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                  >
                    <Tag className="size-5 text-foreground/85" />
                    <span className="max-w-full truncate text-[12px] font-medium text-foreground/90">
                      {linkedBrand.name}
                    </span>
                  </button>
                ) : null}

                {/* Adjuntar clip entregado (B-roll / demo de la escena) */}
                <FileInput
                  accept="video/*,image/*"
                  onValueChange={(files) => void handleAttachDelivered(files)}
                >
                  <FileInputTrigger
                    aria-label="Adjuntar clip entregado"
                    className="flex h-[136px] w-[84px] shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card px-2 text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                  >
                    <Plus className="size-5 text-foreground/85" />
                    <span className="text-[12px] font-medium text-foreground/90">Adjuntar</span>
                  </FileInputTrigger>
                </FileInput>
              </div>

              {attaching ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  Adjuntando…
                </span>
              ) : null}

              {sceneDelivered.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {sceneDelivered.map((att) => (
                    <span
                      key={att.id}
                      className="inline-flex h-7 items-center gap-1.5 rounded-full bg-secondary pl-3 pr-1.5 text-[12px] font-medium text-foreground"
                    >
                      <span className="max-w-[140px] truncate">{att.label}</span>
                      <button
                        type="button"
                        aria-label={`Quitar ${att.label}`}
                        onClick={() => void handleDetachDelivered(att.id)}
                        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </section>
          </main>

          {/* Bottom Action Dock (Pages 06 & 07 exact) */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur-lg pb-[max(0.9rem,env(safe-area-inset-bottom,0px))] pt-3">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5 px-4 sm:px-6">
              {(() => {
                const isLastScene = activeIndex >= scenes.length - 1;
                const hasTakes = activeScene.takes.length > 0;
                const useDarkRecord = isLastScene && hasTakes;

                return (
                  <>
                    {/* Top Full-Width Record CTA (las tarjetas no se graban) */}
                    {isCardScene ? null : (
                    <button
                      type="button"
                      disabled={uploading || building}
                      onClick={() => setRecorderOpen(true)}
                      className={cn(
                        'inline-flex h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl text-[15.5px] font-semibold transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-50 cursor-pointer',
                        useDarkRecord
                          ? 'border border-border bg-card text-foreground'
                          : 'bg-primary text-primary-foreground',
                      )}
                    >
                      <span className="h-3.5 w-3.5 rounded-full bg-[#ff2d55]" />
                      <span>
                        {hasTakes
                          ? 'Grabar otra toma'
                          : isVoiceScene
                            ? 'Grabar tu voz'
                            : 'Grabar esta escena'}
                      </span>
                    </button>
                    )}

                    {/* Bottom Navigation / Draft Row */}
                    {onReturnToEditor ? (
                      <div className="flex flex-col gap-2">
                        {scenes.length > 1 ? (
                          <div className="grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              disabled={activeIndex === 0}
                              onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-border bg-card text-[13px] font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] disabled:opacity-35 cursor-pointer"
                            >
                              <CaretLeft className="size-4" />
                              <span>{activeIndex === 0 ? 'Escena 1' : `Escena ${activeIndex}`}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isLastScene}
                              onClick={() => setActiveIndex((i) => Math.min(scenes.length - 1, i + 1))}
                              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-border bg-card text-[13px] font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] disabled:opacity-35 cursor-pointer"
                            >
                              <span>{isLastScene ? `Escena ${scenes.length}` : `Escena ${activeIndex + 2}`}</span>
                              <CaretRight className="size-4" />
                            </button>
                          </div>
                        ) : null}

                        <button
                          type="button"
                          disabled={building || uploading}
                          onClick={() => void handleBuild()}
                          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface text-[14.5px] font-semibold text-ai transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                        >
                          {building ? (
                            <Loader2 className="size-4 animate-spin text-ai" />
                          ) : (
                            <Sparkles className="size-4 text-ai" weight="fill" />
                          )}
                          <span>{building ? 'Editando con IA...' : 'Regenerar borrador con IA'}</span>
                        </button>
                      </div>
                    ) : isLastScene ? (
                      <div className="flex items-center gap-2.5">
                        {scenes.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                            className="inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-border bg-card px-4 text-[14px] font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                          >
                            <CaretLeft className="size-4" />
                            <span>Escena {activeIndex}</span>
                          </button>
                        ) : null}

                        <button
                          type="button"
                          disabled={building || uploading}
                          onClick={() => void handleBuild()}
                          className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface text-[14.5px] font-semibold text-ai transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                        >
                          {building ? (
                            <Loader2 className="size-4 animate-spin text-ai" />
                          ) : (
                            <Sparkles className="size-4 text-ai" weight="fill" />
                          )}
                          <span>{building ? 'Editando con IA...' : 'Generar borrador con IA'}</span>
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          disabled={activeIndex === 0}
                          onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                          className="inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl border border-border bg-card text-[14px] font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] disabled:opacity-35 cursor-pointer"
                        >
                          <CaretLeft className="size-4" />
                          <span>{activeIndex === 0 ? 'Escena 1' : `Escena ${activeIndex}`}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setActiveIndex((i) => Math.min(scenes.length - 1, i + 1))}
                          className="inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl border border-border bg-card text-[14px] font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                        >
                          <span>Escena {activeIndex + 2}</span>
                          <CaretRight className="size-4" />
                        </button>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>

          {/* Peek Preview Overlay on Long-Press (Page 08 exact) */}
          <ClipPreviewOverlay
            open={peekTake !== null}
            mode="peek"
            src={
              peekTake && projectId && mediaBasename(peekTake.take.filePath)
                ? api.getMediaUrl(projectId, mediaBasename(peekTake.take.filePath)!)
                : null
            }
            poster={
              peekTake && projectId && mediaBasename(peekTake.take.thumbnailPath)
                ? api.getMediaUrl(projectId, mediaBasename(peekTake.take.thumbnailPath)!)
                : null
            }
            badge={
              peekTake
                ? `Toma ${peekTake.index + 1} · ${formatTimecode(peekTake.take.durationSec)}`
                : ''
            }
            durationSec={peekTake?.take.durationSec}
            onClose={() => setPeekTake(null)}
            actions={
              peekTake
                ? [
                    {
                      id: 'use',
                      label: 'Usar esta toma',
                      icon: <Check className="size-4.5" />,
                      onSelect: () => void selectTake(activeScene.id, peekTake.take.id),
                    },
                    {
                      id: 'delete',
                      label: 'Eliminar',
                      icon: <Trash className="size-4.5" />,
                      destructive: true,
                      onSelect: () => {
                        void deleteTake(activeScene.id, peekTake.take.id);
                        toast.info('Toma eliminada');
                      },
                    },
                  ]
                : []
            }
          />

          {/* Teleprompter Camera Overlay (Page 07 exact) */}
          <TeleprompterRecorder
            open={recorderOpen}
            scenes={scenes}
            activeIndex={activeIndex}
            onSelectIndex={setActiveIndex}
            brand={linkedBrand}
            getMediaUrl={(f) => (projectId ? api.getMediaUrl(projectId, f) : '')}
            uploading={uploading}
            onCaptureFile={handleUploadTakeFile}
            onOpenBrandClips={linkedBrand ? () => setBrandClipsOpen(true) : undefined}
            onClose={() => setRecorderOpen(false)}
          />

          {/* Brand Clips Picker Drawer */}
          <Sheet open={brandClipsOpen} onOpenChange={setBrandClipsOpen}>
            <SheetContent side="bottom">
              <SheetTitle className="mb-3 text-base font-bold">
                Clips de {linkedBrand?.name ?? 'la marca'}
              </SheetTitle>
              {linkedBrand && linkedBrand.assets.length > 0 ? (
                <div className="grid grid-cols-3 gap-2.5">
                  {linkedBrand.assets.map((asset) => {
                    const thumb = mediaBasename(asset.thumbnailPath);
                    const thumbUrl = thumb ? api.getBrandAssetUrl(thumb) : null;
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() =>
                          asset.filePath && void handleAttachBrandClip(asset.filePath, asset.label)
                        }
                        className="group relative aspect-[9/16] overflow-hidden rounded-2xl border border-border bg-secondary text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                      >
                        {thumbUrl ? (
                          <img
                            src={thumbUrl}
                            alt={asset.label}
                            className="h-full w-full object-cover"
                          />
                        ) : null}
                        <span className="absolute inset-x-1.5 bottom-1.5 truncate rounded-lg bg-black/70 px-2 py-1 text-[11px] font-medium text-white">
                          {asset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Esta marca aún no tiene clips guardados. Súbelos desde la pestaña Marcas.
                </p>
              )}
            </SheetContent>
          </Sheet>
        </>
      )}
    </div>
  );
}
