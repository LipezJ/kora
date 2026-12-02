import type { BrandSummary } from '@kora/shared';
import {
  Copy,
  MagnifyingGlass as Search,
  PencilSimple as Pencil,
  Plus,
  Trash as Trash2,
  X,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { KoraSettingsButton } from '@/components/layout/kora-settings-button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { BrandsEmptyIcon } from '@/components/ui/empty-state-icons';
import { toast } from '@/components/ui/toaster';
import { useStudio } from '@/store/studio-context';

function mediaBasename(path?: string): string | null {
  if (!path) return null;
  const parts = path.split('/');
  return parts[parts.length - 1] || null;
}

function BrandCardContent({
  brand,
  getBrandAssetUrl,
}: {
  brand: BrandSummary;
  getBrandAssetUrl: (filename: string) => string;
}) {
  const logoName = mediaBasename(brand.logoPath);
  const logoUrl = logoName ? getBrandAssetUrl(logoName) : null;
  const kindLabel = brand.kind === 'app' ? 'App' : brand.kind === 'product' ? 'Producto' : 'Otro';

  return (
    <>
      <div className="flex items-center gap-3">
        <div
          className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border"
          style={{
            backgroundColor: logoUrl ? undefined : brand.accentColor ?? '#F8C6D4',
          }}
        >
          {logoUrl ? (
            <img src={logoUrl} alt={brand.name} className="h-full w-full object-cover" />
          ) : (
            <span className="text-lg font-bold text-[#151214]">
              {brand.name[0]?.toUpperCase()}
            </span>
          )}
        </div>
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold leading-tight">{brand.name}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {kindLabel}
            {brand.category ? ` · ${brand.category}` : ''}
          </p>
        </div>
      </div>

      <div className="flex items-end justify-between gap-3">
        <div className="flex items-center gap-2">
          {brand.assets.slice(0, 3).map((asset) => {
            const thumb = mediaBasename(asset.thumbnailPath);
            const thumbUrl = thumb ? getBrandAssetUrl(thumb) : null;
            return (
              <div
                key={asset.id}
                className="h-14 w-10 overflow-hidden rounded-xl border border-border bg-secondary"
              >
                {thumbUrl ? (
                  <img src={thumbUrl} alt={asset.label} className="h-full w-full object-cover" />
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="flex flex-col items-end gap-1.5">
          {brand.colors.length > 0 ? (
            <div className="flex items-center gap-1">
              {brand.colors.slice(0, 4).map((hex) => (
                <span
                  key={hex}
                  className="h-3.5 w-3.5 rounded-full border border-border"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          ) : null}
          <span className="text-[11px] text-muted-foreground">
            {brand.clipCount} clips · {brand.projectCount}{' '}
            {brand.projectCount === 1 ? 'proyecto' : 'proyectos'}
          </span>
        </div>
      </div>
    </>
  );
}

export interface BrandsViewProps {
  onAddBrand: () => void;
  onOpenBrand: (brand: BrandSummary) => void;
  onEditBrand: (brand: BrandSummary) => void;
}

export function BrandsView({ onAddBrand, onOpenBrand, onEditBrand }: BrandsViewProps) {
  const { api, state, refreshBrands, createBrand, deleteBrand } = useStudio();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [contextBrand, setContextBrand] = useState<BrandSummary | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<BrandSummary | null>(null);

  // Long-press gesture refs (Emil Kowalski mobile-native + pointer tracking)
  const holdTimerRef = useRef<number | null>(null);
  const startPointRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  useEffect(() => {
    void refreshBrands();
  }, [refreshBrands]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!contextBrand) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextBrand(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [contextBrand]);

  const clearHold = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    startPointRef.current = null;
  };

  const startHold = (brand: BrandSummary, e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    longPressFiredRef.current = false;
    startPointRef.current = { x: e.clientX, y: e.clientY };
    clearHold();
    holdTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      if ('vibrate' in navigator) {
        try {
          navigator.vibrate(10);
        } catch {
          // ignore
        }
      }
      setContextBrand(brand);
    }, 420);
  };

  const moveHold = (e: React.PointerEvent) => {
    if (!startPointRef.current) return;
    const dx = e.clientX - startPointRef.current.x;
    const dy = e.clientY - startPointRef.current.y;
    if (Math.hypot(dx, dy) > 8) {
      clearHold();
    }
  };

  const filtered = state.brands.filter((b) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return `${b.name} ${b.category ?? ''} ${b.kind}`.toLowerCase().includes(q);
  });

  const hasAny = state.brands.length > 0;

  const handleDuplicate = async (brand: BrandSummary) => {
    setContextBrand(null);
    try {
      await createBrand({
        name: `${brand.name} (copia)`,
        kind: brand.kind,
        category: brand.category,
        accentColor: brand.accentColor,
        colors: brand.colors,
        fonts: brand.fonts,
        notes: brand.notes,
        assets: brand.assets,
      });
      toast.success('Marca duplicada');
    } catch (err) {
      toast.error('No se pudo duplicar', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    try {
      await deleteBrand(confirmDelete.id);
      toast.info(`${confirmDelete.name} eliminada`);
      setConfirmDelete(null);
    } catch (err) {
      toast.error('No se pudo eliminar', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] w-full flex-col px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))] sm:px-6">
      {/* Header (Pages 18 & 24) */}
      {searchOpen ? (
        <header className="flex h-11 items-center gap-2.5">
          <div className="flex h-10 flex-1 items-center gap-2 rounded-full border border-border bg-card px-3.5">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar marcas..."
              className="w-full bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label="Limpiar"
                onClick={() => setQuery('')}
                className="flex h-5 w-5 items-center justify-center rounded-full bg-secondary text-foreground cursor-pointer"
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setQuery('');
            }}
            className="text-sm font-medium text-foreground cursor-pointer"
          >
            Cancelar
          </button>
        </header>
      ) : (
        <header className="flex h-11 items-center justify-between">
          <h1 className="text-[28px] font-bold leading-none tracking-tight">Marcas</h1>
          <div className="flex items-center gap-1.5">
            {hasAny ? (
              <button
                type="button"
                aria-label="Buscar marcas"
                onClick={() => setSearchOpen(true)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.94] cursor-pointer"
              >
                <Search className="size-5" />
              </button>
            ) : null}
            <KoraSettingsButton />
          </div>
        </header>
      )}

      {/* Empty State (Page 24 exact) */}
      {!state.brandsLoading && !hasAny ? (
        <section className="flex flex-1 flex-col items-center px-6 pt-[22dvh] text-center">
          <div className="mb-5 flex h-24 items-center justify-center">
            <BrandsEmptyIcon />
          </div>

          <h2 className="max-w-[260px] text-[19px] font-bold leading-snug tracking-tight">
            Organiza tu trabajo por marca
          </h2>
          <p className="mt-2 max-w-[280px] text-[13.5px] leading-relaxed text-muted-foreground">
            Guarda logo, colores, tipografías y clips entregados para reutilizarlos en cada video.
          </p>

          <button
            type="button"
            onClick={onAddBrand}
            className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary px-6 text-[14px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
          >
            <Plus className="size-4" />
            Añadir marca
          </button>
        </section>
      ) : null}

      {/* Populated Brand Cards (Page 18 exact — NO 3-dot button, long-press elevates THIS card in place) */}
      {hasAny ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {filtered.map((brand) => {
            const isSelected = contextBrand?.id === brand.id;
            return (
              <div key={brand.id} className={isSelected ? 'relative z-50' : 'relative'}>
                <article
                  role="button"
                  tabIndex={0}
                  onPointerDown={(e) => startHold(brand, e)}
                  onPointerMove={moveHold}
                  onPointerUp={clearHold}
                  onPointerCancel={clearHold}
                  onPointerLeave={clearHold}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    clearHold();
                    setContextBrand(brand);
                  }}
                  onClick={() => {
                    if (longPressFiredRef.current) {
                      longPressFiredRef.current = false;
                      return;
                    }
                    if (contextBrand) {
                      setContextBrand(null);
                      return;
                    }
                    onOpenBrand(brand);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenBrand(brand);
                    }
                  }}
                  className={
                    isSelected
                      ? 'flex flex-col gap-3.5 rounded-[22px] border border-border bg-card p-4 text-left select-none shadow-2xl transition-transform duration-200 ease-[var(--ease-out)] scale-[1.01] cursor-pointer'
                      : 'flex flex-col gap-3.5 rounded-[22px] border border-border bg-card p-4 text-left select-none transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer'
                  }
                >
                  <BrandCardContent
                    brand={brand}
                    getBrandAssetUrl={(f) => api.getBrandAssetUrl(f)}
                  />
                </article>

                {/* Anchored Floating Context Menu directly below THIS card (Page 33 exact) */}
                {isSelected ? (
                  <div
                    role="menu"
                    className="absolute left-0 top-[calc(100%+10px)] z-50 flex w-[224px] origin-top-left flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-popover/96 shadow-2xl backdrop-blur-xl transition-[transform,opacity] duration-200 ease-[var(--ease-out)] [@starting-style]:scale-95 [@starting-style]:opacity-0"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextBrand(null);
                        onEditBrand(brand);
                      }}
                      className="flex h-12 items-center justify-between px-4 text-[15px] font-medium text-foreground transition-colors hover:bg-secondary/60 active:bg-secondary cursor-pointer"
                    >
                      <span>Editar</span>
                      <Pencil className="size-4.5 text-foreground/85" />
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleDuplicate(brand)}
                      className="flex h-12 items-center justify-between px-4 text-[15px] font-medium text-foreground transition-colors hover:bg-secondary/60 active:bg-secondary cursor-pointer"
                    >
                      <span>Duplicar</span>
                      <Copy className="size-4.5 text-foreground/85" />
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextBrand(null);
                        setConfirmDelete(brand);
                      }}
                      className="flex h-12 items-center justify-between px-4 text-[15px] font-medium text-destructive transition-colors hover:bg-destructive/10 active:bg-destructive/15 cursor-pointer"
                    >
                      <span>Eliminar</span>
                      <Trash2 className="size-4.5" />
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Full-screen blur backdrop behind the elevated card */}
      {contextBrand ? (
        <div
          aria-hidden="true"
          onClick={() => setContextBrand(null)}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-md transition-opacity duration-200 ease-[var(--ease-out)] [@starting-style]:opacity-0"
        />
      ) : null}

      {/* Floating Rounded-Square FAB (Page 18) */}
      {hasAny ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-30 flex w-full justify-end px-4 sm:px-6">
          <button
            type="button"
            aria-label="Añadir marca"
            onClick={onAddBrand}
            className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-xl transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
          >
            <Plus className="size-6" />
          </button>
        </div>
      ) : null}

      {/* Delete Confirmation Dialog (Page 34 exact) */}
      <Dialog open={Boolean(confirmDelete)} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent
          showClose={false}
          className="max-w-[300px] gap-0 overflow-hidden p-0 text-center"
        >
          <div className="px-5 py-5">
            <DialogTitle className="text-base font-bold">
              ¿Eliminar {confirmDelete?.name}?
            </DialogTitle>
            <DialogDescription className="mt-1.5 text-xs leading-relaxed">
              Se quita de tus marcas. Tus proyectos y clips no se borran.
            </DialogDescription>
          </div>
          <div className="flex flex-col border-t border-border">
            <button
              type="button"
              onClick={() => void handleDelete()}
              className="h-12 text-sm font-semibold text-destructive transition-colors hover:bg-destructive/10 cursor-pointer"
            >
              Eliminar
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="h-12 border-t border-border text-sm font-medium text-foreground transition-colors hover:bg-secondary/60 cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
