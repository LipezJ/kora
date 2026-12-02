import type { AttachmentRole, Idea, ProjectKind } from '@kora/shared';
import { CircleNotch as Loader2, Sparkle as Sparkles } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { PickScriptDrawer } from '@/features/ideas/idea-pickers';
import { useStudio } from '@/store/studio-context';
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
  onSelectStep?: (step: 1 | 2 | 3) => void;
  onReturnToEditor?: () => void;
}

export function BriefStep({
  initialBrandId,
  onClose,
  onCreateNewBrand,
  onScriptReady,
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
    applyIdeaToProject,
  } = useStudio();

  const [selectedBrandId, setSelectedBrandId] = useState<string | null>(
    initialBrandId ?? state.summary?.brandId ?? null,
  );
  const [text, setText] = useState(state.brief?.text ?? '');
  const [durationSec, setDurationSec] = useState<number>(state.brief?.targetDurationSec ?? 30);
  const [selectedTags, setSelectedTags] = useState<string[]>(state.brief?.formatTags ?? []);
  const [pickScriptOpen, setPickScriptOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    void refreshBrands();
    void refreshIdeas();
  }, [refreshBrands, refreshIdeas]);

  useEffect(() => {
    if (state.brief) {
      setText(state.brief.text);
      setDurationSec(state.brief.targetDurationSec);
      setSelectedTags(state.brief.formatTags);
    }
    if (state.summary?.brandId) {
      setSelectedBrandId(state.summary.brandId);
    }
  }, [state.activeProjectId]);

  const selectedBrand = state.brands.find((b) => b.id === selectedBrandId);
  const inferredKind: ProjectKind = selectedBrand?.kind ?? state.brief?.kind ?? 'product';
  const attachments = state.brief?.attachments ?? [];
  const referenceSets = state.ideas.filter((i) => i.kind === 'reference');
  const scriptIdeas = state.ideas.filter((i) => i.kind === 'script');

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
    await openProject(id);
    return id;
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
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
      toast.success('Referencia añadida');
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

  const handleGenerate = async () => {
    if (generating) return;
    if (!text.trim() && attachments.length === 0) {
      toast.error('Agrega un brief o una referencia primero');
      return;
    }
    setGenerating(true);
    try {
      const projectId = await ensureProjectId();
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
      onScriptReady(state.summary?.title ?? deriveProjectTitle(text, selectedBrand?.name));
    } catch (err) {
      toast.error('No se pudo generar el guión', err instanceof Error ? err.message : undefined);
    } finally {
      setGenerating(false);
    }
  };

  const canContinue = (text.trim().length > 0 || attachments.length > 0) && !generating;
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

        {/* Primary CTA (single or dual: Usar guión + Generar guión) */}
        <div className="mt-auto pt-2">
          {scriptIdeas.length > 0 ? (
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
