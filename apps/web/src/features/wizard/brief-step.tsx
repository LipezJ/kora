import type {
  AttachmentRole,
  BrandSummary,
  Idea,
  ProjectAttachment,
  ProjectKind,
} from '@kora/shared';
import {
  Check,
  CircleNotch as Loader2,
  FileText,
  LinkSimple as Link2,
  PencilSimple as Pencil,
  Plus,
  Sparkle as Sparkles,
  Tag,
  UploadSimple as Upload,
  X,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerActionHeader, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { toast } from '@/components/ui/toaster';
import { PickReferenceSetDrawer, PickScriptDrawer } from '@/features/ideas/idea-pickers';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

const PRESET_DURATIONS = [15, 30, 60, 90] as const;
const FORMAT_STYLES = ['Review', 'Demo', 'Talking head', 'Tutorial', 'Showcase', 'Hook pop'];

function deriveProjectTitle(text: string, brandName?: string): string {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (!cleaned) return brandName ? `${brandName} · Nuevo` : 'Nuevo video';
  const firstSentence = cleaned.split(/[.!?\n]/)[0] ?? cleaned;
  const words = firstSentence.split(' ').slice(0, 5).join(' ');
  return words.length > 36 ? `${words.slice(0, 35)}…` : words;
}

function mediaBasename(path?: string): string | null {
  if (!path) return null;
  const parts = path.split('/');
  return parts[parts.length - 1] || null;
}

export interface BriefStepProps {
  initialBrandId?: string;
  onClose: () => void;
  onCreateNewBrand: () => void;
  onScriptReady: (projectTitle: string) => void;
  onSelectStep?: (step: 1 | 2 | 3) => void;
}

export function BriefStep({
  initialBrandId,
  onClose,
  onCreateNewBrand,
  onScriptReady,
  onSelectStep,
}: BriefStepProps) {
  const {
    state,
    api,
    refreshBrands,
    refreshIdeas,
    createProject,
    openProject,
    updateBrief,
    uploadAttachment,
    addLinkAttachment,
    deleteAttachment,
    generateScript,
    applyIdeaToProject,
  } = useStudio();

  const [selectedBrandId, setSelectedBrandId] = useState<string | null>(
    initialBrandId ?? state.summary?.brandId ?? null,
  );
  const [text, setText] = useState(state.brief?.text ?? '');
  const [durationSec, setDurationSec] = useState<number>(state.brief?.targetDurationSec ?? 30);
  const [draftDurationSec, setDraftDurationSec] = useState<number>(durationSec);
  const [selectedTags, setSelectedTags] = useState<string[]>(state.brief?.formatTags ?? []);

  const [brandDrawerOpen, setBrandDrawerOpen] = useState(false);
  const [durationDrawerOpen, setDurationDrawerOpen] = useState(false);
  const [attachDrawerOpen, setAttachDrawerOpen] = useState(false);
  const [pickScriptOpen, setPickScriptOpen] = useState(false);
  const [pickRefSetOpen, setPickRefSetOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void refreshBrands();
    void refreshIdeas();
  }, [refreshBrands, refreshIdeas]);

  useEffect(() => {
    if (state.brief) {
      setText(state.brief.text);
      setDurationSec(state.brief.targetDurationSec);
    }
    if (state.summary?.brandId) {
      setSelectedBrandId(state.summary.brandId);
    }
  }, [state.activeProjectId]);

  const selectedBrand: BrandSummary | undefined = state.brands.find(
    (b) => b.id === selectedBrandId,
  );
  const inferredKind: ProjectKind = selectedBrand?.kind ?? state.brief?.kind ?? 'product';
  const attachments: ProjectAttachment[] = state.brief?.attachments ?? [];
  const isCustomDuration = !PRESET_DURATIONS.includes(durationSec as (typeof PRESET_DURATIONS)[number]);

  const ensureProjectId = async (): Promise<string> => {
    if (state.activeProjectId) return state.activeProjectId;
    const id = await createProject({
      title: deriveProjectTitle(text, selectedBrand?.name),
      brandId: selectedBrand?.id,
      brand: selectedBrand?.name,
      brief: {
        kind: inferredKind,
        text: text.trim(),
        targetDurationSec: durationSec,
        formatTags: selectedTags,
      },
    });
    await openProject(id);
    return id;
  };

  const toggleTag = (chip: string) => {
    setSelectedTags((prev) =>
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

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAttachDrawerOpen(false);
    setUploading(true);
    try {
      const projectId = await ensureProjectId();
      for (const file of Array.from(files)) {
        const role: AttachmentRole = file.type.startsWith('video/')
          ? 'delivered_clip'
          : file.type === 'application/pdf'
            ? 'brand_guideline'
            : 'reference';
        await uploadAttachment(file, { role, projectIdOverride: projectId });
      }
      toast.success(files.length === 1 ? 'Referencia añadida' : `${files.length} archivos añadidos`);
    } catch (err) {
      toast.error('No se pudo subir el archivo', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = linkUrl.trim();
    if (!trimmed) return;
    setUploading(true);
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const projectId = await ensureProjectId();
      await addLinkAttachment(
        {
          url: normalized,
          label: linkLabel.trim() || 'Reel de referencia',
          role: 'reference',
        },
        projectId,
      );
      setLinkUrl('');
      setLinkLabel('');
      setAttachDrawerOpen(false);
      toast.success('Referencia añadida');
    } catch (err) {
      toast.error('URL inválida', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveAttachment = async (attId: string) => {
    try {
      await deleteAttachment(attId);
    } catch (err) {
      toast.error('No se pudo eliminar', err instanceof Error ? err.message : undefined);
    }
  };

  const handleGenerate = async () => {
    if (!text.trim() && attachments.length === 0) return;
    setGenerating(true);
    try {
      const title = state.summary?.title || deriveProjectTitle(text, selectedBrand?.name);
      const projectId = await ensureProjectId();
      await api.updateProject(projectId, {
        brandId: selectedBrand?.id ?? null,
        brand: selectedBrand?.name,
      });
      await updateBrief(
        {
          kind: inferredKind,
          text: text.trim(),
          targetDurationSec: durationSec,
          formatTags: selectedTags,
        },
        projectId,
      );
      await generateScript(false, projectId);
      onScriptReady(title);
    } catch (err) {
      toast.error(
        'No se pudo generar el guión',
        err instanceof Error ? err.message : 'Intenta nuevamente.',
      );
    } finally {
      setGenerating(false);
    }
  };

  const canContinue = (text.trim().length > 0 || attachments.length > 0) && !generating;
  const selectedLogoName = mediaBasename(selectedBrand?.logoPath);
  const selectedLogoUrl = selectedLogoName ? api.getBrandAssetUrl(selectedLogoName) : null;

  const hasScript = state.scenes.length > 0;
  const hasAnyTake = state.scenes.some((s) => s.takes.length > 0);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title={state.summary?.title ?? 'Nuevo proyecto'}
        step={1}
        leftAction="close"
        onLeftAction={onClose}
        onSelectStep={onSelectStep}
        completedSteps={{
          1: hasScript,
          2: hasScript,
          3: hasAnyTake,
        }}
        disabledSteps={{
          2: !hasScript,
          3: !hasScript,
        }}
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*,application/pdf"
        className="hidden"
        onChange={(e) => void handleFilesSelected(e.target.files)}
      />

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 pb-8 pt-4 sm:px-6">
        <h2 className="text-[26px] font-bold leading-tight tracking-tight">
          ¿Qué vamos a grabar?
        </h2>

        {/* Brand Selector Card (Pages 25 & 26 exact) */}
        <section className="flex flex-col gap-3 rounded-[20px] border border-border bg-card p-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {selectedBrand ? (
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border"
                  style={{
                    backgroundColor: selectedLogoUrl
                      ? undefined
                      : selectedBrand.accentColor ?? '#F8C6D4',
                  }}
                >
                  {selectedLogoUrl ? (
                    <img
                      src={selectedLogoUrl}
                      alt={selectedBrand.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-base font-bold text-[#151214]">
                      {selectedBrand.name[0]?.toUpperCase()}
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-muted-foreground">
                  <Tag className="size-4.5" />
                </div>
              )}

              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold leading-tight">
                  {selectedBrand ? selectedBrand.name : 'Sin marca'}
                </div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {selectedBrand
                    ? `${selectedBrand.kind === 'app' ? 'App' : selectedBrand.kind === 'product' ? 'Producto' : 'Otro'}${selectedBrand.category ? ` · ${selectedBrand.category}` : ''}`
                    : 'Opcional · suma sus clips y paleta'}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setBrandDrawerOpen(true)}
              className="h-8 shrink-0 rounded-full bg-secondary px-3.5 text-xs font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
            >
              {selectedBrand ? 'Cambiar' : 'Elegir'}
            </button>
          </div>

          {selectedBrand && (selectedBrand.clipCount > 0 || selectedBrand.colors.length > 0) ? (
            <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
              <div className="flex items-center gap-1.5">
                {selectedBrand.assets.slice(0, 4).map((asset) => {
                  const t = mediaBasename(asset.thumbnailPath);
                  const url = t ? api.getBrandAssetUrl(t) : null;
                  return (
                    <div
                      key={asset.id}
                      className="h-11 w-7 overflow-hidden rounded-lg border border-border bg-secondary"
                    >
                      {url ? (
                        <img src={url} alt={asset.label} className="h-full w-full object-cover" />
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col items-end gap-1">
                {selectedBrand.clipCount > 0 ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--status-ready)]">
                    <Check className="size-3.5" strokeWidth={2.5} />
                    {selectedBrand.clipCount} clips entregados
                  </span>
                ) : null}
                {selectedBrand.colors.length > 0 ? (
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center gap-1">
                      {selectedBrand.colors.slice(0, 4).map((hex) => (
                        <span
                          key={hex}
                          className="h-3 w-3 rounded-full border border-border"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                    <span className="text-[11px] text-muted-foreground">Paleta y fuentes</span>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </section>

        {/* Brief Card */}
        <section className="flex flex-col gap-2 rounded-[20px] border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Brief</span>
            <button
              type="button"
              onClick={handlePaste}
              className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
            >
              Pegar
            </button>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 4000))}
            rows={4}
            placeholder="Describe el producto o app, tono, puntos clave y CTA..."
            className="w-full resize-none bg-transparent leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
          />
          <div className="text-right text-[11px] tabular-nums text-muted-foreground">
            {text.length} / 4000
          </div>
        </section>

        {/* Referencias compact horizontal rail (Pages 25 & 26) */}
        <section className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">Referencias</span>
          <div className="no-scrollbar -mx-1.5 -my-1 flex items-center gap-2 overflow-x-auto px-1.5 py-1">
            <button
              type="button"
              disabled={uploading}
              aria-label="Añadir referencia"
              onClick={() => setAttachDrawerOpen(true)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground active:scale-[0.95] cursor-pointer"
            >
              {uploading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4.5" />
              )}
            </button>

            {attachments.map((item) => (
              <div
                key={item.id}
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground"
              >
                {item.kind === 'link' ? (
                  <Link2 className="size-3.5 text-muted-foreground" />
                ) : (
                  <FileText className="size-3.5 text-muted-foreground" />
                )}
                <span className="max-w-[140px] truncate">{item.label}</span>
                <button
                  type="button"
                  aria-label={`Quitar ${item.label}`}
                  onClick={() => void handleRemoveAttachment(item.id)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Duración objetivo — Una sola (Pages 25, 26, 27 exact!) */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Duración objetivo</span>
            <span className="text-[11px] text-muted-foreground">Una sola</span>
          </div>
          <div className="grid grid-cols-5 gap-1 rounded-2xl border border-border bg-card p-1">
            {PRESET_DURATIONS.map((sec) => {
              const active = durationSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setDurationSec(sec)}
                  className={cn(
                    'h-9 rounded-xl text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'text-foreground/80 hover:text-foreground',
                  )}
                >
                  {sec} s
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setDraftDurationSec(durationSec);
                setDurationDrawerOpen(true);
              }}
              className={cn(
                'inline-flex h-9 items-center justify-center gap-1 rounded-xl text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                isCustomDuration
                  ? 'bg-primary text-primary-foreground'
                  : 'text-foreground/80 hover:text-foreground',
              )}
            >
              {isCustomDuration ? (
                <>
                  <span>{durationSec} s</span>
                  <Pencil className="size-3" />
                </>
              ) : (
                'Otra…'
              )}
            </button>
          </div>
        </section>

        {/* Formato — Varios (Pages 25 & 26 exact!) */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Formato</span>
            <span className="text-[11px] text-muted-foreground">Varios</span>
          </div>
          <div className="no-scrollbar -mx-1.5 -my-1 flex gap-2 overflow-x-auto px-1.5 py-1">
            {FORMAT_STYLES.map((chip) => {
              const active = selectedTags.includes(chip);
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => toggleTag(chip)}
                  className={cn(
                    'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border bg-card text-foreground/85',
                  )}
                >
                  {active ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
                  {chip}
                </button>
              );
            })}
          </div>
        </section>

        {/* Primary CTA (Page 01 single CTA, or Page 51 dual CTA: Usar guión + ✦ Generar guión) */}
        <div className="mt-auto pt-2">
          {state.ideas.some((i) => i.kind === 'script') ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={generating}
                onClick={() => setPickScriptOpen(true)}
                className="inline-flex h-[52px] items-center justify-center rounded-2xl border border-border bg-card text-[15px] font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
              >
                Usar guión
              </button>
              <button
                type="button"
                disabled={!canContinue}
                onClick={() => void handleGenerate()}
                className="inline-flex h-[52px] items-center justify-center gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface text-[15px] font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
              >
                {generating ? (
                  <>
                    <Loader2 className="size-4 animate-spin text-ai" />
                    Generando…
                  </>
                ) : (
                  <>
                    <Sparkles className="size-4 text-ai" weight="fill" />
                    Generar guión
                  </>
                )}
              </button>
            </div>
          ) : (
            <Button size="cta" disabled={!canContinue} onClick={() => void handleGenerate()}>
              {generating ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Generando guión...
                </>
              ) : (
                <>
                  <Sparkles className="size-4" />
                  Generar guión
                </>
              )}
            </Button>
          )}
        </div>
      </main>

      <PickScriptDrawer
        open={pickScriptOpen}
        onOpenChange={setPickScriptOpen}
        scripts={state.ideas.filter((i) => i.kind === 'script')}
        brands={state.brands}
        onPickScript={async (script: Idea) => {
          const projectId = await ensureProjectId();
          await updateBrief(
            {
              text: text.trim(),
              targetDurationSec: durationSec,
              kind: inferredKind,
              formatTags: selectedTags,
            },
            projectId,
          );
          await applyIdeaToProject(script.id, projectId);
          onScriptReady(state.summary?.title ?? script.title);
        }}
      />

      <PickReferenceSetDrawer
        open={pickRefSetOpen}
        onOpenChange={setPickRefSetOpen}
        referenceSets={state.ideas.filter((i) => i.kind === 'reference')}
        onPickReferenceSet={async (refSet: Idea) => {
          const projectId = await ensureProjectId();
          await applyIdeaToProject(refSet.id, projectId);
          toast.success(`Conjunto "${refSet.title}" añadido`);
        }}
      />

      {/* Drawer: Elegir Marca */}
      <Drawer open={brandDrawerOpen} onOpenChange={setBrandDrawerOpen}>
        <DrawerContent>
          <DrawerTitle className="text-center">Marca del proyecto</DrawerTitle>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedBrandId(null);
                setBrandDrawerOpen(false);
              }}
              className={cn(
                'flex items-center justify-between rounded-2xl border px-3.5 py-3 text-left text-sm font-medium cursor-pointer',
                selectedBrandId === null
                  ? 'border-foreground bg-secondary/60'
                  : 'border-border bg-background/50',
              )}
            >
              <span>Sin marca</span>
              {selectedBrandId === null ? <Check className="size-4" /> : null}
            </button>

            {state.brands.map((brand) => {
              const active = selectedBrandId === brand.id;
              return (
                <button
                  key={brand.id}
                  type="button"
                  onClick={() => {
                    setSelectedBrandId(brand.id);
                    setBrandDrawerOpen(false);
                  }}
                  className={cn(
                    'flex items-center justify-between rounded-2xl border px-3.5 py-3 text-left cursor-pointer',
                    active ? 'border-foreground bg-secondary/60' : 'border-border bg-background/50',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-sm font-bold text-[#151214]"
                      style={{ backgroundColor: brand.accentColor ?? '#F8C6D4' }}
                    >
                      {brand.name[0]?.toUpperCase()}
                    </span>
                    <div>
                      <div className="text-sm font-semibold">{brand.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {brand.clipCount} clips · {brand.colors.length} colores
                      </div>
                    </div>
                  </div>
                  {active ? <Check className="size-4" /> : null}
                </button>
              );
            })}
          </div>

          <Button
            variant="secondary"
            onClick={() => {
              setBrandDrawerOpen(false);
              onCreateNewBrand();
            }}
          >
            <Plus className="size-4" />
            Nueva marca
          </Button>
        </DrawerContent>
      </Drawer>

      {/* Drawer: Duración personalizada (Page 27 exact!) */}
      <Drawer open={durationDrawerOpen} onOpenChange={setDurationDrawerOpen}>
        <DrawerContent>
          <DrawerActionHeader
            title="Duración"
            onCancel={() => setDurationDrawerOpen(false)}
            onConfirm={() => {
              setDurationSec(draftDurationSec);
              setDurationDrawerOpen(false);
            }}
          />

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Duración objetivo</span>
              <span className="text-base font-bold tabular-nums">{draftDurationSec} s</span>
            </div>

            {/* Tick ruler slider (5 s -> 180 s) */}
            <div className="relative flex h-13 items-center rounded-2xl border border-border bg-background px-3">
              <div
                aria-hidden
                className="pointer-events-none flex w-full items-center justify-between"
              >
                {Array.from({ length: 23 }).map((_, idx) => (
                  <span
                    key={idx}
                    className={cn(
                      'w-[1.5px] rounded-full bg-muted-foreground/40',
                      idx % 4 === 0 ? 'h-5' : 'h-3',
                    )}
                  />
                ))}
              </div>
              <input
                type="range"
                min={5}
                max={180}
                step={5}
                value={draftDurationSec}
                onChange={(e) => setDraftDurationSec(Number(e.target.value))}
                aria-label="Duración en segundos"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
              {/* Active highlight bar */}
              <div
                aria-hidden
                className="pointer-events-none absolute bottom-0 left-0 top-0 rounded-2xl border-2 border-foreground/85 bg-foreground/[0.06]"
                style={{
                  width: `${Math.max(8, ((draftDurationSec - 5) / 175) * 100)}%`,
                }}
              />
            </div>

            <div className="flex justify-between text-[11px] text-muted-foreground">
              <span>5 s</span>
              <span>1 min</span>
              <span>2 min</span>
              <span>3 min</span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Rápidas</span>
            <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-border bg-background p-1">
              {PRESET_DURATIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setDraftDurationSec(sec)}
                  className={cn(
                    'h-9 rounded-xl text-xs font-semibold transition-colors cursor-pointer',
                    draftDurationSec === sec
                      ? 'bg-primary text-primary-foreground'
                      : 'text-foreground/80',
                  )}
                >
                  {sec} s
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--ai-border)] bg-ai-surface p-3.5 text-xs leading-relaxed text-foreground/90">
            <Sparkles className="mt-0.5 size-4 shrink-0 text-ai" />
            <span>
              Desliza para elegir el tiempo exacto. El guión se ajusta a esta duración, con margen
              de ±3 s.
            </span>
          </div>
        </DrawerContent>
      </Drawer>

      {/* Drawer: Add Reference (no X, swipe down to dismiss) */}
      <Drawer open={attachDrawerOpen} onOpenChange={setAttachDrawerOpen}>
        <DrawerContent>
          <DrawerTitle className="text-center">Añadir referencia</DrawerTitle>

          <Button size="cta" onClick={() => fileInputRef.current?.click()}>
            <Upload className="size-4" />
            Subir video, imagen o PDF
          </Button>

          {state.ideas.some((i) => i.kind === 'reference') ? (
            <Button
              variant="secondary"
              onClick={() => {
                setAttachDrawerOpen(false);
                setPickRefSetOpen(true);
              }}
            >
              <Link2 className="size-4" />
              Traer conjunto de Ideas
            </Button>
          ) : null}

          <form onSubmit={(e) => void handleAddLink(e)} className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-muted-foreground">
              O pega un link de referencia
            </span>
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://instagram.com/reel/..."
              className="h-11 rounded-2xl border border-border bg-background px-3.5 text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <input
              type="text"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="Nombre (ej. Reel de referencia)"
              className="h-11 rounded-2xl border border-border bg-background px-3.5 text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <Button type="submit" variant="secondary" disabled={!linkUrl.trim() || uploading}>
              <Link2 className="size-4" />
              Guardar link
            </Button>
          </form>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
