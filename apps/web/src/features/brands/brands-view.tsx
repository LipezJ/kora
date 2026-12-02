import { Plus } from 'lucide-react';

export interface BrandsViewProps {
  onAddBrand: () => void;
}

export function BrandsView({ onAddBrand }: BrandsViewProps) {
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-md flex-col px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))]">
      {/* Header (Pages 18 & 24) */}
      <header className="flex h-11 items-center justify-between">
        <h1 className="text-[28px] font-bold leading-none tracking-tight">Marcas</h1>
        <div
          aria-hidden
          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#c98ca7] text-xs font-bold text-[#141013]"
        >
          V
        </div>
      </header>

      {/* Empty State (Page 24 exact) */}
      <section className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="mb-6 flex h-16 w-22 flex-col justify-between rounded-2xl border border-white/15 bg-card p-3">
          <div className="flex items-start gap-2.5">
            <span className="h-6 w-6 rounded-md bg-white/90" />
            <div className="flex flex-1 flex-col gap-1.5 pt-1">
              <span className="h-[2.5px] w-full rounded-full bg-white/45" />
              <span className="h-[2.5px] w-2/3 rounded-full bg-white/25" />
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ff7833]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#9d8cff]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#fce588]" />
          </div>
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
          className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-white px-6 text-[14px] font-semibold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
        >
          <Plus className="size-4" />
          Añadir marca
        </button>
      </section>
    </div>
  );
}
