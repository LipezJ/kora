import { Menu } from '@base-ui/react/menu';
import type { ProjectSummary } from '@kora/shared';
import { ArrowsDownUp as ArrowUpDown, Check, Plus } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { FloatingActionButton, SearchableTabHeader } from '@/components/layout/tab-header';
import { ProjectsEmptyIcon } from '@/components/ui/empty-state-icons';
import { useLongPress } from '@/hooks/use-long-press';
import { formatTimecode, mediaBasename } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';
import { ProjectActionsSheet } from './project-actions-sheet';

type ProjectFilter = 'all' | 'drafts' | 'exported';

const PROJECT_SORTS = {
  newest: { label: 'Últimos creados', field: 'createdAt', direction: -1 },
  oldest: { label: 'Primeros creados', field: 'createdAt', direction: 1 },
  updated: { label: 'Últimos editados', field: 'updatedAt', direction: -1 },
  title: { label: 'Nombre (A–Z)', field: 'title', direction: 1 },
} as const;
type ProjectSort = keyof typeof PROJECT_SORTS;
const SORT_KEY = 'kora:projects-sort';

function readProjectSort(): ProjectSort {
  const saved = localStorage.getItem(SORT_KEY);
  return saved && Object.hasOwn(PROJECT_SORTS, saved) ? (saved as ProjectSort) : 'newest';
}

export interface ProjectsHomeProps {
  onNewProject: () => void;
  onOpenProject: (projectId: string) => void;
}

export function ProjectsHome({ onNewProject, onOpenProject }: ProjectsHomeProps) {
  const { state, refreshProjects, api } = useStudio();
  const [filter, setFilter] = useState<ProjectFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(readProjectSort);
  const { field, direction } = PROJECT_SORTS[sort];
  const [actionsProject, setActionsProject] = useState<ProjectSummary | null>(null);
  // Mantener oprimido abre renombrar/eliminar; el tap que sigue se ignora.
  const cardLongPress = useLongPress<ProjectSummary>({
    onLongPress: (proj) => setActionsProject(proj),
  });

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
    .sort((a, b) => direction * a[field].localeCompare(b[field], 'es') || a.id.localeCompare(b.id));

  const hasAnyProjects = state.projects.length > 0;

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] w-full flex-col px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))] sm:px-6">
      <SearchableTabHeader
        title="Proyectos"
        searchPlaceholder="Buscar proyectos..."
        searchAriaLabel="Buscar proyectos"
        showSearchButton={hasAnyProjects}
        searchOpen={searchOpen}
        query={query}
        onSearchOpenChange={setSearchOpen}
        onQueryChange={setQuery}
        extraActions={hasAnyProjects ? (
          <Menu.Root>
            <Menu.Trigger
              aria-label={`Ordenar proyectos. ${PROJECT_SORTS[sort].label}`}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-foreground active:scale-[0.94]"
            >
              <ArrowUpDown className="size-4.5" />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner align="end" sideOffset={6} className="z-50">
                <Menu.Popup className="min-w-44 rounded-xl border border-border bg-card p-1 shadow-lg">
                  <Menu.RadioGroup
                    value={sort}
                    onValueChange={(value) => {
                      setSort(value as ProjectSort);
                      localStorage.setItem(SORT_KEY, value);
                    }}
                  >
                    {(Object.keys(PROJECT_SORTS) as ProjectSort[]).map((value) => (
                      <Menu.RadioItem
                        key={value}
                        value={value}
                        className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg px-3 text-sm outline-none data-highlighted:bg-secondary"
                      >
                        {PROJECT_SORTS[value].label}
                        <Menu.RadioItemIndicator><Check className="size-4" /></Menu.RadioItemIndicator>
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioGroup>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        ) : null}
      />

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
                onClick={() => {
                  if (cardLongPress.consumeLongPress()) return;
                  onOpenProject(proj.id);
                }}
                {...cardLongPress.getHandlers(proj)}
                className="flex flex-col gap-1.5 select-none text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
              >
                <div className="relative aspect-[9/14] w-full overflow-hidden rounded-2xl border border-border bg-card">
                  {(() => {
                    const thumb = mediaBasename(proj.thumbnailPath);
                    return thumb ? (
                      <img
                        src={api.getMediaUrl(proj.id, thumb)}
                        alt=""
                        loading="lazy"
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                    ) : null;
                  })()}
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
                    {proj.sceneCount} esc · {formatTimecode(proj.targetDurationSec)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : null}

      {hasAnyProjects ? (
        <FloatingActionButton ariaLabel="Nuevo proyecto" onClick={onNewProject} />
      ) : null}

      <ProjectActionsSheet project={actionsProject} onClose={() => setActionsProject(null)} />
    </div>
  );
}
