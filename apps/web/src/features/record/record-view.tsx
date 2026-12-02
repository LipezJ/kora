import { CircleDot } from 'lucide-react';

export function RecordView() {
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-md flex-col px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))]">
      <header className="flex h-11 items-center justify-between">
        <h1 className="text-[28px] font-bold leading-none tracking-tight">Grabar</h1>
      </header>

      <section className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-white/15 bg-card text-foreground">
          <CircleDot className="size-7" strokeWidth={1.75} />
        </div>
        <h2 className="text-[19px] font-bold tracking-tight">En construcción</h2>
        <p className="mt-2 max-w-[260px] text-[13.5px] leading-relaxed text-muted-foreground">
          Aquí podrás abrir la cámara y grabar tus tomas directamente.
        </p>
      </section>
    </div>
  );
}
