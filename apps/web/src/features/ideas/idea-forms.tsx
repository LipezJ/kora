import type { BrandSummary, Idea, IdeaSceneDraft, ProjectAttachment } from '@kora/shared';
import {
  CaretRight,
  Check,
  FileText,
  Image as ImageIcon,
  LinkSimple,
  PencilSimple,
  Plus,
  Sparkle as Sparkles,
  Tag,
  UploadSimple,
  VideoCamera,
  X,
} from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { DrawerActionHeader } from '@/components/ui/drawer';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { getSceneNoteStyle } from '@/features/wizard/script-step';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';
import { PickReferenceSetDrawer } from './idea-pickers';

const FORMAT_TAGS = [
  { id: 'review', label: 'Review' },
  { id: 'demo', label: 'Demo' },
  { id: 'talking_head', label: 'Talking head' },
  { id: 'tutorial', label: 'Tutorial' },
  { id: 'unboxing', label: 'Unboxing' },
  { id: 'storytelling', label: 'Storytelling' },
] as const;

const DURATION_PRESETS = [15, 30, 60, 90] as const;
const SCENE_DURATIONS = [3, 5, 8, 10] as const;
const STICKY_COLORS = ['#D9D2FF', '#F8C6D4', '#FCE588', '#B8EED0'] as const;

/* -------------------------------------------------------------------------- */
/* 1. IdeaBriefForm (Page 42 — recycles Brief form)                           */
/* -------------------------------------------------------------------------- */

export interface IdeaBriefFormProps {
  initialIdea?: Idea;
  onClose: () => void;
  onSaved: (idea: Idea) => void;
}

