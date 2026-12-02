import { CircleDot, Clapperboard, LayoutGrid, StickyNote } from 'lucide-react';
import { cn } from '@/lib/utils';

export type RootTab = 'projects' | 'library' | 'new' | 'editor';

export interface BottomTabBarProps {
  active: RootTab;
  onSelect: (tab: RootTab) => void;
}

const ITEMS: Array<{
  id: RootTab;
  label: string;
  icon: typeof StickyNote;
}> = [
  { id: 'projects', label: 'Proyectos', icon: StickyNote },
  { id: 'library', label: 'Librería', icon: LayoutGrid },
  { id: 'new', label: 'Nuevo', icon: CircleDot },
  { id: 'editor', label: 'Editor', icon: Clapperboard },
];

export function BottomTabBar({ active, onSelect }: BottomTabBarProps) {
  return (
    <nav
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.06] bg-background/94 backdrop-blur-lg pb-[env(safe-area-inset-bottom)]"
    >
      <div className="mx-auto grid h-14 w-full max-w-md grid-cols-4">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              onClick={() => onSelect(item.id)}
              className={cn(
                'flex flex-col items-center justify-center gap-0.5 transition-[transform,color] duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer',
                isActive ? 'text-white' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-5.5" strokeWidth={isActive ? 2.1 : 1.7} />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
