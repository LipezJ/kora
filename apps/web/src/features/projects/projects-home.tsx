import {
  ArrowsDownUp as ArrowUpDown,
  Check,
  MagnifyingGlass as Search,
  Plus,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { KoraSettingsButton } from '@/components/layout/kora-settings-button';
import { ProjectsEmptyIcon } from '@/components/ui/empty-state-icons';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

type ProjectFilter = 'all' | 'drafts' | 'exported';

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface ProjectsHomeProps {
  onNewProject: () => void;
  onOpenProject: (projectId: string) => void;
}

export function ProjectsHome({ onNewProject, onOpenProject }: ProjectsHomeProps) {
  const { state, refreshProjects } = useStudio();
  const [filter, setFilter] = useState<ProjectFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sortNewestFirst, setSortNewestFirst] = useState(true);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  const filtered = state.projects
    .filter((p) => {
      if (filter === 'drafts') return p.status !== 'exported';
      if (filter === 'exported') return p.status === 'exported';
      return true;
    })
    .filter((p) => {
      if (!query.trim()) return true;
      const q = query.trim().toLowerCase();
      return p.title.toLowerCase().includes(q) || (p.brand ?? '').toLowerCase().includes(q);
    })
    .sort((a, b) =>
      sortNewestFirst
        ? b.updatedAt.localeCompare(a.updatedAt)
        : a.updatedAt.localeCompare(b.updatedAt),
    );

  const hasAnyProjects = state.projects.length > 0;

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] w-full flex-col px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))] sm:px-6">
      {/* Header (Pages 12 & 19) */}
      {searchOpen ? (
        <header className="flex h-11 items-center gap-2.5">
          <div className="flex h-10 flex-1 items-center gap-2 rounded-full bg-card px-3.5">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar proyectos..."
              className="w-full bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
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
          <h1 className="text-[28px] font-bold leading-none tracking-tight">Proyectos</h1>
          <div className="flex items-center gap-1.5">
            {hasAnyProjects ? (
              <button
                type="button"
                aria-label="Buscar proyectos"
                onClick={() => setSearchOpen(true)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
              >
                <Search className="size-5" />
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Cambiar orden"
              onClick={() => setSortNewestFirst((prev) => !prev)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
            >
              <ArrowUpDown className="size-4.5" />
            </button>
            <KoraSettingsButton />
          </div>
        </header>
      )}

      {/* Filter Pills when there are projects (Page 12) */}
      {hasAnyProjects ? (
        <div className="mt-4 flex items-center gap-2">
          {(
            [
              { id: 'all', label: 'Todos' },
              { id: 'drafts', label: 'Borradores' },
              { id: 'exported', label: 'Exportados' },
            ] as const
          ).map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={cn(
                  'h-9 rounded-full px-4 text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-card text-foreground/85 border border-border',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Empty State (Page 19 exact) */}
      {!state.projectsLoading && !hasAnyProjects ? (
        <section className="flex flex-1 flex-col items-center px-6 pt-[22dvh] text-center">
          <div className="mb-5 flex h-24 items-center justify-center">
            <ProjectsEmptyIcon />
          </div>

          <h2 className="max-w-[260px] text-[19px] font-bold leading-snug tracking-tight">
            Tu primer video empieza con un brief
          </h2>
          <p className="mt-2 max-w-[270px] text-[13.5px] leading-relaxed text-muted-foreground">
            Pega el brief de una marca o suma clips entregados. Armamos el guión contigo.
          </p>

          <button
            type="button"
            onClick={onNewProject}
            className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary px-6 text-[14px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
          >
            <Plus className="size-4" />
            Nuevo proyecto
          </button>
        </section>
      ) : null}

      {/* Populated 3-column Grid (Page 12 exact) */}
      {hasAnyProjects ? (
        <div className="mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
          {filtered.map((proj) => {
            const exported = proj.status === 'exported';
            return (
              <button
                key={proj.id}
                type="button"
                onClick={() => onOpenProject(proj.id)}
                className="flex flex-col gap-1.5 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
              >
                <div className="relative aspect-[9/14] w-full overflow-hidden rounded-2xl bg-[#1a1a22] border border-white/[0.06]">
                  {exported ? (
                    <span className="absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-[#1a2c22] text-[var(--status-ready)]">
                      <Check className="size-3" strokeWidth={2.75} />
                    </span>
                  ) : (
                    <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white">
                      Borrador
                    </span>
                  )}
                </div>
                <div className="min-w-0 px-0.5">
                  <div className="truncate text-[12px] font-semibold leading-tight text-foreground">
                    {proj.title}
                  </div>
                  <div className="truncate text-[10.5px] text-muted-foreground">
                    {proj.sceneCount} esc · {formatDuration(proj.targetDurationSec)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Floating White Rounded-Square FAB (Page 12) */}
      {hasAnyProjects ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-30 flex w-full justify-end px-4 sm:px-6">
          <button
            type="button"
            aria-label="Nuevo proyecto"
            onClick={onNewProject}
            className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-xl transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
          >
            <Plus className="size-6" strokeWidth={2.2} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
