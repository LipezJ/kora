import {
  SCENE_LAYOUT_SPECS,
  countReadyScenes,
  getSceneReadiness,
  type HookLayer,
  type Scene,
  type SceneLayoutId,
} from '@kora/shared';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleNotch,
  Lightning,
  Plus,
  Sparkle,
  User,
  X,
} from '@phosphor-icons/react';
import { FileInput, FileInputTrigger } from '@ui-sdk/react/file-input';
import { Listbox, ListboxItem } from '@ui-sdk/react/listbox';
import { useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerActionHeader, DrawerContent } from '@/components/ui/drawer';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toaster';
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

const HOOK_STYLES = [
  { id: 'bold', sample: 'BOLD', className: 'font-black tracking-tight text-[#fce588]' },
  { id: 'editorial', sample: 'Editorial', className: 'font-serif italic text-foreground' },
  {
    id: 'pop',
    sample: 'POP',
    className: 'rounded-md bg-[#ff7833] px-2 py-0.5 text-xs font-black text-[#0b0b0e] -rotate-3',
  },
  {
    id: 'outline',
    sample: 'OUT',
    className: 'font-black tracking-wide text-transparent [-webkit-text-stroke:1.2px_currentColor]',
  },
  { id: 'caps', sample: 'CAPS', className: 'font-extrabold tracking-widest text-foreground' },
] as const;

function mediaBasename(path?: string): string | null {
  if (!path) return null;
  const parts = path.split('/');
  return parts[parts.length - 1] || null;
}

export interface ScenesStepProps {
  onBack: () => void;
  onBuildDraft: () => void;
}

