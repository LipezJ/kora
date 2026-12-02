import type { LibraryCategory, LibraryItem } from '@kora/shared';
import {
  Columns,
  Lightning,
  MagnifyingGlass,
  Plus,
  Sparkle,
  Waveform,
  X,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import {
  HooksEmptyIcon,
  SavedSoundsEmptyIcon,
  SearchEmptyIcon,
} from '@/components/ui/empty-state-icons';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

const CATEGORY_FILTERS: Record<LibraryCategory, string[]> = {
  hook: ['Todos', 'Pop', 'Editorial', 'Míos'],
  background: ['Todos', 'Transiciones', 'Fondos', 'Texturas'],
  sound: ['SFX', 'Música', 'Guardados'],
};

export function LibraryView() {
  const { api } = useStudio();
  const [category, setCategory] = useState<LibraryCategory>('hook');
  const [filter, setFilter] = useState('Todos');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setFilter(CATEGORY_FILTERS[category][0]);
  }, [category]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listLibrary({
        category: searchOpen ? undefined : category,
        q: query.trim() || undefined,
      })
      .then((res) => {
        if (active) setItems(res.items);
      })
      .catch(() => {
        if (active) setItems([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, category, query, searchOpen]);

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] w-full flex-col px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))] sm:px-6">
      {/* Header or Search Header (Pages 14, 17, 21, 22, 23) */}
      {searchOpen ? (
        <header className="flex h-11 items-center gap-2.5">
          <div className="flex h-10 flex-1 items-center gap-2 rounded-full bg-card px-3.5">
            <MagnifyingGlass className="size-4 shrink-0 text-muted-foreground" weight="bold" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar..."
              className="w-full bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label="Limpiar búsqueda"
                onClick={() => setQuery('')}
                className="flex h-5 w-5 items-center justify-center rounded-full bg-white/15 text-foreground cursor-pointer"
              >
                <X className="size-3" weight="bold" />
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
          <h1 className="text-[28px] font-bold leading-none tracking-tight">Librería</h1>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Buscar en librería"
              onClick={() => setSearchOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
            >
              <MagnifyingGlass className="size-5.5" weight="bold" />
            </button>
            <button
              type="button"
              aria-label="Subir recurso"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
            >
              <Plus className="size-5.5" weight="bold" />
            </button>
          </div>
        </header>
      )}

      {/* Category Icons (when not searching) */}
      {!searchOpen ? (
        <div className="mt-4 flex items-center gap-3">
          {(
            [
              { id: 'hook', label: 'Hooks', icon: Lightning },
              { id: 'background', label: 'Fondos', icon: Columns },
              { id: 'sound', label: 'Sonidos', icon: Waveform },
            ] as const
          ).map((cat) => {
            const Icon = cat.icon;
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className="flex flex-col items-center gap-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] cursor-pointer"
              >
                <span
                  className={cn(
                    'flex h-14 w-14 items-center justify-center rounded-2xl border bg-card transition-colors duration-150 ease-[var(--ease-out)]',
                    active
                      ? 'border-foreground text-foreground'
                      : 'border-border text-muted-foreground',
                  )}
                >
                  <Icon className="size-6" weight="bold" />
                </span>
                <span
                  className={cn(
                    'text-xs font-medium',
                    active ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {cat.label}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Filter Pills */}
      <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4">
        {(searchOpen ? ['Todo', 'Hooks', 'Fondos', 'Sonidos'] : CATEGORY_FILTERS[category]).map(
          (f) => {
            const active = filter === f;
            return (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={cn(
                  'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-border bg-card text-foreground/85',
                )}
              >
                {f}
              </button>
            );
          },
        )}
      </div>

      {/* Empty States (Pages 21, 22, 23 — fixed top anchor so switching tabs never jumps vertically) */}
      {!loading && items.length === 0 ? (
        searchOpen ? (
          <section className="flex flex-1 flex-col items-center px-6 pt-[max(2.5rem,calc(22dvh-52px))] text-center">
            <div className="mb-5 flex h-24 items-center justify-center">
              <SearchEmptyIcon />
            </div>
            {query.trim() ? (
              <>
                <h2 className="max-w-[280px] text-[18px] font-bold leading-snug">
                  Sin resultados para «{query.trim()}»
                </h2>
                <p className="mt-2 max-w-[270px] text-[13.5px] leading-relaxed text-muted-foreground">
                  Prueba con menos palabras o pídelo a la IA y lo generamos para ti.
                </p>
                {query.trim().split(/\s+/).filter(Boolean).length > 1 ? (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {Array.from(
                      new Set(
                        query
                          .trim()
                          .split(/\s+/)
                          .map((w) => w.trim())
                          .filter((w) => w.length > 1),
                      ),
                    )
                      .slice(0, 4)
                      .map((word) => (
                        <button
                          key={word}
                          type="button"
                          onClick={() => setQuery(word)}
                          className="rounded-full border border-white/[0.07] bg-card px-3.5 py-1.5 text-xs font-medium text-foreground/85 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
                        >
                          {word}
                        </button>
                      ))}
                  </div>
                ) : null}
                <button
                  type="button"
                  className="mt-5 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#272044] px-6 text-sm font-semibold text-[#e2dcff] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
                >
                  <Sparkle className="size-4 text-ai" weight="fill" />
                  Generar con IA
                </button>
              </>
            ) : (
              <>
                <h2 className="max-w-[280px] text-[18px] font-bold leading-snug">
                  Busca en tu librería
                </h2>
                <p className="mt-2 max-w-[270px] text-[13.5px] leading-relaxed text-muted-foreground">
                  Escribe un estilo, sonido o palabra clave para encontrar hooks, fondos y SFX.
                </p>
              </>
            )}
          </section>
        ) : category === 'sound' ? (
          <section className="flex flex-1 flex-col items-center px-6 pt-[max(2.5rem,calc(22dvh-144px))] text-center">
            <div className="mb-5 flex h-24 items-center justify-center">
              <SavedSoundsEmptyIcon />
            </div>
            <h2 className="text-[19px] font-bold">Nada guardado aún</h2>
            <p className="mt-2 max-w-[270px] text-[13.5px] leading-relaxed text-muted-foreground">
              Toca el marcador en cualquier sonido para tenerlo a mano en tus proyectos.
            </p>
          </section>
        ) : (
          <section className="flex flex-1 flex-col items-center px-6 pt-[max(2.5rem,calc(22dvh-144px))] text-center">
            <div className="mb-5 flex h-24 items-center justify-center">
              <HooksEmptyIcon />
            </div>
            <h2 className="text-[19px] font-bold">
              {category === 'hook' ? 'Aún no tienes hooks propios' : 'Aún no tienes fondos guardados'}
            </h2>
            <p className="mt-2 max-w-[270px] text-[13.5px] leading-relaxed text-muted-foreground">
              Crea uno a partir de un reel de referencia o guarda los de la librería para reusarlos.
            </p>
            <button
              type="button"
              className="mt-6 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#272044] px-6 text-sm font-semibold text-[#e2dcff] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
            >
              <Sparkle className="size-4 text-ai" weight="fill" />
              Crear desde referencia
            </button>
          </section>
        )
      ) : null}

      {/* Real Library Items Grid */}
      {items.length > 0 ? (
        <div className="mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
          {items.map((item) => (
            <div key={item.id} className="flex flex-col gap-1.5">
              <div className="relative flex aspect-[9/14] w-full items-center justify-center overflow-hidden rounded-2xl border border-white/[0.06] bg-card p-2 text-center">
                {item.source === 'ai' ? (
                  <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-full bg-[#241c3d] px-1.5 py-0.5 text-[9px] font-bold text-[#c7b9ff]">
                    <Sparkle className="size-2.5" weight="fill" />
                    IA
                  </span>
                ) : null}
                <span className="text-xs font-bold leading-tight text-foreground">{item.name}</span>
              </div>
              <div className="min-w-0 px-0.5">
                <div className="truncate text-[12px] font-semibold leading-tight">{item.name}</div>
                <div className="truncate text-[10.5px] text-muted-foreground">
                  {item.durationSec ? `${item.durationSec.toFixed(1)} s` : item.category}
                  {item.style ? ` · ${item.style}` : ''}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
