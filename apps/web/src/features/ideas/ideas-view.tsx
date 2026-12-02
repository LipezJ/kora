import type { Idea, IdeaKind } from '@kora/shared';
import {
  FileText,
  LinkSimple as Link2,
  MagnifyingGlass as Search,
  NoteBlank,
  PencilSimple,
  Plus,
  PlusSquare,
  Trash,
  X,
} from '@phosphor-icons/react';
import {
  createMenuController,
  Menu,
  MenuContent,
  MenuContextTrigger,
  MenuItem,
} from '@ui-sdk/react/menu';
import { useEffect, useMemo, useState } from 'react';
import { KoraSettingsButton } from '@/components/layout/kora-settings-button';
import { IdeasEmptyIcon } from '@/components/ui/empty-state-icons';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';
import { IdeaBriefForm, IdeaReferenceSetForm, IdeaScriptForm } from './idea-forms';
import { formatRelativeDate, NewScriptIdeaSheet } from './idea-pickers';

const STICKY_COLORS = ['#D9D2FF', '#F8C6D4', '#FCE588', '#B8EED0'] as const;

function mediaBasename(path?: string): string | null {
  if (!path) return null;
  const parts = path.split('/');
  return parts[parts.length - 1] || null;
}

export interface IdeasViewProps {
  onProjectCreatedFromIdea: (projectId: string, title: string, startStep: 1 | 2) => void;
}

type ActiveForm =
  | null
  | { kind: 'brief'; idea?: Idea }
  | { kind: 'script'; idea?: Idea; linkedBrief?: Idea }
  | { kind: 'reference'; idea?: Idea };

