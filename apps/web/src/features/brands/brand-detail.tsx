import type { BrandSummary, ProjectAttachment } from '@kora/shared';
import {
  CaretLeft as ChevronLeft,
  Check,
  Copy,
  FileText,
  LinkSimple as Link2,
  PencilSimple,
  Plus,
  PlusSquare,
  Trash,
} from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ClipPreviewOverlay } from '@/components/ui/clip-preview-overlay';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

function mediaBasename(path?: string): string | null {
  if (!path) return null;
  const parts = path.split('/');
  return parts[parts.length - 1] || null;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface BrandDetailViewProps {
  brand: BrandSummary;
  onBack: () => void;
  onEdit: () => void;
  onNewProjectWithBrand: (brandId: string) => void;
  onOpenProject: (projectId: string) => void;
}

export function BrandDetailView({
  brand,
  onBack,
  onEdit,
  onNewProjectWithBrand,
  onOpenProject,
}: BrandDetailViewProps) {
  const { api, state, uploadBrandAsset, deleteBrandAsset } = useStudio();
  const [clipsScreen, setClipsScreen] = useState(false);
  const [clipFilter, setClipFilter] = useState<'all' | 'video' | 'image' | 'docs'>('all');
  const [previewAsset, setPreviewAsset] = useState<ProjectAttachment | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const brandProjects = state.projects.filter(
    (p) =>
      p.brandId === brand.id ||
      (!p.brandId && p.brand?.toLowerCase() === brand.name.toLowerCase()),
  );

  const logoName = mediaBasename(brand.logoPath);
  const logoUrl = logoName ? api.getBrandAssetUrl(logoName) : null;
  const kindLabel =
    brand.kind === 'app' ? 'App' : brand.kind === 'product' ? 'Producto' : 'Otro';

  const videos = brand.assets.filter((a) => a.kind === 'video');
  const images = brand.assets.filter((a) => a.kind === 'image');
  const docs = brand.assets.filter((a) => a.kind === 'pdf' || a.kind === 'link');

  const filteredAssets =
    clipFilter === 'video'
      ? videos
      : clipFilter === 'image'
        ? images
        : clipFilter === 'docs'
          ? docs
          : brand.assets;

  const handleUploadMore = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      for (const file of Array.from(files)) {
        await uploadBrandAsset(brand.id, file);
      }
      toast.success('Clips añadidos');
    } catch (err) {
      toast.error('No se pudo subir', err instanceof Error ? err.message : undefined);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Page 35: Clips de [Marca] full-screen gallery
  if (clipsScreen) {
    return (
      <div className="flex min-h-dvh flex-col bg-background">
        <header className="sticky top-0 z-30 flex h-13 w-full items-center justify-between bg-background/94 px-4 pt-[env(safe-area-inset-top,0px)] backdrop-blur-md sm:px-6">
          <button
            type="button"
            onClick={() => setClipsScreen(false)}
            aria-label="Volver"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.94] cursor-pointer"
          >
            <ChevronLeft className="size-5" />
          </button>
          <div className="text-center">
            <h1 className="text-[15px] font-semibold leading-tight">Clips de {brand.name}</h1>
            <p className="text-[11px] text-muted-foreground">Entregados por la marca</p>
          </div>
          <button
            type="button"
            aria-label="Subir clips"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.94] cursor-pointer"
          >
            <Plus className="size-5.5" />
          </button>
        </header>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*,image/*,application/pdf"
          className="hidden"
          onChange={(e) => void handleUploadMore(e.target.files)}
        />

        <main className="flex w-full flex-1 flex-col gap-4 px-4 pb-10 pt-3 sm:px-6">
          <div className="no-scrollbar -mx-1.5 -my-1 flex gap-2 overflow-x-auto px-1.5 py-1">
            {(
              [
                { id: 'all', label: `Todos · ${brand.assets.length}` },
                { id: 'video', label: `Videos · ${videos.length}` },
                { id: 'image', label: `Fotos · ${images.length}` },
                { id: 'docs', label: `Documentos · ${docs.length}` },
              ] as const
            ).map((f) => {
              const active = clipFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setClipFilter(f.id)}
                  className={cn(
                    'h-9 shrink-0 rounded-full px-4 text-xs font-semibold transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border bg-card text-foreground/85',
                  )}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
            {filteredAssets.map((item) => {
              const thumb = mediaBasename(item.thumbnailPath);
              const thumbUrl = thumb ? api.getBrandAssetUrl(thumb) : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.kind === 'video' || item.kind === 'image') {
                      setPreviewAsset(item);
                    }
                  }}
                  className="relative flex aspect-[9/14] flex-col items-center justify-center overflow-hidden rounded-2xl border border-border bg-card p-3 text-center transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
                >
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={item.label}
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  ) : item.kind === 'pdf' ? (
                    <>
                      <FileText className="size-5 text-muted-foreground" />
                      <span className="mt-2 line-clamp-2 text-xs font-semibold">{item.label}</span>
                      <span className="mt-1 text-[10px] text-muted-foreground">PDF</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="size-5 text-muted-foreground" />
                      <span className="mt-2 line-clamp-2 text-xs font-semibold">{item.label}</span>
                      <span className="mt-1 text-[10px] text-muted-foreground">Link</span>
                    </>
                  )}
                  {item.kind === 'video' ? (
                    <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                      {formatDuration(item.durationSec)}
                    </span>
                  ) : item.kind === 'image' ? (
                    <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      Foto
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </main>

        {/* Single-Tap Clip Preview Overlay (Page 40 exact) */}
        <ClipPreviewOverlay
          open={previewAsset !== null}
          mode="viewer"
          mediaKind={previewAsset?.kind === 'image' ? 'image' : 'video'}
          src={
            previewAsset && mediaBasename(previewAsset.filePath)
              ? api.getBrandAssetUrl(mediaBasename(previewAsset.filePath)!)
              : null
          }
          poster={
            previewAsset && mediaBasename(previewAsset.thumbnailPath)
              ? api.getBrandAssetUrl(mediaBasename(previewAsset.thumbnailPath)!)
              : null
          }
          badge={
            previewAsset
              ? `${brand.name} · ${previewAsset.kind === 'image' ? 'Foto' : 'Video'}`
              : ''
          }
          durationSec={previewAsset?.durationSec}
          onClose={() => setPreviewAsset(null)}
          actions={
            previewAsset
              ? [
                  {
                    id: 'use',
                    label: 'Usar en proyecto',
                    icon: <PlusSquare className="size-4.5" />,
                    onSelect: () => onNewProjectWithBrand(brand.id),
                  },
                  {
                    id: 'rename',
                    label: 'Renombrar',
                    icon: <PencilSimple className="size-4.5" />,
                    onSelect: () => onEdit(),
                  },
                  {
                    id: 'delete',
                    label: 'Eliminar',
                    icon: <Trash className="size-4.5" />,
                    destructive: true,
                    onSelect: () => {
                      void deleteBrandAsset(brand.id, previewAsset.id);
                      toast.info('Clip eliminado');
                    },
                  },
                ]
              : []
          }
        />
      </div>
    );
  }

  // Page 30: Detalle de marca
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-30 flex h-13 w-full items-center justify-between bg-background/94 px-4 pt-[env(safe-area-inset-top,0px)] backdrop-blur-md sm:px-6">
        <button
          type="button"
          onClick={onBack}
          aria-label="Volver"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.94] cursor-pointer"
        >
          <ChevronLeft className="size-5" />
        </button>
        <button
          type="button"
          onClick={onEdit}
          className="text-sm font-semibold text-foreground cursor-pointer"
        >
          Editar
        </button>
      </header>

      <main className="flex w-full flex-1 flex-col gap-6 px-4 pb-12 pt-2 sm:px-6">
        {/* Identity Header */}
        <section className="flex flex-col items-center gap-2 text-center">
          <div
            className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-[22px] border border-border"
            style={{ backgroundColor: logoUrl ? undefined : brand.accentColor ?? '#F8C6D4' }}
          >
            {logoUrl ? (
              <img src={logoUrl} alt={brand.name} className="h-full w-full object-cover" />
            ) : (
              <span className="text-[30px] font-bold text-[#151214]">
                {brand.name[0]?.toUpperCase()}
              </span>
            )}
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{brand.name}</h1>
          <p className="text-xs text-muted-foreground">
            {kindLabel}
            {brand.category ? ` · ${brand.category}` : ''}
          </p>

          <div className="mt-3 w-full">
            <Button size="cta" onClick={() => onNewProjectWithBrand(brand.id)}>
              <Plus className="size-4" />
              Nuevo proyecto con {brand.name}
            </Button>
          </div>
        </section>

        {/* Identidad (Colors + Fonts) */}
        {brand.colors.length > 0 || brand.fonts.length > 0 ? (
          <section className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-muted-foreground">Identidad</span>
            <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4">
              {brand.colors.length > 0 ? (
                <div className="flex flex-wrap gap-3">
                  {brand.colors.map((hex) => (
                    <div key={hex} className="flex flex-col items-center gap-1">
                      <span
                        className="h-10 w-10 rounded-full border border-border"
                        style={{ backgroundColor: hex }}
                      />
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {hex.replace('#', '')}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              {brand.fonts.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
                  {brand.fonts.map((font) => (
                    <div key={font}>
                      <div className="font-serif text-xl italic leading-none text-foreground">
                        Aa
                      </div>
                      <div className="mt-1.5 text-xs font-semibold">{font}</div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Notas y guías */}
        {brand.notes ? (
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Notas y guías</span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(brand.notes);
                    toast.info('Notas copiadas');
                  } catch {
                    toast.info('No se pudo copiar');
                  }
                }}
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground cursor-pointer"
              >
                <Copy className="size-3" />
                Copiar
              </button>
            </div>
            <div className="whitespace-pre-line rounded-2xl border border-border bg-card p-4 text-sm leading-relaxed text-foreground/90">
              {brand.notes}
            </div>
          </section>
        ) : null}

        {/* Clips entregados */}
        {brand.assets.length > 0 ? (
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Clips entregados</span>
              <button
                type="button"
                onClick={() => setClipsScreen(true)}
                className="text-xs font-semibold text-foreground cursor-pointer"
              >
                Ver los {brand.assets.length}
              </button>
            </div>
            <div className="no-scrollbar -mx-1.5 -my-1.5 flex gap-2.5 overflow-x-auto p-1.5">
              {brand.assets.slice(0, 8).map((item) => {
                const thumb = mediaBasename(item.thumbnailPath);
                const thumbUrl = thumb ? api.getBrandAssetUrl(thumb) : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setClipsScreen(true)}
                    className="relative flex h-32 w-22 shrink-0 items-end overflow-hidden rounded-2xl border border-border bg-card p-2 text-left cursor-pointer"
                  >
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={item.label}
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                    ) : null}
                    <span className="relative rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {item.kind === 'video'
                        ? formatDuration(item.durationSec)
                        : item.kind === 'image'
                          ? 'Foto'
                          : item.kind.toUpperCase()}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Proyectos vinculados */}
        {brandProjects.length > 0 ? (
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Proyectos</span>
              <span className="text-xs text-muted-foreground">{brandProjects.length}</span>
            </div>
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
              {brandProjects.map((proj) => (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => onOpenProject(proj.id)}
                  className="flex flex-col gap-1.5 text-left active:scale-[0.97] cursor-pointer"
                >
                  <div className="relative aspect-[9/14] w-full rounded-2xl border border-border bg-card">
                    {proj.status === 'exported' ? (
                      <span className="absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-[#1a2c22] text-[var(--status-ready)]">
                        <Check className="size-3" strokeWidth={2.75} />
                      </span>
                    ) : (
                      <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white">
                        Borrador
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs font-semibold">{proj.title}</div>
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
