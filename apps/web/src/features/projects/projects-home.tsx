import { Clock, Film, Plus, Sparkles } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { useStudio } from '@/store/studio-context';

export interface ProjectsHomeProps {
  serverOnline: boolean | null;
  onNewProject: () => void;
  onOpenProject: (projectId: string) => void;
  onOpenDemoEditor: () => void;
}

export function ProjectsHome({
  serverOnline,
  onNewProject,
  onOpenProject,
  onOpenDemoEditor,
}: ProjectsHomeProps) {
  const { state, refreshProjects } = useStudio();

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))]">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight">Proyectos</h1>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span
              className={
                serverOnline === false
                  ? 'h-1.5 w-1.5 rounded-full bg-destructive'
                  : serverOnline
                    ? 'h-1.5 w-1.5 rounded-full bg-[var(--status-ready)]'
                    : 'h-1.5 w-1.5 rounded-full bg-muted-foreground'
              }
            />
            <span>{serverOnline ? 'Kora conectado' : serverOnline === false ? 'Sin servidor' : 'Conectando...'}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onNewProject}
          aria-label="Nuevo proyecto"
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-semibold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
        >
          <Plus className="size-4" />
          Nuevo
        </button>
      </header>

      {/* Quick jump card to inspect the Editor shell */}
      <button
        type="button"
        onClick={onOpenDemoEditor}
        className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--ai-border)] bg-ai-surface p-4 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ai/20 text-ai">
            <Sparkles className="size-5" />
          </span>
          <div>
            <div className="text-sm font-semibold text-white">Explorar flujo completo</div>
            <div className="text-xs text-muted-foreground">
              Brief 1/3 → Guion 2/3 → Escenas 3/3 → Editor 9:16
            </div>
          </div>
        </div>
      </button>

      {state.projects.length === 0 ? (
        <section className="flex flex-col items-center gap-3 rounded-[24px] border border-dashed border-white/12 bg-card/60 px-6 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-secondary text-foreground">
            <Film className="size-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold">Empieza tu próximo video</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Pega el brief, suma los clips que te entregaron y arma el guion por escenas en
              segundos.
            </p>
          </div>
          <Button size="cta" className="mt-2 max-w-[240px]" onClick={onNewProject}>
            <Sparkles className="size-4" />
            Nuevo proyecto
          </Button>
        </section>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {state.projects.map((proj) => (
            <button
              key={proj.id}
              type="button"
              onClick={() => onOpenProject(proj.id)}
              className="flex flex-col overflow-hidden rounded-[20px] border border-white/[0.07] bg-card text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
            >
              <div className="flex aspect-[9/11] w-full items-end bg-gradient-to-b from-[#2c2535] to-[#17161c] p-3">
                <span className="rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white">
                  {proj.status}
                </span>
              </div>
              <div className="p-3">
                <div className="truncate text-[13px] font-semibold">{proj.title}</div>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span>{proj.sceneCount} escenas</span>
                  <span className="inline-flex items-center gap-0.5">
                    <Clock className="size-3" />
                    {proj.targetDurationSec}s
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