export function IdeaBriefForm({ initialIdea, onClose, onSaved }: IdeaBriefFormProps) {
  const {
    state,
    createIdea,
    updateIdea,
    addIdeaLinkItem,
    uploadIdeaItem,
    deleteIdeaItem,
  } = useStudio();
  const [currentIdea, setCurrentIdea] = useState<Idea | null>(initialIdea ?? null);
  const [brandId, setBrandId] = useState<string | undefined>(initialIdea?.brandId);
  const [text, setText] = useState(initialIdea?.text ?? '');
  const [durationSec, setDurationSec] = useState<number>(initialIdea?.targetDurationSec ?? 30);
  const [formatTags, setFormatTags] = useState<string[]>(initialIdea?.formatTags ?? ['review']);
  const [referenceIds, setReferenceIds] = useState<string[]>(initialIdea?.referenceIds ?? []);
  const [attachments, setAttachments] = useState<ProjectAttachment[]>(
    initialIdea?.attachments ?? [],
  );
  const [brandDrawerOpen, setBrandDrawerOpen] = useState(false);
  const [addRefDrawerOpen, setAddRefDrawerOpen] = useState(false);
  const [refPickerOpen, setRefPickerOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const selectedBrand: BrandSummary | undefined = state.brands.find((b) => b.id === brandId);
  const referenceSets = state.ideas.filter((i) => i.kind === 'reference');
  const linkedSets = referenceIds
    .map((id) => referenceSets.find((r) => r.id === id))
    .filter((r): r is Idea => Boolean(r));
  const linkedItems = linkedSets.flatMap((set) => set.items);

  const ensureBriefIdea = async (): Promise<Idea> => {
    if (currentIdea) return currentIdea;
    const cleanText = text.trim();
    const derivedTitle = cleanText.split(/[.!\n]/)[0]?.trim().slice(0, 48) || 'Brief sin título';
    const created = await createIdea({
      kind: 'brief',
      title: derivedTitle,
      brandId,
      text: cleanText,
      targetDurationSec: durationSec,
      formatTags,
      referenceIds,
    });
    setCurrentIdea(created);
    return created;
  };

  const handleAddDirectLink = async () => {
    const cleanUrl = linkUrl.trim();
    if (!cleanUrl) return;
    setSaving(true);
    try {
      const target = await ensureBriefIdea();
      const updated = await addIdeaLinkItem(target.id, {
        url: cleanUrl,
        label: linkLabel.trim() || cleanUrl,
      });
      setCurrentIdea(updated);
      setAttachments(updated.attachments);
      setLinkUrl('');
      setLinkLabel('');
      setAddRefDrawerOpen(false);
    } catch (err) {
      toast.error('No se pudo agregar el link', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleUploadDirectFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setSaving(true);
    try {
      const target = await ensureBriefIdea();
      let latest = target;
      for (const file of Array.from(files)) {
        latest = await uploadIdeaItem(target.id, file);
      }
      setCurrentIdea(latest);
      setAttachments(latest.attachments);
      setAddRefDrawerOpen(false);
    } catch (err) {
      toast.error('No se pudo subir el archivo', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveDirectAttachment = async (attId: string) => {
    if (!currentIdea) {
      setAttachments((prev) => prev.filter((a) => a.id !== attId));
      return;
    }
    const updated = await deleteIdeaItem(currentIdea.id, attId);
    setCurrentIdea(updated);
    setAttachments(updated.attachments);
  };

  const handlePaste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) setText((prev) => (prev ? `${prev}\n${clip}` : clip));
    } catch {
      toast.info('Pega directamente en el campo');
    }
  };

  const toggleTag = (id: string) => {
    setFormatTags((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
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
            brandId,
            text: cleanText,
            targetDurationSec: durationSec,
            formatTags,
            referenceIds,
          })
        : await createIdea({
            kind: 'brief',
            title: derivedTitle,
            brandId,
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

        {/* Brand Selector Card */}
        <section className="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-card p-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary"
              style={{
                backgroundColor: selectedBrand ? selectedBrand.accentColor ?? '#F8C6D4' : undefined,
              }}
            >
              {selectedBrand ? (
                <span className="text-base font-bold text-[#151214]">
                  {selectedBrand.name[0]?.toUpperCase()}
                </span>
              ) : (
                <Tag className="size-5 text-muted-foreground" />
              )}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold">
                {selectedBrand ? selectedBrand.name : 'Sin marca'}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {selectedBrand
                  ? `${selectedBrand.clipCount} clips · paleta y fuentes`
                  : 'Opcional · suma sus clips y paleta'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBrandDrawerOpen(true)}
            className="h-9 shrink-0 rounded-full bg-secondary px-4 text-xs font-semibold text-foreground active:scale-[0.95] cursor-pointer"
          >
            {selectedBrand ? 'Cambiar' : 'Elegir'}
          </button>
        </section>

        {/* Brief Textarea */}
        <section className="flex flex-col gap-2.5 rounded-[22px] border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Brief</span>
            <button
              type="button"
              onClick={() => void handlePaste()}
              className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-foreground active:scale-[0.95] cursor-pointer"
            >
              Pegar
            </button>
          </div>
          <textarea
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Describe el producto, tono, puntos clave y CTA..."
            className="w-full resize-none bg-transparent text-[16px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </section>

        {/* Reference Sets Rail (Page 42 exact) */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">Referencias</span>
            {linkedSets.length > 0 ? (
              <span className="truncate text-xs text-muted-foreground">
                Conjunto · {linkedSets.map((s) => s.title).join(', ')}
              </span>
            ) : null}
          </div>
          <div className="no-scrollbar -mx-1.5 -my-1 flex items-center gap-2 overflow-x-auto px-1.5 py-1">
            <button
              type="button"
              aria-label="Añadir referencia"
              onClick={() => setAddRefDrawerOpen(true)}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground active:scale-[0.94] cursor-pointer"
            >
              <Plus className="size-4.5" />
            </button>

            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground"
              >
                {att.kind === 'pdf' ? (
                  <FileText className="size-3.5 text-muted-foreground" />
                ) : att.kind === 'image' ? (
                  <ImageIcon className="size-3.5 text-muted-foreground" />
                ) : (
                  <LinkSimple className="size-3.5 text-muted-foreground" />
                )}
                <span className="max-w-[160px] truncate">{att.label}</span>
                <button
                  type="button"
                  aria-label={`Quitar ${att.label}`}
                  onClick={() => void handleRemoveDirectAttachment(att.id)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              </span>
            ))}

            {linkedSets.map((set) => (
              <span
                key={set.id}
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground"
              >
                <LinkSimple className="size-3.5 text-muted-foreground" />
                <span className="max-w-[160px] truncate">{set.title}</span>
                <button
                  type="button"
                  aria-label={`Quitar ${set.title}`}
                  onClick={() => setReferenceIds((prev) => prev.filter((id) => id !== set.id))}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              </span>
            ))}

            {linkedItems.slice(0, 3).map((item) => (
              <span
                key={item.id}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-secondary/50 px-3 text-xs text-muted-foreground"
              >
                {item.kind === 'pdf' ? (
                  <FileText className="size-3.5" />
                ) : (
                  <LinkSimple className="size-3.5" />
                )}
                <span className="max-w-[140px] truncate">{item.label}</span>
              </span>
            ))}
          </div>
        </section>

        {/* Duration */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Duración objetivo</span>
            <span className="text-xs text-muted-foreground">Una sola</span>
          </div>
          <SegmentedControl
            value={String(durationSec)}
            onValueChange={(v) => setDurationSec(Number(v) || 30)}
            aria-label="Duración objetivo"
          >
            {DURATION_PRESETS.map((s) => (
              <SegmentedControlItem key={s} value={String(s)}>
                {s} s
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </section>

        {/* Format Tags */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Formato</span>
            <span className="text-xs text-muted-foreground">Varios</span>
          </div>
          <div className="no-scrollbar -mx-1.5 -my-1 flex gap-2 overflow-x-auto px-1.5 py-1">
            {FORMAT_TAGS.map((tag) => {
              const active = formatTags.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => toggleTag(tag.id)}
                  className={cn(
                    'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border bg-card text-foreground/85',
                  )}
                >
                  {active ? <Check className="size-3.5" weight="bold" /> : null}
                  <span>{tag.label}</span>
                </button>
              );
            })}
          </div>
        </section>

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

      {/* Brand Picker Drawer */}
      <Sheet open={brandDrawerOpen} onOpenChange={setBrandDrawerOpen}>
        <SheetContent side="bottom">
          <SheetTitle className="mb-3 text-base font-bold">Elegir marca</SheetTitle>
          <div className="flex max-h-[46dvh] flex-col gap-2 overflow-y-auto">
            <button
              type="button"
              onClick={() => {
                setBrandId(undefined);
                setBrandDrawerOpen(false);
              }}
              className="flex h-12 items-center justify-between rounded-2xl border border-border bg-card px-4 text-sm font-medium cursor-pointer"
            >
              <span>Sin marca</span>
              {!brandId ? <Check className="size-4" /> : null}
            </button>
            {state.brands.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  setBrandId(b.id);
                  setBrandDrawerOpen(false);
                }}
                className="flex h-12 items-center justify-between rounded-2xl border border-border bg-card px-4 text-sm font-medium cursor-pointer"
              >
                <span>{b.name}</span>
                {brandId === b.id ? <Check className="size-4" /> : null}
              </button>
            ))}
          </div>
        </SheetContent>
      </Sheet>

      <input
        ref={fileRef}
        type="file"
        multiple
        accept="video/*,image/*,application/pdf"
        className="hidden"
        onChange={(e) => {
          void handleUploadDirectFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Add Reference Drawer: File, Link, or Reference Set */}
      <Sheet open={addRefDrawerOpen} onOpenChange={setAddRefDrawerOpen}>
        <SheetContent side="bottom">
          <SheetTitle className="mb-3 text-base font-bold">Añadir referencia</SheetTitle>
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-sm font-semibold text-primary-foreground cursor-pointer"
            >
              <UploadSimple className="size-4" />
              Subir video, imagen o PDF
            </button>

            {referenceSets.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setAddRefDrawerOpen(false);
                  setRefPickerOpen(true);
                }}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-card text-sm font-semibold text-foreground cursor-pointer"
              >
                <LinkSimple className="size-4" />
                Elegir conjunto de Ideas
              </button>
            ) : null}

            <input
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="O pega un link de Reel, TikTok o YouTube..."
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
              onClick={() => void handleAddDirectLink()}
              className="inline-flex h-11 w-full items-center justify-center rounded-2xl bg-secondary text-sm font-semibold text-foreground disabled:opacity-45 cursor-pointer"
            >
              Guardar link
            </button>
          </div>
        </SheetContent>
      </Sheet>

      <PickReferenceSetDrawer
        open={refPickerOpen}
        onOpenChange={setRefPickerOpen}
        referenceSets={referenceSets}
        onPickReferenceSet={(set) => {
          setReferenceIds((prev) => (prev.includes(set.id) ? prev : [...prev, set.id]));
        }}
      />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. IdeaScriptForm (Page 46 — recycles Guión form, optionally linked brief) */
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
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSpoken, setDraftSpoken] = useState('');
  const [draftHint, setDraftHint] = useState('');
  const [draftDur, setDraftDur] = useState(5);
  const [saving, setSaving] = useState(false);

  const totalSec = Math.round(scenes.reduce((acc, s) => acc + s.targetDurationSec, 0));

  const openSceneDrawer = (idx: number) => {
    const sc = scenes[idx];
    if (!sc) return;
    setEditIdx(idx);
    setDraftTitle(sc.title);
    setDraftSpoken(sc.spokenText);
    setDraftHint(sc.recordingHint);
    setDraftDur(Math.round(sc.targetDurationSec));
  };

  const handleAddScene = () => {
    const nextIdx = scenes.length;
    const newScene: IdeaSceneDraft = {
      title: `Escena ${nextIdx + 1}`,
      spokenText: '',
      recordingHint: '',
      targetDurationSec: 5,
      requiresRecording: true,
    };
    setScenes((prev) => [...prev, newScene]);
    setEditIdx(nextIdx);
    setDraftTitle(newScene.title);
    setDraftSpoken('');
    setDraftHint('');
    setDraftDur(5);
  };

  const handleConfirmScene = () => {
    if (editIdx === null) return;
    setScenes((prev) =>
      prev.map((s, i) =>
        i === editIdx
          ? {
              ...s,
              title: draftTitle.trim() || `Escena ${i + 1}`,
              spokenText: draftSpoken.trim(),
              recordingHint: draftHint.trim(),
              targetDurationSec: Math.max(1, draftDur),
            }
          : s,
      ),
    );
    setEditIdx(null);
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

  const drawerNoteStyle = getSceneNoteStyle(editIdx ?? 0, true);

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
        {/* AI Summary Banner (Page 46 exact) */}
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#d8d0ff]">
            <Sparkles className="size-3.5 text-ai" weight="fill" />
            <span>
              {scenes.length} {scenes.length === 1 ? 'escena' : 'escenas'} · {totalSec} s
            </span>
          </div>
        </div>

        {/* Linked Brief Pill (Page 46 exact) */}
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

        {/* Script Title */}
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

        {/* Scene Cards */}
        {scenes.map((scene, idx) => {
          const noteStyle = getSceneNoteStyle(idx, scene.requiresRecording);
          return (
            <article
              key={`${idx}-${scene.title}`}
              onClick={() => openSceneDrawer(idx)}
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
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground/85">
                  <PencilSimple className="size-4" />
                </span>
              </div>

              {scene.spokenText ? (
                <p className="text-[17px] font-bold leading-snug tracking-tight text-foreground">
                  “{scene.spokenText}”
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Toca para escribir lo que dices…</p>
              )}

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
          onClick={handleAddScene}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-transparent text-[14px] font-medium text-foreground active:scale-[0.985] cursor-pointer"
        >
          <Plus className="size-4" />
          Añadir escena
        </button>
      </main>

      {/* Bottom Save CTA */}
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

      {/* Scene Edit Drawer */}
      <Sheet open={editIdx !== null} onOpenChange={(o) => !o && setEditIdx(null)}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title={`Escena ${(editIdx ?? 0) + 1}`}
            onCancel={() => setEditIdx(null)}
            onConfirm={handleConfirmScene}
          />
          <div className="flex flex-col gap-3.5">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">Nombre</span>
              <input
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="h-11 rounded-2xl border border-border bg-secondary/50 px-3.5 text-[16px] font-medium text-foreground focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">Lo que dices</span>
              <textarea
                rows={3}
                value={draftSpoken}
                onChange={(e) => setDraftSpoken(e.target.value)}
                className="rounded-2xl border border-border bg-secondary/50 p-3.5 text-[16px] font-bold text-foreground focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">Cómo grabarlo</span>
              <textarea
                rows={2}
                value={draftHint}
                onChange={(e) => setDraftHint(e.target.value)}
                className="rounded-2xl p-3.5 text-[15px] font-medium focus:outline-none"
                style={{ backgroundColor: drawerNoteStyle.bg, color: drawerNoteStyle.ink }}
              />
            </label>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">Duración</span>
              <SegmentedControl
                value={String(draftDur)}
                onValueChange={(v) => setDraftDur(Number(v) || 5)}
                aria-label="Duración de escena"
              >
                {SCENE_DURATIONS.map((s) => (
                  <SegmentedControlItem key={s} value={String(s)}>
                    {s} s
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            </div>
          </div>
        </SheetContent>
      </Sheet>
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
