import { ArrowDown, FilmSlate, X } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useStudio } from '@/store/studio-context';

export function EditorExport({ projectId, poster }: { projectId: string; poster?: string }) {
  const { api } = useStudio();
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [download, setDownload] = useState<string>();
  const [error, setError] = useState<string>();
  const starting = useRef(false);
  const gradientId = useId();

  useEffect(() => {
    if (!running) return;
    let disposed = false;
    async function readProgress() {
      try {
        const { exports } = await api.listExports(projectId);
        const active = exports.find((job) => job.status === 'rendering');
        if (!disposed && active) setProgress((previous) => Math.max(previous, active.progressPct));
      } catch {
        // The original request provides the terminal result even if polling fails.
      }
    }
    const timer = window.setInterval(() => void readProgress(), 750);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [api, projectId, running]);

  async function start() {
    setOpen(true);
    if (starting.current) return;
    starting.current = true;
    setProgress(0);
    setError(undefined);
    setDownload(undefined);
    setRunning(true);
    try {
      const { job } = await api.startExport(projectId, { resolution: '1080p', fps: 30 });
      setDownload(api.getExportDownloadUrl(projectId, job.id));
      setProgress(100);
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : '';
      setError(detail.startsWith('Export render failed') || !detail
        ? 'No se pudo procesar el video. Puedes reintentar la exportación.'
        : detail.slice(0, 180));
    } finally {
      starting.current = false;
      setRunning(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => download || running || error ? setOpen(true) : void start()}
        className="h-9 touch-manipulation rounded-full border border-border bg-secondary px-3.5 text-xs font-semibold text-foreground active:scale-[0.97]"
      >
        {running ? 'Exportando' : download ? 'Exportación' : 'Exportar'}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showClose={false}
          className="dark inset-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col overflow-y-auto overscroll-contain rounded-none border-0 bg-background p-0 text-foreground shadow-none"
        >
          <header className="shrink-0 px-4 pb-1 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Volver al editor"
              className="grid size-11 touch-manipulation place-items-center rounded-full text-foreground active:scale-[0.97] active:bg-accent"
            >
              <X size={25} weight="bold" />
            </button>
          </header>
          <div className="mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col items-center px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[clamp(12px,5dvh,52px)] text-center">
            {running ? (
              <>
                <DialogTitle className="sr-only">Exportando video</DialogTitle>
                <div
                  role="progressbar"
                  aria-label="Exportando video"
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="text-5xl font-semibold leading-none tracking-[-0.06em] tabular-nums"
                >
                  {progress}%
                </div>
              </>
            ) : (
              <DialogTitle className="text-3xl font-semibold tracking-tight">
                {download ? 'Video listo' : 'No se pudo exportar'}
              </DialogTitle>
            )}
            <DialogDescription className="mt-3 max-w-sm text-sm leading-relaxed text-muted-foreground">
              {running ? 'Puedes volver al editor mientras se exporta.' : download ? 'MP4 · 1080p · 30 fps' : error}
            </DialogDescription>
            <div className="relative mt-[clamp(20px,6dvh,60px)] aspect-[9/16] w-[min(74vw,32dvh,300px)] shrink-0">
              <div className="absolute inset-[5.5%] overflow-hidden rounded-[clamp(12px,4vw,24px)] bg-card">
                {poster ? <img src={poster} alt="" className="size-full object-cover" /> :
                  <FilmSlate className="absolute left-1/2 top-1/2 size-10 -translate-x-1/2 -translate-y-1/2 text-muted-foreground" />}
              </div>
              <svg viewBox="0 0 270 480" fill="none" className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                    <stop stopColor="var(--ai)" />
                    <stop offset="0.62" stopColor="var(--track-caption)" />
                    <stop offset="1" stopColor="var(--note-pink)" />
                  </linearGradient>
                </defs>
                <path
                  d="M135 5H230Q265 5 265 40V440Q265 475 230 475H40Q5 475 5 440V40Q5 5 40 5H135Z"
                  className="stroke-accent"
                  strokeWidth="8"
                />
                {(running || download) && progress > 0 && (
                  <path
                    d="M135 5H230Q265 5 265 40V440Q265 475 230 475H40Q5 475 5 440V40Q5 5 40 5H135Z"
                    pathLength="100"
                    stroke={`url(#${gradientId})`}
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={100}
                    strokeDashoffset={100 - progress}
                    className="transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none"
                  />
                )}
              </svg>
            </div>
            {!running && (
              <div className="mt-6 flex flex-wrap justify-center gap-2 pb-2">
                {download && (
                  <a href={download} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ai px-4 text-sm font-semibold text-background">
                    <ArrowDown size={17} /> Descargar MP4
                  </a>
                )}
                <button type="button" onClick={() => void start()} className="min-h-11 touch-manipulation rounded-full border border-border px-4 text-sm font-semibold active:bg-accent">
                  {download ? 'Exportar de nuevo' : 'Reintentar'}
                </button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
