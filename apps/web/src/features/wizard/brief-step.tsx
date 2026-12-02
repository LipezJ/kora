import type { AttachmentRole, ProjectAttachment, ProjectKind } from '@kora/shared';
import { FileText, Link2, Loader2, Plus, Sparkles, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { WizardHeader } from '@/components/layout/wizard-header';
import { Button } from '@/components/ui/button';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

const STYLE_CHIPS_BY_KIND: Record<ProjectKind, string[]> = {
  product: ['Review', 'Demo', 'Talking head', 'Hook pop'],
  app: ['Showcase', 'Review', 'Tutorial', 'Talking head'],
  other: ['Talking head', 'Storytime', 'Hook pop', 'Tutorial'],
};

type DurationOption = '30' | '45' | '60';

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function deriveProjectTitle(text: string, kind: ProjectKind): string {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (!cleaned) return kind === 'app' ? 'Nuevo showcase' : 'Nuevo video';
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
  onClose: () => void;
  onScriptReady: (projectTitle: string) => void;
}

export function BriefStep({ onClose, onScriptReady }: BriefStepProps) {
  const {
    state,
    api,
    createProject,
    openProject,
    updateBrief,
    uploadAttachment,
    addLinkAttachment,
    deleteAttachment,
    generateScript,
  } = useStudio();

  const [kind, setKind] = useState<ProjectKind>(state.brief?.kind ?? 'product');
  const [text, setText] = useState(state.brief?.text ?? '');
  const [durationSec, setDurationSec] = useState<DurationOption>(() => {
    const dur = state.brief?.targetDurationSec;
    if (dur === 30) return '30';
    if (dur === 60) return '60';
    return '45';
  });
  const [selectedTags, setSelectedTags] = useState<string[]>(state.brief?.formatTags ?? []);

  const [attachSheetOpen, setAttachSheetOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (state.brief) {
      setKind(state.brief.kind);
      setText(state.brief.text);
    }
  }, [state.activeProjectId]);

  const chips = STYLE_CHIPS_BY_KIND[kind];
  const attachments: ProjectAttachment[] = state.brief?.attachments ?? [];
  const videoClips = attachments.filter((a) => a.kind === 'video' || a.kind === 'image');
  const docOrLinks = attachments.filter((a) => a.kind === 'pdf' || a.kind === 'link');
  const totalClipSec = videoClips.reduce((acc, c) => acc + (c.durationSec ?? 0), 0);

  const getTargetDurationSec = (): number => Number(durationSec);
  const getFormatTags = (): string[] => selectedTags;

  const ensureProjectId = async (): Promise<string> => {
    if (state.activeProjectId) return state.activeProjectId;
    const id = await createProject({
      title: deriveProjectTitle(text, kind),
      brief: {
        kind,
        text: text.trim(),
        targetDurationSec: getTargetDurationSec(),
        formatTags: getFormatTags(),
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
    setAttachSheetOpen(false);
    setUploading(true);
    try {
      const projectId = await ensureProjectId();
      for (const file of Array.from(files)) {
        const role: AttachmentRole =
          file.type.startsWith('video/')
            ? 'delivered_clip'
            : file.type === 'application/pdf'
              ? 'brand_guideline'
              : 'reference';
        await uploadAttachment(file, { role, projectIdOverride: projectId });
      }
      toast.success(
        files.length === 1 ? 'Archivo añadido' : `${files.length} archivos añadidos`,
      );
    } catch (err) {
      toast.error(
        'No se pudo subir el archivo',
        err instanceof Error ? err.message : undefined,
      );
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
      setAttachSheetOpen(false);
      toast.success('Referencia añadida');
    } catch (err) {
      toast.error(
        'URL inválida',
        err instanceof Error ? err.message : 'Verifica el link e intenta de nuevo.',
      );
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
      const title = state.summary?.title || deriveProjectTitle(text, kind);
      const projectId = await ensureProjectId();
      await updateBrief(
        {
          kind,
          text: text.trim(),
          targetDurationSec: getTargetDurationSec(),
          formatTags: getFormatTags(),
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

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader
        title={state.summary?.title ?? 'Nuevo proyecto'}
        step={1}
        leftAction="close"
        onLeftAction={onClose}
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*,application/pdf"
        className="hidden"
        onChange={(e) => void handleFilesSelected(e.target.files)}
      />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-4 pb-8 pt-2">
        <div>
          <h2 className="text-[26px] font-bold leading-tight tracking-tight">
            ¿Qué vamos a grabar?
          </h2>
          <p className="mt-1.5 min-h-[2.45rem] text-[14px] leading-[1.35] text-muted-foreground">
            {kind === 'app'
              ? 'Pega el brief y suma los clips que ya te entregaron.'
              : 'Pega el brief de la marca. Armamos el guión con indicaciones por escena.'}
          </p>
        </div>

        {/* Producto / App / Otro */}
        <SegmentedControl
          value={kind}
          onValueChange={(next) => {
            if (next) setKind(next);
          }}
          className="w-full"
        >
          <SegmentedControlItem value="product">Producto</SegmentedControlItem>
          <SegmentedControlItem value="app">App</SegmentedControlItem>
          <SegmentedControlItem value="other">Otro</SegmentedControlItem>
        </SegmentedControl>

        {/* Brief Card */}
        <section className="flex flex-col gap-2 rounded-[20px] border border-white/[0.06] bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Brief</span>
            <button
              type="button"
              onClick={handlePaste}
              className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
            >
              Pegar
            </button>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 4000))}
            rows={5}
            placeholder="Describe el producto o app, tono, puntos clave y CTA..."
            className="w-full resize-none bg-transparent leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
          />
          <div className="text-right text-[11px] tabular-nums text-muted-foreground">
            {text.length} / 4000
          </div>
        </section>

        {/* Clips entregados / Referencias */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              {kind === 'app' ? 'Clips entregados' : 'Referencias y clips'}
            </span>
            {videoClips.length > 0 ? (
              <span className="text-xs tabular-nums text-muted-foreground">
                {videoClips.length} · {formatDuration(totalClipSec)}
              </span>
            ) : null}
          </div>

          <div className="no-scrollbar flex items-start gap-2.5 overflow-x-auto pb-1">
            {videoClips.map((clip) => {
              const thumbName = mediaBasename(clip.thumbnailPath);
              const thumbUrl =
                thumbName && state.activeProjectId
                  ? api.getMediaUrl(state.activeProjectId, thumbName)
                  : null;
              return (
                <div key={clip.id} className="flex w-[86px] shrink-0 flex-col gap-1.5">
                  <div className="relative h-[118px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#1e1e26]">
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={clip.label}
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Eliminar ${clip.label}`}
                      onClick={() => void handleRemoveAttachment(clip.id)}
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white cursor-pointer"
                    >
                      <X className="size-3.5" />
                    </button>
                    {clip.durationSec !== undefined ? (
                      <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                        {formatDuration(clip.durationSec)}
                      </span>
                    ) : null}
                  </div>
                  <span className="truncate text-center text-[11px] text-muted-foreground">
                    {clip.label}
                  </span>
                </div>
              );
            })}

            <button
              type="button"
              disabled={uploading}
              onClick={() => setAttachSheetOpen(true)}
              className="flex h-[118px] w-[86px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-white/[0.08] bg-card text-muted-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
            >
              {uploading ? (
                <Loader2 className="size-5 animate-spin text-foreground" />
              ) : (
                <Plus className="size-5 text-foreground" />
              )}
              <span className="text-[11px] font-medium">
                {uploading ? 'Subiendo...' : 'Añadir'}
              </span>
            </button>
          </div>

          {docOrLinks.length > 0 ? (
            <div className="flex flex-col gap-1.5 rounded-2xl border border-white/[0.06] bg-card px-3.5 py-2.5 text-xs">
              {docOrLinks.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 text-foreground">
                    {item.kind === 'pdf' ? (
                      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate">{item.label}</span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Eliminar ${item.label}`}
                    onClick={() => void handleRemoveAttachment(item.id)}
                    className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        {/* Duration (Single-select SegmentedControl) */}
        <section className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">Duración objetivo</span>
          <SegmentedControl
            value={durationSec}
            onValueChange={(next) => {
              if (next) setDurationSec(next);
            }}
            className="w-full"
          >
            <SegmentedControlItem value="30">30 s</SegmentedControlItem>
            <SegmentedControlItem value="45">45 s</SegmentedControlItem>
            <SegmentedControlItem value="60">60 s</SegmentedControlItem>
          </SegmentedControl>
        </section>

        {/* Format Style Chips (Multi-select) */}
        <section className="flex flex-col gap-2.5">
          <span className="text-xs font-medium text-muted-foreground">Formato</span>
          <div className="flex flex-wrap gap-2">
            {chips.map((chip) => {
              const active = selectedTags.includes(chip);
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => toggleTag(chip)}
                  className={cn(
                    'h-9 rounded-full px-4 text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                    active
                      ? 'bg-white text-[#0b0b0e]'
                      : 'border border-white/[0.07] bg-card text-foreground/85',
                  )}
                >
                  {chip}
                </button>
              );
            })}
          </div>
        </section>

        {/* Primary White CTA */}
        <div className="mt-auto flex flex-col gap-2 pt-2">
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
          <p className="text-center text-xs text-muted-foreground">
            Podrás editar cada escena antes de grabar.
          </p>
        </div>
      </main>

      {/* Add Attachment Bottom Sheet */}
      <Sheet open={attachSheetOpen} onOpenChange={setAttachSheetOpen}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setAttachSheetOpen(false)}
              className="px-1 text-sm text-muted-foreground cursor-pointer"
            >
              ✕
            </button>
            <SheetTitle>Añadir clip o referencia</SheetTitle>
            <span className="w-6" />
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white text-sm font-semibold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
          >
            <Upload className="size-4" />
            Subir video, imagen o PDF
          </button>

          <form onSubmit={(e) => void handleAddLink(e)} className="flex flex-col gap-2.5 pt-1">
            <span className="text-xs font-medium text-muted-foreground">
              O pega un link de referencia
            </span>
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://instagram.com/reel/..."
              className="h-11 rounded-2xl border border-white/10 bg-background px-3.5 text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <input
              type="text"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="Nombre (ej. Reel de referencia)"
              className="h-11 rounded-2xl border border-white/10 bg-background px-3.5 text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <Button type="submit" variant="secondary" disabled={!linkUrl.trim() || uploading}>
              <Link2 className="size-4" />
              Guardar link
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
