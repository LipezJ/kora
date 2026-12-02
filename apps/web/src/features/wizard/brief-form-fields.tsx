import type { BrandSummary, Idea, ProjectAttachment } from '@kora/shared';
import {
  Check,
  FileText,
  Image as ImageIcon,
  LinkSimple as Link2,
  PencilSimple as Pencil,
  Plus,
  Sparkle as Sparkles,
  Tag,
  UploadSimple as Upload,
  X,
} from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerActionHeader, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { toast } from '@/components/ui/toaster';
import { PickReferenceSetDrawer } from '@/features/ideas/idea-pickers';
import { cn } from '@/lib/utils';

const PRESET_DURATIONS = [15, 30, 60, 90] as const;
const FORMAT_STYLES = ['Review', 'Demo', 'Talking head', 'Tutorial', 'Showcase', 'Hook pop'];

function mediaBasename(path?: string): string | null {
  if (!path) return null;
  const parts = path.split('/');
  return parts[parts.length - 1] || null;
}

export function formatDurationChip(sec: number): string {
  if (sec < 60) return `${sec} s`;
  if (sec % 60 === 0) return `${sec / 60} min`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

export interface BriefFormFieldsProps {
  brands: BrandSummary[];
  selectedBrandId: string | null;
  onSelectBrandId: (brandId: string | null) => void;
  getBrandAssetUrl: (filename: string) => string;
  onCreateNewBrand?: () => void;

  text: string;
  onChangeText: (text: string) => void;

  attachments: ProjectAttachment[];
  onUploadFiles: (files: FileList | null) => Promise<void>;
  onAddLink: (input: { url: string; label: string }) => Promise<void>;
  onRemoveAttachment: (attachmentId: string) => Promise<void>;
  uploading?: boolean;

  referenceSets: Idea[];
  linkedReferenceSets?: Idea[];
  onPickReferenceSet: (refSet: Idea) => void | Promise<void>;
  onRemoveReferenceSet?: (refSetId: string) => void;

  durationSec: number;
  onChangeDurationSec: (sec: number) => void;

  selectedTags: string[];
  onToggleTag: (tag: string) => void;
}

export function BriefFormFields({
  brands,
  selectedBrandId,
  onSelectBrandId,
  getBrandAssetUrl,
  onCreateNewBrand,
  text,
  onChangeText,
  attachments,
  onUploadFiles,
  onAddLink,
  onRemoveAttachment,
  uploading = false,
  referenceSets,
  linkedReferenceSets = [],
  onPickReferenceSet,
  onRemoveReferenceSet,
  durationSec,
  onChangeDurationSec,
  selectedTags,
  onToggleTag,
}: BriefFormFieldsProps) {
  const [brandDrawerOpen, setBrandDrawerOpen] = useState(false);
  const [durationDrawerOpen, setDurationDrawerOpen] = useState(false);
  const [draftDurationSec, setDraftDurationSec] = useState(durationSec);
  const [attachDrawerOpen, setAttachDrawerOpen] = useState(false);
  const [pickRefSetOpen, setPickRefSetOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedBrand = brands.find((b) => b.id === selectedBrandId);
  const selectedLogoName = mediaBasename(selectedBrand?.logoPath);
  const selectedLogoUrl = selectedLogoName ? getBrandAssetUrl(selectedLogoName) : null;
  const isCustomDuration = !PRESET_DURATIONS.includes(durationSec as 15 | 30 | 60 | 90);

  const handlePaste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        onChangeText(text ? `${text}\n${clip}` : clip);
        toast.info('Brief pegado');
      }
    } catch {
      toast.info('Pega directamente en el campo');
    }
  };

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = linkUrl.trim();
    if (!url) return;
    await onAddLink({ url, label: linkLabel.trim() || url });
    setLinkUrl('');
    setLinkLabel('');
    setAttachDrawerOpen(false);
  };

  const linkedItems = linkedReferenceSets.flatMap((set) => set.items);

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*,application/pdf"
        className="hidden"
        onChange={(e) => {
          void onUploadFiles(e.target.files).finally(() => {
            setAttachDrawerOpen(false);
            e.target.value = '';
          });
        }}
      />

      {/* Brand Selector Card */}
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
                const url = t ? getBrandAssetUrl(t) : null;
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
                  <Check className="size-3.5" weight="bold" />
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
            onClick={() => void handlePaste()}
            className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
          >
            Pegar
          </button>
        </div>
        <textarea
          value={text}
          onChange={(e) => onChangeText(e.target.value.slice(0, 4000))}
          rows={4}
          placeholder="Describe el producto o app, tono, puntos clave y CTA..."
          className="w-full resize-none bg-transparent text-[16px] leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
        />
      </section>

      {/* Referencias Rail */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Referencias</span>
          {linkedReferenceSets.length > 0 ? (
            <span className="truncate text-xs text-muted-foreground">
              Conjunto · {linkedReferenceSets.map((s) => s.title).join(', ')}
            </span>
          ) : null}
        </div>
        <div className="no-scrollbar -mx-1.5 -my-1 flex items-center gap-2 overflow-x-auto px-1.5 py-1">
          <button
            type="button"
            disabled={uploading}
            onClick={() => setAttachDrawerOpen(true)}
            aria-label="Añadir referencia"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
          >
            <Plus className="size-4.5" />
          </button>

          {linkedReferenceSets.map((set) => (
            <span
              key={set.id}
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground"
            >
              <Link2 className="size-3.5 text-muted-foreground" />
              <span className="max-w-[160px] truncate">{set.title}</span>
              {onRemoveReferenceSet ? (
                <button
                  type="button"
                  aria-label={`Quitar ${set.title}`}
                  onClick={() => onRemoveReferenceSet(set.id)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </span>
          ))}

          {attachments.map((att) => (
            <div
              key={att.id}
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground"
            >
              {att.kind === 'link' ? (
                <Link2 className="size-3.5 text-muted-foreground" />
              ) : att.kind === 'image' ? (
                <ImageIcon className="size-3.5 text-muted-foreground" />
              ) : (
                <FileText className="size-3.5 text-muted-foreground" />
              )}
              <span className="max-w-[160px] truncate">{att.label}</span>
              <button
                type="button"
                aria-label={`Quitar ${att.label}`}
                onClick={() => void onRemoveAttachment(att.id)}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}

          {linkedItems.slice(0, 3).map((item) => (
            <span
              key={item.id}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-secondary/50 px-3 text-xs text-muted-foreground"
            >
              {item.kind === 'pdf' ? (
                <FileText className="size-3.5" />
              ) : (
                <Link2 className="size-3.5" />
              )}
              <span className="max-w-[140px] truncate">{item.label}</span>
            </span>
          ))}
        </div>
      </section>

      {/* Duración objetivo + Ruler Drawer */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">Duración objetivo</span>
          <span className="text-xs text-muted-foreground">Una sola</span>
        </div>
        <div className="grid grid-cols-5 gap-1 rounded-2xl border border-border bg-card p-1">
          {PRESET_DURATIONS.map((sec) => {
            const active = durationSec === sec;
            return (
              <button
                key={sec}
                type="button"
                onClick={() => onChangeDurationSec(sec)}
                className={cn(
                  'h-10 rounded-xl text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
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
              'inline-flex h-10 items-center justify-center gap-1 rounded-xl text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
              isCustomDuration
                ? 'bg-primary text-primary-foreground'
                : 'text-foreground/80 hover:text-foreground',
            )}
          >
            {isCustomDuration ? (
              <>
                {formatDurationChip(durationSec)}
                <Pencil className="size-3" />
              </>
            ) : (
              'Otra...'
            )}
          </button>
        </div>
      </section>

      {/* Formato (Varios) */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">Formato</span>
          <span className="text-xs text-muted-foreground">Varios</span>
        </div>
        <div className="no-scrollbar -mx-1.5 -my-1 flex gap-2 overflow-x-auto px-1.5 py-1">
          {FORMAT_STYLES.map((chip) => {
            const active = selectedTags.includes(chip);
            return (
              <button
                key={chip}
                type="button"
                onClick={() => onToggleTag(chip)}
                className={cn(
                  'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-border bg-card text-foreground/85',
                )}
              >
                {active ? <Check className="size-3.5" weight="bold" /> : null}
                {chip}
              </button>
            );
          })}
        </div>
      </section>

      {/* Drawer: Elegir Marca */}
      <Drawer open={brandDrawerOpen} onOpenChange={setBrandDrawerOpen}>
        <DrawerContent>
          <DrawerTitle className="text-center">Marca del proyecto</DrawerTitle>

          <div className="flex max-h-[46dvh] flex-col gap-2 overflow-y-auto">
            <button
              type="button"
              onClick={() => {
                onSelectBrandId(null);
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

            {brands.map((brand) => {
              const active = selectedBrandId === brand.id;
              return (
                <button
                  key={brand.id}
                  type="button"
                  onClick={() => {
                    onSelectBrandId(brand.id);
                    setBrandDrawerOpen(false);
                  }}
                  className={cn(
                    'flex items-center justify-between rounded-2xl border px-3.5 py-3 text-left cursor-pointer',
                    active
                      ? 'border-foreground bg-secondary/60'
                      : 'border-border bg-background/50',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-[#151214]"
                      style={{ backgroundColor: brand.accentColor ?? '#F8C6D4' }}
                    >
                      {brand.name[0]?.toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{brand.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {brand.clipCount} clips · {brand.colors.length} colores
                      </div>
                    </div>
                  </div>
                  {active ? <Check className="size-4 shrink-0" /> : null}
                </button>
              );
            })}

            {onCreateNewBrand ? (
              <button
                type="button"
                onClick={() => {
                  setBrandDrawerOpen(false);
                  onCreateNewBrand();
                }}
                className="mt-1 inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border text-sm font-semibold text-foreground/90 cursor-pointer"
              >
                <Plus className="size-4" />
                Crear nueva marca
              </button>
            ) : null}
          </div>
        </DrawerContent>
      </Drawer>

      {/* Drawer: Custom Duration Ruler (Page 04 exact) */}
      <Drawer open={durationDrawerOpen} onOpenChange={setDurationDrawerOpen}>
        <DrawerContent>
          <DrawerActionHeader
            title="Duración"
            onCancel={() => setDurationDrawerOpen(false)}
            onConfirm={() => {
              onChangeDurationSec(draftDurationSec);
              setDurationDrawerOpen(false);
            }}
          />

          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-muted-foreground">Duración objetivo</span>
              <span className="text-base font-bold tabular-nums">
                {formatDurationChip(draftDurationSec)}
              </span>
            </div>

            <div className="relative flex h-14 items-center rounded-2xl border border-border bg-background px-3">
              <div className="pointer-events-none flex w-full items-center justify-between">
                {Array.from({ length: 25 }).map((_, idx) => (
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
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-ai" weight="fill" />
            <span>
              Desliza para elegir el tiempo exacto. El guión se ajusta a esta duración, con margen
              de ±3 s.
            </span>
          </div>
        </DrawerContent>
      </Drawer>

      {/* Drawer: Add Reference (File, Reference Set, or Link) */}
      <Drawer open={attachDrawerOpen} onOpenChange={setAttachDrawerOpen}>
        <DrawerContent>
          <DrawerTitle className="text-center">Añadir referencia</DrawerTitle>

          <Button size="cta" onClick={() => fileInputRef.current?.click()}>
            <Upload className="size-4" />
            Subir video, imagen o PDF
          </Button>

          {referenceSets.length > 0 ? (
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

          <form onSubmit={(e) => void handleLinkSubmit(e)} className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-muted-foreground">
              O pega un link de referencia
            </span>
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://instagram.com/reel/..."
              className="h-11 rounded-2xl border border-border bg-background px-3.5 text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <input
              type="text"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="Nombre (ej. Reel de referencia)"
              className="h-11 rounded-2xl border border-border bg-background px-3.5 text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <Button type="submit" variant="secondary" disabled={!linkUrl.trim() || uploading}>
              <Link2 className="size-4" />
              Guardar link
            </Button>
          </form>
        </DrawerContent>
      </Drawer>

      <PickReferenceSetDrawer
        open={pickRefSetOpen}
        onOpenChange={setPickRefSetOpen}
        referenceSets={referenceSets}
        onPickReferenceSet={(set) => void onPickReferenceSet(set)}
      />
    </>
  );
}
