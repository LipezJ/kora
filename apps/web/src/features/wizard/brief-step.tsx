import type { AttachmentRole, Idea, ProjectKind } from '@kora/shared';
import { CircleNotch as Loader2, Sparkle as Sparkles } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toaster';
import { PickScriptDrawer } from '@/features/ideas/idea-pickers';
import { briefDraftKey, clearDraft, hasDraft, useDraft } from '@/lib/use-draft';
import { useStudio } from '@/store/studio-context';
import { AgentLoading } from './agent-loading';
import { BriefFormFields } from './brief-form-fields';

function deriveProjectTitle(text: string, brandName?: string): string {
  if (brandName?.trim()) return `${brandName.trim()} · Video`;
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return 'Nuevo proyecto';
  return clean.slice(0, 36) + (clean.length > 36 ? '…' : '');
}

export interface BriefStepProps {
  initialBrandId?: string;
  onClose: () => void;
  onCreateNewBrand: () => void;
  onScriptReady: (projectTitle: string) => void;
  onStartDraft?: () => void;
  onSelectStep?: (step: 1 | 2 | 3) => void;
  onReturnToEditor?: () => void;
}

export function BriefStep({
  initialBrandId,
  onClose,
  onCreateNewBrand,
  onScriptReady,
  onStartDraft,
  onSelectStep,
  onReturnToEditor,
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
    resumeScriptJob,
    deleteTake,
    applyIdeaToProject,
  } = useStudio();

  // Borradores persistentes: si la pestaña se descarta y recarga, lo no
  // guardado se restaura en vez de perderse. El borrador fresco manda sobre
  // el servidor al cargar; el guardado explícito lo limpia.
  const draftPid = state.activeProjectId ?? 'new';
  const [selectedBrandId, setSelectedBrandId] = useDraft<string | null>(
    briefDraftKey(draftPid, 'brand'),
    initialBrandId ?? state.summary?.brandId ?? null,
  );
  const [text, setText] = useDraft(briefDraftKey(draftPid, 'text'), state.brief?.text ?? '');
  const [durationSec, setDurationSec] = useDraft<number>(
    briefDraftKey(draftPid, 'duration'),
    state.brief?.targetDurationSec ?? 30,
  );
  const [selectedTags, setSelectedTags] = useDraft<string[]>(
    briefDraftKey(draftPid, 'tags'),
    state.brief?.formatTags ?? [],
  );
  const [pickScriptOpen, setPickScriptOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    void refreshBrands();
    void refreshIdeas();
  }, [refreshBrands, refreshIdeas]);

  // Si la pestaña se recargó con un turno en curso (o ya terminado pero sin
  // aplicar), reanuda la espera en vez de dejar el brief colgado sin guion.
  useEffect(() => {
    if (!state.activeProjectId || state.scenes.length > 0) return;
    let cancelled = false;
    setGenerating(true);
    void resumeScriptJob()
      .then((r) => {
        if (cancelled || r !== 'resumed') return;
        onScriptReady(state.summary?.title ?? 'Proyecto');
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'No se pudo reanudar el guión',
            err instanceof Error ? err.message : undefined,
          );
        }
      })
      .finally(() => {
        if (!cancelled) setGenerating(false);
      });
    return () => {
      cancelled = true;
    };
    // Solo al montar / cambiar de proyecto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.activeProjectId]);

  useEffect(() => {
    // Sincroniza desde el servidor solo cuando NO hay borrador local fresco
    // (el borrador, escrito en cada tecla, siempre es más nuevo).
    const pid = state.activeProjectId ?? 'new';
    if (state.brief) {
      if (!hasDraft(briefDraftKey(pid, 'text'))) setText(state.brief.text);
      if (!hasDraft(briefDraftKey(pid, 'duration'))) setDurationSec(state.brief.targetDurationSec);
      if (!hasDraft(briefDraftKey(pid, 'tags'))) setSelectedTags(state.brief.formatTags);
    }
    if (state.summary?.brandId && !hasDraft(briefDraftKey(pid, 'brand'))) {
      setSelectedBrandId(state.summary.brandId);
    }
  }, [state.activeProjectId]);

  const selectedBrand = state.brands.find((b) => b.id === selectedBrandId);
  const inferredKind: ProjectKind = selectedBrand?.kind ?? state.brief?.kind ?? 'product';
  const attachments = state.brief?.attachments ?? [];
  const referenceSets = state.ideas.filter((i) => i.kind === 'reference');
  const scriptIdeas = state.ideas.filter((i) => i.kind === 'script');

  const clearBriefDrafts = (pid: string) => {
    clearDraft(briefDraftKey(pid, 'text'));
    clearDraft(briefDraftKey(pid, 'duration'));
    clearDraft(briefDraftKey(pid, 'tags'));
    clearDraft(briefDraftKey(pid, 'brand'));
  };

  const ensureProjectId = async (): Promise<string> => {
    if (state.activeProjectId) return state.activeProjectId;
    const title = deriveProjectTitle(text, selectedBrand?.name);
    const id = await createProject({
      title,
      brandId: selectedBrand?.id,
      brand: selectedBrand?.name,
      brief: {
        kind: inferredKind,
        text: text.trim(),
        targetDurationSec: durationSec,
        formatTags: selectedTags,
      },
    });
    // El brief quedó guardado en el servidor: los borradores 'new' ya sobran.
    clearBriefDrafts('new');
    await openProject(id);
    return id;
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const handleFilesSelected = async (files: FileList | null, roleOverride?: AttachmentRole) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const projectId = await ensureProjectId();
      for (const file of Array.from(files)) {
        const role: AttachmentRole =
          roleOverride ??
          (file.type.startsWith('video/')
            ? 'delivered_clip'
            : file.type === 'application/pdf'
              ? 'brand_guideline'
              : 'reference');
        await uploadAttachment(file, { role, projectIdOverride: projectId });
      }
      toast.success(roleOverride === 'product_asset' ? 'Recurso de producto añadido' : 'Referencia añadida');
    } catch (err) {
      toast.error('No se pudo subir el archivo', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  const handleAddLink = async (input: { url: string; label: string }) => {
    setUploading(true);
    try {
      const projectId = await ensureProjectId();
      await addLinkAttachment(
        { url: input.url, label: input.label, role: 'reference' },
        projectId,
      );
      toast.success('Link añadido');
    } catch (err) {
      toast.error('No se pudo guardar el link', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  const takesCount = state.scenes.reduce((n, s) => n + s.takes.length, 0);
  const hasVideoDraft =
    state.summary?.status === 'editing' || state.summary?.status === 'exported';

  const persistBrief = async (projectId: string) => {
    await updateBrief(
      {
        kind: inferredKind,
        text: text.trim(),
        targetDurationSec: durationSec,
        formatTags: selectedTags,
      },
      projectId,
    );
  };

  const discardAllTakes = async () => {
    for (const s of state.scenes) {
      for (const t of s.takes) {
        await deleteTake(s.id, t.id);
      }
    }
  };

  const runScriptFlow = async (projectId: string) => {
    await persistBrief(projectId);
    await generateScript(false, projectId);
    // Guion generado con este brief: el servidor manda, se limpia el borrador.
    clearBriefDrafts(projectId);
    onScriptReady(state.summary?.title ?? deriveProjectTitle(text, selectedBrand?.name));
  };

  const handleGenerate = async () => {
    if (generating) return;
    if (!text.trim() && attachments.length === 0) {
      toast.error('Agrega un brief o una referencia primero');
      return;
    }
    // Regenerar el guion invalida las tomas grabadas: pedir confirmación.
    if (takesCount > 0) {
      setConfirmOpen(true);
      return;
    }
    setGenerating(true);
    try {
      const projectId = await ensureProjectId();
      await runScriptFlow(projectId);
    } catch (err) {
      toast.error('No se pudo generar el guión', err instanceof Error ? err.message : undefined);
    } finally {
      setGenerating(false);
    }
  };

  const handleConfirmDiscard = async () => {
    setConfirmOpen(false);
    if (generating) return;
    setGenerating(true);
    try {
      const projectId = await ensureProjectId();
      await discardAllTakes();
      await runScriptFlow(projectId);
      toast.info('Tomas anteriores descartadas');
    } catch (err) {
      toast.error('No se pudo generar el guión', err instanceof Error ? err.message : undefined);
    } finally {
      setGenerating(false);
    }
  };

  // Con borrador existente la acción principal es rehacer el video con lo
  // ya grabado, no volver al guion.
  const handleRegenerateVideo = async () => {
    if (generating) return;
    if (!text.trim() && attachments.length === 0) {
      toast.error('Agrega un brief o una referencia primero');
      return;
    }
    setGenerating(true);
    try {
      const projectId = await ensureProjectId();
      await persistBrief(projectId);
      clearBriefDrafts(projectId);
      onStartDraft?.();
    } catch (err) {
      toast.error('No se pudo regenerar el video', err instanceof Error ? err.message : undefined);
    } finally {
      setGenerating(false);
    }
  };

  const canContinue = (text.trim().length > 0 || attachments.length > 0) && !generating;
  const hasScript = state.scenes.length > 0;
  const hasAnyTake = state.scenes.some((s) => s.takes.length > 0);
  // Acción principal según etapa: con borrador se regenera el video (con lo
  // grabado), con guion se regenera el guion, si no hay nada se genera.
  const primaryAction = hasVideoDraft ? handleRegenerateVideo : handleGenerate;
  const primaryLabel = hasVideoDraft
    ? 'Regenerar video'
    : hasScript
      ? 'Regenerar guion'
      : 'Generar guion';
  const primaryBusyLabel = hasVideoDraft ? 'Regenerando video…' : 'Generando guión...';

  if (generating) {
    const runningJob = Object.values(state.jobs).find((j) => j.status === 'running');
    const stageLabel =
      runningJob?.result && typeof runningJob.result === 'object'
        ? ((runningJob.result as { stage?: unknown }).stage as string | undefined)
        : undefined;
    return (
      <div className="flex min-h-dvh flex-col bg-background">
        <WizardHeader
          title={state.summary?.title ?? 'Nuevo proyecto'}
          step={1}
          leftAction="close"
          onLeftAction={onClose}
          onSelectStep={onSelectStep}
          returnToEditor={onReturnToEditor}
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
        <AgentLoading
          variant="guion"
          progressPct={runningJob?.progressPct}
          stageLabel={stageLabel}
          onCancel={onClose}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title={state.summary?.title ?? 'Nuevo proyecto'}
        step={1}
        leftAction="close"
        onLeftAction={onClose}
        onSelectStep={onSelectStep}
        returnToEditor={onReturnToEditor}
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

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 pb-8 pt-4 sm:px-6">
        <h2 className="text-[26px] font-bold leading-tight tracking-tight">
          ¿Qué vamos a grabar?
        </h2>

        <BriefFormFields
          brands={state.brands}
          selectedBrandId={selectedBrandId}
          onSelectBrandId={setSelectedBrandId}
          getBrandAssetUrl={(f) => api.getBrandAssetUrl(f)}
          getMediaUrl={(f) => (state.activeProjectId ? api.getMediaUrl(state.activeProjectId, f) : '')}
          onCreateNewBrand={onCreateNewBrand}
          text={text}
          onChangeText={setText}
          attachments={attachments}
          onUploadFiles={handleFilesSelected}
          onAddLink={handleAddLink}
          onRemoveAttachment={async (attId) => {
            await deleteAttachment(attId);
          }}
          uploading={uploading}
          referenceSets={referenceSets}
          onPickReferenceSet={async (refSet: Idea) => {
            const projectId = await ensureProjectId();
            await applyIdeaToProject(refSet.id, projectId);
            toast.success(`Conjunto "${refSet.title}" añadido`);
          }}
          durationSec={durationSec}
          onChangeDurationSec={setDurationSec}
          selectedTags={selectedTags}
          onToggleTag={toggleTag}
        />

        {/* Primary CTA según etapa: video > guion > generar */}
        <div className="mt-auto pt-2">
          {scriptIdeas.length > 0 && !hasVideoDraft ? (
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
                onClick={() => void primaryAction()}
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
                    {primaryLabel}
                  </>
                )}
              </button>
            </div>
          ) : (
            <Button size="cta" disabled={!canContinue} onClick={() => void primaryAction()}>
              {generating ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {primaryBusyLabel}
                </>
              ) : (
                <>
                  <Sparkles className="size-4" />
                  {primaryLabel}
                </>
              )}
            </Button>
          )}
          {hasVideoDraft && !generating ? (
            <button
              type="button"
              onClick={() => {
                if (takesCount > 0) setConfirmOpen(true);
                else void handleGenerate();
              }}
              className="mx-auto mt-2.5 block text-[13px] font-medium text-muted-foreground underline-offset-4 hover:underline cursor-pointer"
            >
              o rehacer el guion desde cero
            </button>
          ) : null}
        </div>
      </main>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent showClose={false} className="max-w-sm">
          <DialogTitle>¿Regenerar el guion?</DialogTitle>
          <DialogDescription>
            Se descartarán las {takesCount} {takesCount === 1 ? 'toma grabada' : 'tomas grabadas'} y
            el borrador actual. Los clips entregados se conservan.
          </DialogDescription>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmOpen(false)}
              className="inline-flex h-11 items-center justify-center rounded-2xl border border-border bg-card text-sm font-semibold text-foreground cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmDiscard()}
              className="inline-flex h-11 items-center justify-center rounded-2xl bg-primary px-4 text-sm font-semibold text-primary-foreground cursor-pointer"
            >
              Sí, regenerar
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <PickScriptDrawer
        open={pickScriptOpen}
        onOpenChange={setPickScriptOpen}
        scripts={scriptIdeas}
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
    </div>
  );
}
