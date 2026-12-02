import type { Idea, IdeaSceneDraft, ProjectAttachment } from '@kora/shared';
import {
  CaretRight,
  FileText,
  Image as ImageIcon,
  LinkSimple,
  Plus,
  Sparkle as Sparkles,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { BriefFormFields } from '@/features/wizard/brief-form-fields';
import { SceneCardList, SceneEditDrawer } from '@/features/wizard/script-scene-editor';
import { useStudio } from '@/store/studio-context';

const STICKY_COLORS = ['#D9D2FF', '#F8C6D4', '#FCE588', '#B8EED0'] as const;

/* -------------------------------------------------------------------------- */
/* 1. IdeaBriefForm (composes shared BriefFormFields)                         */
/* -------------------------------------------------------------------------- */

export interface IdeaBriefFormProps {
  initialIdea?: Idea;
  onClose: () => void;
  onSaved: (idea: Idea) => void;
}

export function IdeaBriefForm({ initialIdea, onClose, onSaved }: IdeaBriefFormProps) {
  const {
    state,
    api,
    createIdea,
    updateIdea,
    addIdeaLinkItem,
    uploadIdeaItem,
    deleteIdeaItem,
  } = useStudio();
  const [currentIdea, setCurrentIdea] = useState<Idea | null>(initialIdea ?? null);
  const [brandId, setBrandId] = useState<string | null>(initialIdea?.brandId ?? null);
  const [text, setText] = useState(initialIdea?.text ?? '');
  const [durationSec, setDurationSec] = useState<number>(initialIdea?.targetDurationSec ?? 30);
  const [formatTags, setFormatTags] = useState<string[]>(initialIdea?.formatTags ?? ['Review']);
  const [referenceIds, setReferenceIds] = useState<string[]>(initialIdea?.referenceIds ?? []);
  const [attachments, setAttachments] = useState<ProjectAttachment[]>(
    initialIdea?.attachments ?? [],
  );
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const referenceSets = state.ideas.filter((i) => i.kind === 'reference');
  const linkedSets = referenceIds
    .map((id) => referenceSets.find((r) => r.id === id))
    .filter((r): r is Idea => Boolean(r));

  const ensureBriefIdea = async (): Promise<Idea> => {
    if (currentIdea) return currentIdea;
    const cleanText = text.trim();
    const derivedTitle = cleanText.split(/[.!\n]/)[0]?.trim().slice(0, 48) || 'Brief sin título';
    const created = await createIdea({
      kind: 'brief',
      title: derivedTitle,
      brandId: brandId ?? undefined,
      text: cleanText,
      targetDurationSec: durationSec,
      formatTags,
      referenceIds,
    });
    setCurrentIdea(created);
    return created;
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const target = await ensureBriefIdea();
      let latest = target;
      for (const file of Array.from(files)) {
        latest = await uploadIdeaItem(target.id, file);
      }
      setCurrentIdea(latest);
      setAttachments(latest.attachments);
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
      const target = await ensureBriefIdea();
      const updated = await addIdeaLinkItem(target.id, input);
      setCurrentIdea(updated);
      setAttachments(updated.attachments);
      toast.success('Link añadido');
    } catch (err) {
      toast.error('No se pudo agregar el link', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveAttachment = async (attId: string) => {
    if (!currentIdea) {
      setAttachments((prev) => prev.filter((a) => a.id !== attId));
      return;
    }
    const updated = await deleteIdeaItem(currentIdea.id, attId);
    setCurrentIdea(updated);
    setAttachments(updated.attachments);
  };

  const handleSave = async () => {
    const cleanText = text.trim();
    if (!cleanText || saving) return;
    setSaving(true);
    try {
      const derivedTitle = cleanText.split(/[.!\n]/)[0]?.trim().slice(0, 48) || 'Brief sin título';
      const saved = currentIdea
        ? await updateIdea(currentIdea.id, {
            title: derivedTitle,
            brandId: brandId ?? undefined,
            text: cleanText,
            targetDurationSec: durationSec,
            formatTags,
            referenceIds,
          })
        : await createIdea({
            kind: 'brief',
            title: derivedTitle,
            brandId: brandId ?? undefined,
            text: cleanText,
            targetDurationSec: durationSec,
            formatTags,
            referenceIds,
            attachments,
          });
      toast.success(initialIdea ? 'Brief actualizado' : 'Brief guardado en Ideas');
      onSaved(saved);
    } catch (err) {
      toast.error('No se pudo guardar el brief', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[45] overflow-y-auto overscroll-contain bg-background">
      <div className="flex min-h-full flex-col">
        <header className="sticky top-0 z-30 border-b border-border bg-background/94 backdrop-blur-md pt-[env(safe-area-inset-top,0px)]">
          <div className="mx-auto flex h-13 w-full max-w-3xl items-center justify-between px-4 sm:px-6">
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.92] cursor-pointer"
            >
              <X className="size-5" />
            </button>
            <h1 className="text-[15px] font-semibold tracking-tight">
              {initialIdea ? 'Editar brief' : 'Nuevo brief'}
            </h1>
            <span className="w-9" />
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 pb-[max(2rem,env(safe-area-inset-bottom,0px))] pt-4 sm:px-6">
          <h2 className="text-[26px] font-bold leading-tight tracking-tight">
            ¿Qué vamos a grabar?
          </h2>

          <BriefFormFields
            brands={state.brands}
            selectedBrandId={brandId}
            onSelectBrandId={setBrandId}
            getBrandAssetUrl={(f) => api.getBrandAssetUrl(f)}
            text={text}
            onChangeText={setText}
            attachments={attachments}
            onUploadFiles={handleUploadFiles}
            onAddLink={handleAddLink}
            onRemoveAttachment={handleRemoveAttachment}
            uploading={uploading}
            referenceSets={referenceSets}
            linkedReferenceSets={linkedSets}
            onPickReferenceSet={(set) => {
              setReferenceIds((prev) => (prev.includes(set.id) ? prev : [...prev, set.id]));
            }}
            onRemoveReferenceSet={(setId) => {
              setReferenceIds((prev) => prev.filter((id) => id !== setId));
            }}
            durationSec={durationSec}
            onChangeDurationSec={setDurationSec}
            selectedTags={formatTags}
            onToggleTag={(tag) =>
              setFormatTags((prev) =>
                prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
              )
            }
          />

          <div className="mt-auto pt-4">
            <button
              type="button"
              disabled={!text.trim() || saving}
              onClick={() => void handleSave()}
              className="inline-flex h-[54px] w-full items-center justify-center rounded-2xl bg-primary text-[15.5px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
            >
              {saving ? 'Guardando…' : 'Guardar en Ideas'}
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. IdeaScriptForm (composes shared SceneCardList + SceneEditDrawer)        */
/* -------------------------------------------------------------------------- */

export interface IdeaScriptFormProps {
  initialIdea?: Idea;
  linkedBrief?: Idea;
  onClose: () => void;
  onSaved: (idea: Idea) => void;
}

export function IdeaScriptForm({
  initialIdea,
  linkedBrief,
  onClose,
  onSaved,
}: IdeaScriptFormProps) {
  const { state, createIdea, updateIdea } = useStudio();
  const resolvedBrief =
    linkedBrief ??
    (initialIdea?.briefId
      ? state.ideas.find((i) => i.id === initialIdea.briefId)
      : undefined);

  const [title, setTitle] = useState(
    initialIdea?.title ?? resolvedBrief?.title ?? 'Nuevo guión',
  );
  const [scenes, setScenes] = useState<IdeaSceneDraft[]>(
    initialIdea?.scenes && initialIdea.scenes.length > 0
      ? initialIdea.scenes
      : [
          {
            title: 'Hook',
            spokenText: resolvedBrief?.text
              ? resolvedBrief.text.split(/[.!\n]/)[0]?.trim() || ''
              : '',
            recordingHint: 'Plano medio, mirada a cámara.',
            targetDurationSec: 3,
            requiresRecording: true,
          },
        ],
  );
  const [drawerMode, setDrawerMode] = useState<null | 'edit' | 'create'>(null);
  const [editIdx, setEditIdx] = useState<number>(0);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSpoken, setDraftSpoken] = useState('');
  const [draftHint, setDraftHint] = useState('');
  const [draftDur, setDraftDur] = useState(5);
  const [saving, setSaving] = useState(false);

  const totalSec = Math.round(scenes.reduce((acc, s) => acc + s.targetDurationSec, 0));

  const openSceneDrawer = (idx: number) => {
    const sc = scenes[idx];
    if (!sc) return;
    setDrawerMode('edit');
    setEditIdx(idx);
    setDraftTitle(sc.title);
    setDraftSpoken(sc.spokenText);
    setDraftHint(sc.recordingHint);
    setDraftDur(Math.round(sc.targetDurationSec));
  };

  const openCreateScene = () => {
    setDrawerMode('create');
    setEditIdx(scenes.length);
    setDraftTitle(`Escena ${scenes.length + 1}`);
    setDraftSpoken('');
    setDraftHint('');
    setDraftDur(5);
  };

  const handleConfirmScene = () => {
    const nextScene: IdeaSceneDraft = {
      title: draftTitle.trim() || `Escena ${editIdx + 1}`,
      spokenText: draftSpoken.trim(),
      recordingHint: draftHint.trim(),
      targetDurationSec: Math.max(1, draftDur),
      requiresRecording: true,
    };
    if (drawerMode === 'create') {
      setScenes((prev) => [...prev, nextScene]);
    } else {
      setScenes((prev) => prev.map((s, i) => (i === editIdx ? nextScene : s)));
    }
    setDrawerMode(null);
  };

  const handleSave = async () => {
    if (scenes.length === 0 || saving) return;
    setSaving(true);
    try {
      const color =
        initialIdea?.noteColor ?? STICKY_COLORS[state.ideas.length % STICKY_COLORS.length];
      const saved = initialIdea
        ? await updateIdea(initialIdea.id, {
            title: title.trim() || 'Guión sin título',
            brandId: resolvedBrief?.brandId ?? initialIdea.brandId,
            briefId: resolvedBrief?.id ?? initialIdea.briefId,
            scenes,
          })
        : await createIdea({
            kind: 'script',
            title: title.trim() || 'Guión sin título',
            brandId: resolvedBrief?.brandId,
            briefId: resolvedBrief?.id,
            noteColor: color,
            scenes,
          });
      toast.success(initialIdea ? 'Guión actualizado' : 'Guión guardado en Ideas');
      onSaved(saved);
    } catch (err) {
      toast.error('No se pudo guardar el guión', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[45] overflow-y-auto overscroll-contain bg-background">
      <div className="flex min-h-full flex-col">
        <header className="sticky top-0 z-30 border-b border-border bg-background/94 backdrop-blur-md pt-[env(safe-area-inset-top,0px)]">
          <div className="mx-auto flex h-13 w-full max-w-3xl items-center justify-between px-4 sm:px-6">
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.92] cursor-pointer"
            >
              <X className="size-5" />
            </button>
            <h1 className="text-[15px] font-semibold tracking-tight">
              {initialIdea ? 'Editar guión' : 'Nuevo guión'}
            </h1>
            <span className="w-9" />
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3.5 px-4 pb-28 pt-3 sm:px-6">
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#d8d0ff]">
              <Sparkles className="size-3.5 text-ai" weight="fill" />
              <span>
                {scenes.length} {scenes.length === 1 ? 'escena' : 'escenas'} · {totalSec} s
              </span>
            </div>
          </div>

          {resolvedBrief ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-3.5 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <FileText className="size-4.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-muted-foreground">Brief ligado</div>
                  <div className="truncate text-[14px] font-semibold">{resolvedBrief.title}</div>
                </div>
              </div>
              <CaretRight className="size-4 shrink-0 text-muted-foreground" />
            </div>
          ) : null}

          <div className="rounded-2xl border border-border bg-card px-4 py-3">
            <label className="block text-[11px] font-medium text-muted-foreground">
              Nombre del guión
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Review en 3 pasos"
              className="mt-1 w-full bg-transparent text-[16px] font-semibold text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          <SceneCardList
            scenes={scenes}
            onEditScene={openSceneDrawer}
            onAddScene={openCreateScene}
          />
        </main>

        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur-lg pb-[max(0.85rem,env(safe-area-inset-bottom,0px))] pt-3">
          <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
            <button
              type="button"
              disabled={saving || scenes.length === 0}
              onClick={() => void handleSave()}
              className="inline-flex h-[54px] w-full items-center justify-center rounded-2xl bg-primary text-[15.5px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
            >
              {saving ? 'Guardando…' : 'Guardar en Ideas'}
            </button>
          </div>
        </div>

        <SceneEditDrawer
          open={drawerMode !== null}
          mode={drawerMode ?? 'edit'}
          sceneIndex={editIdx}
          title={draftTitle}
          spokenText={draftSpoken}
          recordingHint={draftHint}
          durationSec={draftDur}
          onChangeTitle={setDraftTitle}
          onChangeSpokenText={setDraftSpoken}
          onChangeRecordingHint={setDraftHint}
          onChangeDurationSec={setDraftDur}
          onCancel={() => setDrawerMode(null)}
          onConfirm={handleConfirmScene}
        />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. IdeaReferenceSetForm (Page 48 — Nuevo conjunto de referencias)          */
/* -------------------------------------------------------------------------- */

export interface IdeaReferenceSetFormProps {
  initialIdea?: Idea;
  onClose: () => void;
  onSaved: (idea: Idea) => void;
}

export function IdeaReferenceSetForm({
  initialIdea,
  onClose,
  onSaved,
}: IdeaReferenceSetFormProps) {
  const { createIdea, updateIdea, addIdeaLinkItem, uploadIdeaItem, deleteIdeaItem } = useStudio();
  const [title, setTitle] = useState(initialIdea?.title ?? '');
  const [currentIdea, setCurrentIdea] = useState<Idea | null>(initialIdea ?? null);
  const [items, setItems] = useState<ProjectAttachment[]>(initialIdea?.items ?? []);
  const [addDrawerOpen, setAddDrawerOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const ensureIdeaExists = async (): Promise<Idea> => {
    if (currentIdea) return currentIdea;
    const created = await createIdea({
      kind: 'reference',
      title: title.trim() || 'Nuevo conjunto',
    });
    setCurrentIdea(created);
    return created;
  };

  const handleAddLink = async () => {
    const cleanUrl = linkUrl.trim();
    if (!cleanUrl) return;
    setSaving(true);
    try {
      const target = await ensureIdeaExists();
      const updated = await addIdeaLinkItem(target.id, {
        url: cleanUrl,
        label: linkLabel.trim() || cleanUrl,
      });
      setCurrentIdea(updated);
      setItems(updated.items);
      setLinkUrl('');
      setLinkLabel('');
      setAddDrawerOpen(false);
    } catch (err) {
      toast.error('No se pudo agregar el link', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setSaving(true);
    try {
      const target = await ensureIdeaExists();
      let latest = target;
      for (const file of Array.from(files)) {
        latest = await uploadIdeaItem(target.id, file);
      }
      setCurrentIdea(latest);
      setItems(latest.items);
      setAddDrawerOpen(false);
    } catch (err) {
      toast.error('No se pudo subir el archivo', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    if (!currentIdea) {
      setItems((prev) => prev.filter((i) => i.id !== itemId));
      return;
    }
    const updated = await deleteIdeaItem(currentIdea.id, itemId);
    setCurrentIdea(updated);
    setItems(updated.items);
  };

  const handleSave = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle || saving) return;
    setSaving(true);
    try {
      const saved = currentIdea
        ? await updateIdea(currentIdea.id, { title: cleanTitle })
        : await createIdea({ kind: 'reference', title: cleanTitle, items });
      toast.success('Conjunto guardado en Ideas');
      onSaved(saved);
    } catch (err) {
      toast.error('No se pudo guardar el conjunto', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[45] overflow-y-auto overscroll-contain bg-background">
      <div className="flex min-h-full flex-col">
        <header className="sticky top-0 z-30 border-b border-border bg-background/94 backdrop-blur-md pt-[env(safe-area-inset-top,0px)]">
          <div className="mx-auto flex h-13 w-full max-w-3xl items-center justify-between px-4 sm:px-6">
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.92] cursor-pointer"
            >
              <X className="size-5" />
            </button>
            <h1 className="text-[15px] font-semibold tracking-tight">
              {initialIdea ? 'Editar conjunto' : 'Nuevo conjunto'}
            </h1>
            <span className="w-9" />
          </div>
        </header>

        <input
          ref={fileRef}
          type="file"
          multiple
          accept="video/*,image/*,application/pdf"
          className="hidden"
          onChange={(e) => {
            void handleUploadFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 pb-[max(2rem,env(safe-area-inset-bottom,0px))] pt-4 sm:px-6">
          <div className="rounded-2xl border border-border bg-card px-4 py-3.5">
            <label className="block text-[11px] font-medium text-muted-foreground">Nombre</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Inspiración edición"
              className="mt-1 w-full bg-transparent text-[16px] font-medium text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Referencias</span>
              <span className="text-xs text-muted-foreground">Para usar en tus briefs</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-label="Añadir referencia"
                onClick={() => setAddDrawerOpen(true)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-foreground active:scale-[0.94] cursor-pointer"
              >
                <Plus className="size-4.5" />
              </button>

              {items.map((item) => (
                <span
                  key={item.id}
                  className="inline-flex h-11 max-w-full items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-[13.5px] font-medium text-foreground"
                >
                  {item.kind === 'image' ? (
                    <ImageIcon className="size-4 shrink-0 text-muted-foreground" />
                  ) : item.kind === 'pdf' ? (
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <LinkSimple className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate">{item.label}</span>
                  <button
                    type="button"
                    aria-label={`Quitar ${item.label}`}
                    onClick={() => void handleRemoveItem(item.id)}
                    className="shrink-0 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="size-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </section>

          <div className="mt-auto pt-6">
            <button
              type="button"
              disabled={!title.trim() || saving}
              onClick={() => void handleSave()}
              className="inline-flex h-[54px] w-full items-center justify-center rounded-2xl bg-primary text-[15.5px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-45 cursor-pointer"
            >
              {saving ? 'Guardando…' : 'Guardar en Ideas'}
            </button>
          </div>
        </main>

        <Sheet open={addDrawerOpen} onOpenChange={setAddDrawerOpen}>
          <SheetContent side="bottom">
            <SheetTitle className="mb-3 text-base font-bold">Añadir referencia</SheetTitle>
            <div className="flex flex-col gap-3">
              <input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="Pega un link de Reel, TikTok o YouTube..."
                className="h-12 rounded-2xl border border-border bg-background px-4 text-[16px] text-foreground focus:outline-none"
              />
              <input
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder="Etiqueta corta (opcional)"
                className="h-11 rounded-2xl border border-border bg-background px-4 text-[16px] text-foreground focus:outline-none"
              />
              <button
                type="button"
                disabled={!linkUrl.trim() || saving}
                onClick={() => void handleAddLink()}
                className="inline-flex h-12 w-full items-center justify-center rounded-2xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-45 cursor-pointer"
              >
                Añadir link
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-card text-sm font-semibold text-foreground cursor-pointer"
              >
                <UploadSimple className="size-4" />
                Subir imagen, video o PDF
              </button>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </div>
  );
}