export function IdeasView({ onProjectCreatedFromIdea }: IdeasViewProps) {
  const { state, api, refreshIdeas, refreshBrands, deleteIdea, convertIdeaToProject } =
    useStudio();
  const [tab, setTab] = useState<IdeaKind>('brief');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeForm, setActiveForm] = useState<ActiveForm>(null);
  const [newScriptSheetOpen, setNewScriptSheetOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const menuController = useMemo(() => createMenuController<Idea>(), []);

  useEffect(() => {
    void refreshIdeas();
    void refreshBrands();
  }, [refreshIdeas, refreshBrands]);

  const brandName = (brandId?: string) =>
    brandId ? state.brands.find((b) => b.id === brandId)?.name ?? 'Sin marca' : 'Sin marca';

  const briefIdeas = state.ideas.filter((i) => i.kind === 'brief');
  const tabIdeas = state.ideas.filter((i) => {
    if (i.kind !== tab) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return `${i.title} ${i.text} ${i.notes}`.toLowerCase().includes(q);
  });

  const handleUseInProject = async (idea: Idea) => {
    try {
      const res = await convertIdeaToProject(idea.id);
      onProjectCreatedFromIdea(res.projectId, res.title, res.startStep);
    } catch (err) {
      toast.error('No se pudo crear el proyecto', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteIdea = async (idea: Idea) => {
    try {
      await deleteIdea(idea.id);
      toast.info('Eliminado de Ideas');
    } catch (err) {
      toast.error('No se pudo eliminar', err instanceof Error ? err.message : undefined);
    }
  };

  const handleOpenCreate = () => {
    if (tab === 'brief') {
      setActiveForm({ kind: 'brief' });
    } else if (tab === 'script') {
      setNewScriptSheetOpen(true);
    } else {
      setActiveForm({ kind: 'reference' });
    }
  };

  if (activeForm?.kind === 'brief') {
    return (
      <IdeaBriefForm
        initialIdea={activeForm.idea}
        onClose={() => setActiveForm(null)}
        onSaved={() => setActiveForm(null)}
      />
    );
  }

  if (activeForm?.kind === 'script') {
    return (
      <IdeaScriptForm
        initialIdea={activeForm.idea}
        linkedBrief={activeForm.linkedBrief}
        onClose={() => setActiveForm(null)}
        onSaved={() => setActiveForm(null)}
      />
    );
  }

  if (activeForm?.kind === 'reference') {
    return (
      <IdeaReferenceSetForm
        initialIdea={activeForm.idea}
        onClose={() => setActiveForm(null)}
        onSaved={() => setActiveForm(null)}
      />
    );
  }

  const emptyCopy =
    tab === 'brief'
      ? {
          title: 'Guarda briefs antes de grabar',
          body: 'Anótalos aquí con su marca y referencias para convertirlos en proyecto con un toque.',
          cta: 'Nuevo brief',
        }
      : tab === 'script'
        ? {
            title: 'Tus guiones reutilizables',
            body: 'Crea guiones desde cero o ligados a un brief para empezar a grabar más rápido.',
            cta: 'Nuevo guión',
          }
        : {
            title: 'Arma conjuntos de referencias',
            body: 'Agrupa links de Reels, PDFs e imágenes para reutilizarlos en cualquier brief.',
            cta: 'Nuevo conjunto',
          };

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] w-full flex-col px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))] sm:px-6">
      {/* Header (Pages 41, 43, 47) */}
      {searchOpen ? (
        <header className="flex h-11 items-center gap-2.5">
          <div className="flex h-10 flex-1 items-center gap-2 rounded-full border border-border bg-card px-3.5">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar en Ideas..."
              className="w-full bg-transparent text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none"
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
          <h1 className="text-[28px] font-bold leading-none tracking-tight">Ideas</h1>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Buscar en Ideas"
              onClick={() => setSearchOpen(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.94] cursor-pointer"
            >
              <Search className="size-5" />
            </button>
            <KoraSettingsButton />
          </div>
        </header>
      )}

      {/* 3 Category Icon Tabs (Pages 41, 43, 47 exact) */}
      <div className="mt-4 flex items-center gap-4">
        {(
          [
            { id: 'brief', label: 'Briefs', icon: FileText },
            { id: 'script', label: 'Guiones', icon: NoteBlank },
            { id: 'reference', label: 'Referencias', icon: Link2 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className="flex flex-col items-center gap-1.5 cursor-pointer"
            >
              <span
                className={cn(
                  'flex h-13 w-13 items-center justify-center rounded-2xl border transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.94]',
                  active
                    ? 'border-foreground bg-card text-foreground'
                    : 'border-border bg-card/80 text-muted-foreground',
                )}
              >
                <Icon className="size-5" />
              </span>
              <span
                className={cn(
                  'text-[12px]',
                  active ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground',
                )}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Empty State */}
      {!state.ideasLoading && tabIdeas.length === 0 ? (
        <section className="flex flex-1 flex-col items-center px-6 pt-[15dvh] text-center">
          <div className="mb-5 flex h-24 items-center justify-center">
            <IdeasEmptyIcon />
          </div>
          <h2 className="max-w-[260px] text-[19px] font-bold leading-snug tracking-tight">
            {emptyCopy.title}
          </h2>
          <p className="mt-2 max-w-[280px] text-[13.5px] leading-relaxed text-muted-foreground">
            {emptyCopy.body}
          </p>
          <button
            type="button"
            onClick={handleOpenCreate}
            className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary px-6 text-[14px] font-semibold text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
          >
            <Plus className="size-4" />
            {emptyCopy.cta}
          </button>
        </section>
      ) : null}

      {/* Grid of Ideas (Pages 41, 43, 47 exact) */}
      {tabIdeas.length > 0 ? (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {tabIdeas.map((idea, idx) => {
            if (tab === 'brief') {
              return (
                <MenuContextTrigger
                  key={idea.id}
                  controller={menuController}
                  payload={idea}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (menuOpen) return;
                    setActiveForm({ kind: 'brief', idea });
                  }}
                  className="flex min-h-[168px] flex-col justify-between rounded-[22px] border border-border bg-card p-4 text-left select-none transition-transform duration-200 ease-[var(--ease-out)] active:scale-[0.97] data-[holding]:scale-[0.97] data-[open]:relative data-[open]:z-50 data-[open]:scale-[1.02] data-[open]:shadow-2xl cursor-pointer"
                >
                  <p className="line-clamp-5 text-[14.5px] font-medium leading-snug text-foreground">
                    {idea.text || idea.title}
                  </p>
                  <div className="mt-4 flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                    <span className="truncate">{brandName(idea.brandId)}</span>
                    <span className="shrink-0">{formatRelativeDate(idea.updatedAt)}</span>
                  </div>
                </MenuContextTrigger>
              );
            }

            if (tab === 'script') {
              const bg = idea.noteColor ?? STICKY_COLORS[idx % STICKY_COLORS.length];
              const firstSpoken = idea.scenes[0]?.spokenText;
              return (
                <MenuContextTrigger
                  key={idea.id}
                  controller={menuController}
                  payload={idea}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (menuOpen) return;
                    setActiveForm({ kind: 'script', idea });
                  }}
                  style={{ backgroundColor: bg }}
                  className="relative flex min-h-[168px] flex-col justify-between overflow-hidden rounded-[22px] p-4 text-left text-[#151214] select-none transition-transform duration-200 ease-[var(--ease-out)] active:scale-[0.97] data-[holding]:scale-[0.97] data-[open]:relative data-[open]:z-50 data-[open]:scale-[1.02] data-[open]:shadow-2xl cursor-pointer"
                >
                  <p className="line-clamp-5 text-[14.5px] font-semibold leading-snug">
                    {idea.title}
                    {firstSpoken ? `. “${firstSpoken}”` : ''}
                  </p>
                  <div className="mt-4 flex items-center justify-between gap-2 text-[11.5px] font-medium opacity-75">
                    <span>
                      {idea.scenes.length} {idea.scenes.length === 1 ? 'escena' : 'escenas'}
                    </span>
                    <span>{formatRelativeDate(idea.updatedAt)}</span>
                  </div>
                  {/* Folded sticky-note corner (Page 43 exact) */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 right-0 h-5 w-5 rounded-tl-lg bg-black/14"
                  />
                </MenuContextTrigger>
              );
            }

            // Tab: Referencias (Reference Sets — Page 47 exact)
            return (
              <MenuContextTrigger
                key={idea.id}
                controller={menuController}
                payload={idea}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (menuOpen) return;
                  setActiveForm({ kind: 'reference', idea });
                }}
                className="flex flex-col gap-3 rounded-[22px] border border-border bg-card p-3 text-left select-none transition-transform duration-200 ease-[var(--ease-out)] active:scale-[0.97] data-[holding]:scale-[0.97] data-[open]:relative data-[open]:z-50 data-[open]:scale-[1.02] data-[open]:shadow-2xl cursor-pointer"
              >
                <div className="grid grid-cols-3 gap-1.5">
                  {idea.items.slice(0, 3).map((item) => {
                    const thumb = mediaBasename(item.thumbnailPath);
                    const thumbUrl = thumb ? api.getIdeaAssetUrl(thumb) : null;
                    return (
                      <div
                        key={item.id}
                        className="flex aspect-[9/14] items-center justify-center overflow-hidden rounded-xl bg-secondary text-muted-foreground"
                      >
                        {thumbUrl ? (
                          <img
                            src={thumbUrl}
                            alt={item.label}
                            className="h-full w-full object-cover"
                          />
                        ) : item.kind === 'pdf' ? (
                          <FileText className="size-4" />
                        ) : (
                          <Link2 className="size-4" />
                        )}
                      </div>
                    );
                  })}
                  {idea.items.length === 0 ? (
                    <div className="col-span-3 flex aspect-[3/2] items-center justify-center rounded-xl bg-secondary/70 text-muted-foreground">
                      <Link2 className="size-5" />
                    </div>
                  ) : null}
                </div>
                <div className="min-w-0 px-0.5">
                  <div className="truncate text-[14px] font-semibold">{idea.title}</div>
                  <div className="text-[11.5px] text-muted-foreground">
                    {idea.items.length}{' '}
                    {idea.items.length === 1 ? 'referencia' : 'referencias'}
                  </div>
                </div>
              </MenuContextTrigger>
            );
          })}
        </div>
      ) : null}

      {/* Full-screen blur backdrop behind elevated card */}
      {menuOpen ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-40 bg-black/60 backdrop-blur-md transition-opacity duration-200 ease-[var(--ease-out)] [@starting-style]:opacity-0"
        />
      ) : null}

      {/* Pointer-anchored Context Menu for Ideas */}
      <Menu
        controller={menuController}
        onOpenChange={(open) => {
          setMenuOpen(open);
          if (open && 'vibrate' in navigator) {
            try {
              navigator.vibrate(10);
            } catch {
              // ignore
            }
          }
        }}
      >
        <MenuContent<Idea>
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className="z-[60] flex w-[224px] flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-popover/96 shadow-2xl backdrop-blur-xl outline-none transition-[transform,opacity] duration-200 ease-[var(--ease-out)] [@starting-style]:scale-95 [@starting-style]:opacity-0"
        >
          {(contentState) => {
            const idea = contentState.payload;
            if (!idea) return null;
            return (
              <>
                <MenuItem
                  value="use"
                  label="Usar en proyecto"
                  onSelect={() => void handleUseInProject(idea)}
                  className="flex h-12 items-center justify-between px-4 text-[15px] font-medium text-foreground outline-none transition-colors data-[highlighted]:bg-secondary/70 cursor-pointer"
                >
                  <span>Usar en proyecto</span>
                  <PlusSquare className="size-4.5 text-foreground/85" />
                </MenuItem>
                <MenuItem
                  value="edit"
                  label="Editar"
                  onSelect={() => setActiveForm({ kind: idea.kind, idea } as ActiveForm)}
                  className="flex h-12 items-center justify-between px-4 text-[15px] font-medium text-foreground outline-none transition-colors data-[highlighted]:bg-secondary/70 cursor-pointer"
                >
                  <span>Editar</span>
                  <PencilSimple className="size-4.5 text-foreground/85" />
                </MenuItem>
                <MenuItem
                  value="delete"
                  label="Eliminar"
                  destructive
                  onSelect={() => void handleDeleteIdea(idea)}
                  className="flex h-12 items-center justify-between px-4 text-[15px] font-medium text-destructive outline-none transition-colors data-[highlighted]:bg-destructive/12 cursor-pointer"
                >
                  <span>Eliminar</span>
                  <Trash className="size-4.5" />
                </MenuItem>
              </>
            );
          }}
        </MenuContent>
      </Menu>

      {/* Floating + FAB */}
      {tabIdeas.length > 0 ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-30 flex w-full justify-end px-4 sm:px-6">
          <button
            type="button"
            aria-label={emptyCopy.cta}
            onClick={handleOpenCreate}
            className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-xl transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
          >
            <Plus className="size-6" />
          </button>
        </div>
      ) : null}

      {/* New Script Idea Sheet (Pages 44 & 45 exact) */}
      <NewScriptIdeaSheet
        open={newScriptSheetOpen}
        onOpenChange={setNewScriptSheetOpen}
        briefIdeas={briefIdeas}
        brands={state.brands}
        onFromScratch={() => setActiveForm({ kind: 'script' })}
        onFromBrief={(brief) => setActiveForm({ kind: 'script', linkedBrief: brief })}
      />
    </div>
  );
}
