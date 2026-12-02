import { Books, NoteBlank, Record, SquaresFour, Tag } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';

export type RootTab = 'projects' | 'ideas' | 'record' | 'library' | 'brands';

export interface BottomTabBarProps {
  active: RootTab;
  onSelect: (tab: RootTab) => void;
}

const ITEMS = [
  { id: 'projects' as const, label: 'Proyectos', icon: SquaresFour },
  { id: 'ideas' as const, label: 'Ideas', icon: NoteBlank },
  { id: 'record' as const, label: 'Grabar', icon: Record },
  { id: 'library' as const, label: 'Librería', icon: Books },
  { id: 'brands' as const, label: 'Marcas', icon: Tag },
];

export function BottomTabBar({ active, onSelect }: BottomTabBarProps) {
  return (
    <nav
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur-lg pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="mx-auto grid h-14 w-full max-w-md grid-cols-5">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelect(item.id)}
              className={cn(
                'flex items-center justify-center transition-[transform,color] duration-150 ease-[var(--ease-out)] active:scale-[0.9] cursor-pointer',
                isActive ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              <Icon
                className={cn(item.id === 'record' ? 'size-6.5' : 'size-6')}
                weight={isActive ? 'fill' : 'bold'}
              />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