export function ScenesStep({ onBack, onBuildDraft }: ScenesStepProps) {
  const {
    api,
    state,
    updateScene,
    reorderScenes,
    uploadTake,
    selectTake,
    deleteTake,
    generateHookVariants,
    buildDraft,
  } = useStudio();

  const [uploadingSceneId, setUploadingSceneId] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);

  // Layout Drawer state (Page 9)
  const [layoutScene, setLayoutScene] = useState<Scene | null>(null);
  const [draftLayout, setDraftLayout] = useState<SceneLayoutId>('fullscreen');
  const [draftCutout, setDraftCutout] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);

  // Hook Drawer state (Page 11)
  const [hookScene, setHookScene] = useState<Scene | null>(null);
  const [draftHookText, setDraftHookText] = useState('');
  const [draftHookLayer, setDraftHookLayer] = useState<HookLayer>('front');
  const [draftHookStyle, setDraftHookStyle] = useState('bold');
  const [hookVariants, setHookVariants] = useState<string[]>([]);
  const [loadingVariants, setLoadingVariants] = useState(false);
  const [savingHook, setSavingHook] = useState(false);

  const readiness = countReadyScenes(state.scenes);

  const handleUploadFiles = async (sceneId: string, files: File[]) => {
    const file = files[0];
    if (!file) return;
    setUploadingSceneId(sceneId);
    try {
      await uploadTake(sceneId, file);
      toast.success('Toma añadida');
    } catch (err) {
      toast.error('No se pudo subir la toma', err instanceof Error ? err.message : undefined);
    } finally {
      setUploadingSceneId(null);
    }
  };

  const handleMoveScene = async (idx: number, direction: -1 | 1) => {
    const nextIdx = idx + direction;
    if (nextIdx < 0 || nextIdx >= state.scenes.length) return;
    const ids = state.scenes.map((s) => s.id);
    const [moved] = ids.splice(idx, 1);
    if (!moved) return;
    ids.splice(nextIdx, 0, moved);
    try {
      await reorderScenes(ids);
    } catch (err) {
      toast.error('No se pudo reordenar', err instanceof Error ? err.message : undefined);
    }
  };

  const openLayoutDrawer = (scene: Scene) => {
    setLayoutScene(scene);
    setDraftLayout(scene.layout);
    setDraftCutout(scene.cutoutEnabled);
  };

  const handleSaveLayout = async () => {
    if (!layoutScene) return;
    setSavingLayout(true);
    try {
      await updateScene(layoutScene.id, {
        layout: draftLayout,
        cutoutEnabled: draftCutout,
      });
      setLayoutScene(null);
    } catch (err) {
      toast.error('No se pudo guardar el layout', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingLayout(false);
    }
  };

  const openHookDrawer = (scene: Scene) => {
    setHookScene(scene);
    setDraftHookText(scene.hook?.text ?? scene.spokenText ?? '');
    setDraftHookLayer(scene.hook?.layer ?? (scene.layout === 'text_behind' ? 'behind' : 'front'));
    setDraftHookStyle(scene.hook?.styleId ?? 'bold');
    setHookVariants(scene.hook?.variants ?? []);
  };

  const handleGenerateVariants = async () => {
    if (!hookScene) return;
    setLoadingVariants(true);
    try {
      const variants = await generateHookVariants(hookScene.id, {
        currentText: draftHookText,
        styleId: draftHookStyle,
      });
      setHookVariants(variants);
    } catch (err) {
      toast.error('No se pudieron generar variantes', err instanceof Error ? err.message : undefined);
    } finally {
      setLoadingVariants(false);
    }
  };

  const handleSaveHook = async () => {
    if (!hookScene) return;
    setSavingHook(true);
    try {
      await updateScene(hookScene.id, {
        hook: {
          text: draftHookText.trim(),
          layer: draftHookLayer,
          styleId: draftHookStyle,
          variants: hookVariants.length > 0 ? hookVariants : undefined,
        },
      });
      setHookScene(null);
    } catch (err) {
      toast.error('No se pudo guardar el hook', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingHook(false);
    }
  };

  const handleBuildDraft = async () => {
    setBuilding(true);
    try {
      await buildDraft({ removeSilences: true });
      onBuildDraft();
    } catch (err) {
      toast.error(
        'No se pudo armar el borrador',
        err instanceof Error ? err.message : 'Verifica que haya al menos un clip listo.',
      );
    } finally {
      setBuilding(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title="Escenas"
        subtitle={`${readiness.ready} de ${readiness.total} listas`}
        step={3}
        leftAction="back"
        onLeftAction={onBack}
      />

      <main className="flex w-full flex-1 flex-col gap-3 px-4 pb-32 pt-2 sm:px-6">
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
            const selectedTake = scene.takes.find((t) => t.selected);
            const selectedIndex = scene.takes.findIndex((t) => t.selected);
            const isUploading = uploadingSceneId === scene.id;

            return (
              <div key={scene.id} className="relative flex gap-3">
                {/* Vertical status rail (Pages 3 & 8) */}
                <div className="flex flex-col items-center pt-4">
                  {isReady ? (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--status-ready)] text-[#0b0b0e]">
                      <Check className="size-3.5" weight="bold" />
                    </span>
                  ) : (
                    <span className="h-5 w-5 shrink-0 rounded-full border-2 border-[var(--status-missing)] bg-background" />
                  )}
                  {idx < state.scenes.length - 1 ? (
                    <span className="mt-1 w-px flex-1 bg-border" />
                  ) : null}
                </div>

                {/* Scene Card */}
                <article className="flex flex-1 flex-col gap-3 rounded-[20px] border border-border bg-card p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-[14px] font-semibold">
                      {idx + 1} · {scene.title}
                    </h3>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={cn(
                          'text-xs font-medium',
                          isReady ? 'text-muted-foreground' : 'text-[var(--status-missing)]',
                        )}
                      >
                        {isReady
                          ? `${Math.round(scene.targetDurationSec)} s${scene.takes.length > 1 ? ` · ${scene.takes.length} tomas` : ''}`
                          : 'Falta tu toma'}
                      </span>

                      {state.scenes.length > 1 ? (
                        <div className="ml-1 flex items-center gap-0.5">
                          <button
                            type="button"
                            aria-label="Subir escena"
                            disabled={idx === 0}
                            onClick={() => void handleMoveScene(idx, -1)}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowUp className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Bajar escena"
                            disabled={idx === state.scenes.length - 1}
                            onClick={() => void handleMoveScene(idx, 1)}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowDown className="size-3.5" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Takes Row with UI SDK Listbox + UI SDK FileInput */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {scene.takes.length > 0 ? (
                        <Listbox
                          orientation="horizontal"
                          value={selectedTake?.id ?? null}
                          onValueChange={(takeId) => {
                            if (takeId) void selectTake(scene.id, takeId);
                          }}
                          className="flex items-center gap-2"
                        >
                          {scene.takes.map((take, takeIdx) => {
                            const thumb = mediaBasename(take.thumbnailPath);
                            const thumbUrl =
                              thumb && state.activeProjectId
                                ? api.getMediaUrl(state.activeProjectId, thumb)
                                : null;
                            return (
                              <ListboxItem
                                key={take.id}
                                value={take.id}
                                className={cn(
                                  'relative flex h-16 w-12 items-end justify-center overflow-hidden rounded-xl border-2 bg-secondary pb-1 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] cursor-pointer',
                                  take.selected
                                    ? 'border-[var(--status-missing)]'
                                    : 'border-transparent opacity-70',
                                )}
                              >
                                {thumbUrl ? (
                                  <img
                                    src={thumbUrl}
                                    alt={`Toma ${takeIdx + 1}`}
                                    className="absolute inset-0 h-full w-full object-cover"
                                  />
                                ) : null}
                                <span className="relative rounded bg-black/70 px-1 py-0.5 text-[9px] font-semibold text-white">
                                  T{takeIdx + 1}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Eliminar toma ${takeIdx + 1}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void deleteTake(scene.id, take.id);
                                  }}
                                  className="absolute right-0.5 top-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-black/75 text-white cursor-pointer"
                                >
                                  <X className="size-2.5" />
                                </button>
                              </ListboxItem>
                            );
                          })}
                        </Listbox>
                      ) : null}

                      {/* UI SDK FileInput: Pick video from library */}
                      <FileInput
                        accept="video/*"
                        disabled={isUploading}
                        onValueChange={(files) => void handleUploadFiles(scene.id, files)}
                      >
                        <FileInputTrigger
                          aria-label="Subir clip"
                          className="flex h-16 w-12 items-center justify-center rounded-xl border border-border bg-secondary text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] cursor-pointer"
                        >
                          {isUploading ? (
                            <CircleNotch className="size-4 animate-spin" />
                          ) : (
                            <Plus className="size-4.5" />
                          )}
                        </FileInputTrigger>
                      </FileInput>

                      {/* UI SDK FileInput: Record directly with front camera */}
                      {scene.requiresRecording && scene.takes.length === 0 ? (
                        <FileInput
                          accept="video/*"
                          capture="user"
                          disabled={isUploading}
                          onValueChange={(files) => void handleUploadFiles(scene.id, files)}
                        >
                          <FileInputTrigger className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer">
                            <span className="h-2.5 w-2.5 rounded-full bg-[var(--status-record)]" />
                            Grabar ahora
                          </FileInputTrigger>
                        </FileInput>
                      ) : null}
                    </div>

                    {/* Scene Controls: Hook + Layout */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {idx === 0 || scene.hook ? (
                        <button
                          type="button"
                          onClick={() => openHookDrawer(scene)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-secondary px-3 text-xs font-medium text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                        >
                          <Lightning className="size-3.5 text-[#ff7833]" weight="fill" />
                          <span className="max-w-[110px] truncate">
                            {scene.hook?.text ? scene.hook.text : 'Hook'}
                          </span>
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => openLayoutDrawer(scene)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-secondary px-3 text-xs font-medium text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                      >
                        <User className="size-3.5 text-ai" />
                        {spec.label}
                      </button>
                    </div>
                  </div>

                  {scene.takes.length > 1 && selectedIndex >= 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      Toma {selectedIndex + 1} elegida. Toca otra para cambiarla.
                    </p>
                  ) : null}
                </article>
              </div>
            );
          })
        )}
      </main>

      {/* Sticky Bottom CTA */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/94 backdrop-blur-lg pb-[max(0.85rem,env(safe-area-inset-bottom,0px))] pt-2.5">
        <div className="flex w-full flex-col gap-1.5 px-4 sm:px-6">
          <Button
            size="cta"
            disabled={building || state.scenes.length === 0}
            onClick={() => void handleBuildDraft()}
          >
            {building ? (
              <>
                <CircleNotch className="size-4 animate-spin" />
                Armando borrador...
              </>
            ) : (
              <>
                <Sparkle className="size-4" weight="fill" />
                Generar borrador
              </>
            )}
          </Button>
          <p className="text-center text-[11px] text-muted-foreground">
            Arma cortes, subtítulos y audio. Todo queda editable.
          </p>
        </div>
      </div>

      {/* Layout Drawer (Page 9) */}
      <Drawer open={Boolean(layoutScene)} onOpenChange={(o) => !o && setLayoutScene(null)}>
        <DrawerContent>
          <DrawerActionHeader
            title="Layout"
            onCancel={() => setLayoutScene(null)}
            onConfirm={() => void handleSaveLayout()}
            confirmDisabled={savingLayout}
          />

          <div className="grid grid-cols-2 gap-2.5">
            {LAYOUT_IDS.map((id) => {
              const active = draftLayout === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setDraftLayout(id);
                    setDraftCutout(SCENE_LAYOUT_SPECS[id].defaultCutoutEnabled);
                  }}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-2xl border p-3 text-center transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer',
                    active
                      ? 'border-foreground bg-secondary/80 text-foreground'
                      : 'border-border bg-background/50 text-foreground/85',
                  )}
                >
                  <div className="flex h-10 w-7 items-center justify-center rounded-md border border-border bg-secondary">
                    <div className="h-3.5 w-3.5 rounded-full bg-[#d8a788]" />
                  </div>
                  <span className="text-xs font-medium">{SCENE_LAYOUT_SPECS[id].label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between rounded-2xl bg-secondary/50 px-3.5 py-3">
            <span className="text-sm font-medium">Quitar fondo automáticamente</span>
            <Switch checked={draftCutout} onCheckedChange={setDraftCutout} />
          </div>
        </DrawerContent>
      </Drawer>

      {/* Hook & Variants Drawer (Page 11) */}
      <Drawer open={Boolean(hookScene)} onOpenChange={(o) => !o && setHookScene(null)}>
        <DrawerContent>
          <DrawerActionHeader
            title="Hook"
            onCancel={() => setHookScene(null)}
            onConfirm={() => void handleSaveHook()}
            confirmDisabled={savingHook}
          />

          <div className="flex items-center gap-2 rounded-2xl border border-border bg-background px-3.5 py-2">
            <input
              value={draftHookText}
              onChange={(e) => setDraftHookText(e.target.value)}
              placeholder="Texto del hook..."
              className="min-w-0 flex-1 bg-transparent font-semibold text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <button
              type="button"
              disabled={loadingVariants}
              onClick={() => void handleGenerateVariants()}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[var(--ai-border)] bg-ai-surface px-3 text-xs font-semibold text-ai active:scale-[0.96] cursor-pointer"
            >
              {loadingVariants ? (
                <CircleNotch className="size-3.5 animate-spin" />
              ) : (
                <Sparkle className="size-3.5" weight="fill" />
              )}
              Variantes
            </button>
          </div>

          {/* UI SDK Listbox for generated hook variants */}
          {hookVariants.length > 0 ? (
            <Listbox
              value={draftHookText}
              onValueChange={(v) => {
                if (v) setDraftHookText(v);
              }}
              className="flex flex-wrap gap-1.5"
            >
              {hookVariants.map((variant) => (
                <ListboxItem
                  key={variant}
                  value={variant}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    draftHookText === variant
                      ? 'border-foreground bg-primary text-primary-foreground'
                      : 'border-border bg-background text-foreground/85',
                  )}
                >
                  {variant}
                </ListboxItem>
              ))}
            </Listbox>
          ) : null}

          <SegmentedControl
            value={draftHookLayer}
            onValueChange={(next) => {
              if (next) setDraftHookLayer(next);
            }}
            className="w-full"
          >
            <SegmentedControlItem value="front">Delante de ti</SegmentedControlItem>
            <SegmentedControlItem value="behind">Detrás de ti</SegmentedControlItem>
          </SegmentedControl>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Estilo</span>
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
              {HOOK_STYLES.map((st) => {
                const active = draftHookStyle === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setDraftHookStyle(st.id)}
                    className={cn(
                      'flex h-16 w-[76px] shrink-0 items-center justify-center rounded-2xl border bg-background transition-[transform,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                      active ? 'border-foreground' : 'border-border',
                    )}
                  >
                    <span className={cn('text-sm', st.className)}>{st.sample}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
