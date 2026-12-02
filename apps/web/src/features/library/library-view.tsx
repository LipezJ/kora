import type { LibraryCategory } from '@kora/shared';
import { AudioWaveform, Columns2, Plus, Search, Sparkles, Zap } from 'lucide-react';
import { useState } from 'react';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

const FILTERS = ['Todos', 'Lumé', 'Pop', 'Editorial', 'Míos'];

const DEMO_HOOKS = [
  {
    id: '1',
    title: 'Pregunta directa',
    meta: '2,1 s · Pop',
    ai: false,
    bg: 'bg-[#362c27]',
    content: (
      <span className="px-2 text-center text-[13px] font-extrabold leading-tight text-white">
        ¿Esto funciona de verdad?
      </span>
    ),
  },
  {
    id: '2',
    title: 'Secreto editorial',
    meta: '3,0 s · Lumé',
    ai: true,
    bg: 'bg-[#ebe1cf]',
    content: (
      <span className="px-2 text-center font-serif text-[14px] italic leading-tight text-[#1e1b18]">
        Lo que nadie te dice del sérum
      </span>
    ),
  },
  {
    id: '3',
    title: 'Antes / después',
    meta: '1,8 s · Pop',
    ai: false,
    bg: 'bg-[#2a3339]',
    content: (
      <div className="flex flex-col items-center gap-1">
        <span className="-rotate-2 rounded-md bg-[#fce588] px-2 py-0.5 text-[10px] font-black text-[#1d190b]">
          ANTES
        </span>
        <span className="rotate-1 rounded-md bg-[#f8c6d4] px-2 py-0.5 text-[10px] font-black text-[#2d141c]">
          DESPUÉS
        </span>
      </div>
    ),
  },
  {
    id: '4',
    title: 'POV',
    meta: '2,4 s · Míos',
    ai: false,
    bg: 'bg-[#483a5b]',
    content: (
      <div className="px-2 text-center text-white">
        <div className="text-sm font-black">POV:</div>
        <div className="text-[11px] leading-tight opacity-90">tu piel después de 7 días</div>
      </div>
    ),
  },
  {
    id: '5',
    title: 'Lista rápida',
    meta: '2,6 s · Editorial',
    ai: true,
    bg: 'bg-[#2e4035]',
    content: (
      <span className="px-2 text-center text-[12px] font-bold leading-tight text-white">
        3 errores que cometía con mi piel
      </span>
    ),
  },
  {
    id: '6',
    title: 'Interrupción',
    meta: '1,2 s · Pop',
    ai: false,
    bg: 'bg-[#5a3b2e]',
    content: (
      <span className="px-2 text-center text-[13px] font-black leading-tight text-white">
        Para. Mira esto.
      </span>
    ),
  },
];

export function LibraryView() {
  const [category, setCategory] = useState<LibraryCategory>('hook');
  const [filter, setFilter] = useState('Todos');

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))]">
      {/* Header: Librería + Search + Plus (Page 6) */}
      <header className="flex items-center justify-between">
        <h1 className="text-[28px] font-bold tracking-tight">Librería</h1>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Buscar en librería"
            onClick={() => toast.info('Búsqueda en librería', 'Se conecta en Fase 8')}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
          >
            <Search className="size-5" />
          </button>
          <button
            type="button"
            aria-label="Subir recurso"
            onClick={() => toast.info('Subir a librería', 'Se conecta en Fase 8')}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
          >
            <Plus className="size-5.5" />
          </button>
        </div>
      </header>

      {/* Category Square Icons: Hooks / Fondos / Sonidos */}
      <div className="flex items-center gap-3">
        {[
          { id: 'hook' as const, label: 'Hooks', icon: Zap },
          { id: 'background' as const, label: 'Fondos', icon: Columns2 },
          { id: 'sound' as const, label: 'Sonidos', icon: AudioWaveform },
        ].map((cat) => {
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
                  active ? 'border-white text-white' : 'border-white/[0.06] text-muted-foreground',
                )}
              >
                <Icon className="size-5.5" />
              </span>
              <span
                className={cn(
                  'text-xs font-medium',
                  active ? 'text-white' : 'text-muted-foreground',
                )}
              >
                {cat.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Horizontal Filter Pills */}
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        {FILTERS.map((f) => {
          const active = filter === f;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={cn(
                'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                active
                  ? 'bg-white text-[#0b0b0e]'
                  : 'border border-white/[0.07] bg-card text-foreground/85',
              )}
            >
              {f === 'Lumé' ? <span className="h-2 w-2 rounded-full bg-[#f59e0b]" /> : null}
              {f}
            </button>
          );
        })}
      </div>

      {/* AI Banner: Crear hook desde una referencia */}
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--ai-border)] bg-ai-surface p-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ai/20 text-ai">
            <Sparkles className="size-4.5" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-white">
              Crear hook desde una referencia
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              Pega un link o sube un clip
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => toast.info('Crear hook desde referencia', 'Se conecta en Fase 8')}
          className="h-9 shrink-0 rounded-full bg-white px-4 text-xs font-semibold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
        >
          Crear
        </button>
      </div>

      {/* 3-column 9:16 Hook Grid */}
      <div className="grid grid-cols-3 gap-2.5">
        {DEMO_HOOKS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => toast.info(item.title, 'Se aplicará al proyecto en Fase 8')}
            className="flex flex-col gap-1.5 text-left transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
          >
            <div
              className={cn(
                'relative flex aspect-[9/14] w-full items-center justify-center overflow-hidden rounded-2xl border border-white/[0.06]',
                item.bg,
              )}
            >
              {item.ai ? (
                <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-full bg-[#241c3d]/90 px-1.5 py-0.5 text-[9px] font-bold text-[#c7b9ff]">
                  ✦ IA
                </span>
              ) : null}
              {item.content}
            </div>
            <div className="min-w-0 px-0.5">
              <div className="truncate text-[12px] font-semibold leading-tight text-foreground">
                {item.title}
              </div>
              <div className="truncate text-[10px] text-muted-foreground">{item.meta}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
