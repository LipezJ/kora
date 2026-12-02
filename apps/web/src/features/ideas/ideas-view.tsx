import { FileText, Link2, Plus, StickyNote } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';

type IdeaCategory = 'briefs' | 'scripts' | 'references';

export interface IdeasViewProps {
  onNewProject: () => void;
}

export function IdeasView({ onNewProject }: IdeasViewProps) {
  const [category, setCategory] = useState<IdeaCategory>('scripts');

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-md flex-col px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top,0px))]">
      {/* Header (Pages 13 & 20) */}
      <header className="flex h-11 items-center justify-between">
        <h1 className="text-[28px] font-bold leading-none tracking-tight">Ideas</h1>
        <div
          aria-hidden
          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#c98ca7] text-xs font-bold text-[#141013]"
        >
          V
        </div>
      </header>

      {/* 3 Category Square Buttons: Briefs / Guiones / Referencias */}
      <div className="mt-4 flex items-center gap-3">
        {(
          [
            { id: 'briefs', label: 'Briefs', icon: FileText },
            { id: 'scripts', label: 'Guiones', icon: StickyNote },
            { id: 'references', label: 'Referencias', icon: Link2 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = category === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setCategory(item.id)}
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
                {item.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Empty State (Page 20 exact) */}
      <section className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="relative mb-6 flex h-20 w-24 items-center justify-center">
          <div className="absolute left-3 h-14 w-12 -rotate-6 rounded-xl bg-[#4b424c]" />
          <div className="relative flex h-15 w-15 flex-col justify-center gap-1.5 rounded-xl bg-[var(--note-yellow)] px-3">
            <span className="h-[2.5px] w-7 rounded-full bg-[#8f7d3a]" />
            <span className="h-[2.5px] w-5 rounded-full bg-[#8f7d3a]" />
            <span className="h-[2.5px] w-6 rounded-full bg-[#8f7d3a]" />
          </div>
        </div>

        <h2 className="max-w-[260px] text-[19px] font-bold leading-snug tracking-tight">
          Guarda ideas para tu próximo video
        </h2>
        <p className="mt-2 max-w-[270px] text-[13.5px] leading-relaxed text-muted-foreground">
          Anota hooks, pega briefs o guarda reels de referencia. Luego los conviertes en guión.
        </p>

        <button
          type="button"
          onClick={onNewProject}
          className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-white px-6 text-[14px] font-semibold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer"
        >
          <Plus className="size-4" />
          Nueva idea
        </button>
      </section>
    </div>
  );
}
