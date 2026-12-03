import type { ProjectSummary } from '@kora/shared';
import { PencilSimple, Trash } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { useStudio } from '@/store/studio-context';

export function ProjectActionsSheet({
  project,
  onClose,
}: {
  project: ProjectSummary | null;
  onClose: () => void;
}) {
  const { renameProject, deleteProject } = useStudio();
  const [mode, setMode] = useState<'menu' | 'rename' | 'delete'>('menu');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMode('menu');
    setName(project?.title ?? '');
  }, [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleRename = async () => {
    if (!project || busy) return;
    const clean = name.trim();
    if (!clean) {
      toast.error('Ponle un nombre al proyecto');
      return;
    }
    setBusy(true);
    try {
      await renameProject(clean, project.id);
      toast.success('Nombre actualizado');
      onClose();
    } catch (err) {
      toast.error('No se pudo renombrar', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!project || busy) return;
    setBusy(true);
    try {
      await deleteProject(project.id);
      toast.success('Proyecto eliminado');
      onClose();
    } catch (err) {
      toast.error('No se pudo eliminar', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={project !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="bottom">
        <SheetTitle className="mb-1 truncate text-base font-bold">
          {project?.title ?? 'Proyecto'}
        </SheetTitle>
        {mode === 'menu' ? (
          <div className="flex flex-col gap-1 pb-2 pt-2">
            <button
              type="button"
              onClick={() => setMode('rename')}
              className="flex h-12 items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-foreground transition-colors hover:bg-secondary/70 active:scale-[0.99] cursor-pointer"
            >
              <PencilSimple className="size-5 text-muted-foreground" />
              Renombrar
            </button>
            <button
              type="button"
              onClick={() => setMode('delete')}
              className="flex h-12 items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium text-destructive transition-colors hover:bg-destructive/10 active:scale-[0.99] cursor-pointer"
            >
              <Trash className="size-5" />
              Eliminar proyecto
            </button>
          </div>
        ) : null}
        {mode === 'rename' ? (
          <div className="flex flex-col gap-2.5 pb-2 pt-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="Nombre del proyecto"
              className="h-12 rounded-2xl border border-border bg-background px-4 text-[15px] text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setMode('menu')}
                className="inline-flex h-11 items-center justify-center rounded-2xl border border-border bg-card text-sm font-semibold text-foreground cursor-pointer"
              >
                Atrás
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRename()}
                className="inline-flex h-11 items-center justify-center rounded-2xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50 cursor-pointer"
              >
                Guardar
              </button>
            </div>
          </div>
        ) : null}
        {mode === 'delete' ? (
          <div className="flex flex-col gap-2.5 pb-2 pt-2">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Se eliminará el proyecto con su guion, tomas y borrador. Esta acción no se puede
              deshacer.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setMode('menu')}
                className="inline-flex h-11 items-center justify-center rounded-2xl border border-border bg-card text-sm font-semibold text-foreground cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete()}
                className="inline-flex h-11 items-center justify-center rounded-2xl bg-destructive px-4 text-sm font-semibold text-destructive-foreground disabled:opacity-50 cursor-pointer"
              >
                Eliminar
              </button>
            </div>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
