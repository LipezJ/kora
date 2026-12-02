import { ArrowUpDown, CircleDot, LayoutGrid, Library, StickyNote, Tag } from 'lucide-react';
import { cn } from '@/lib/utils';

export type RootTab = 'projects' | 'ideas' | 'new' | 'library' | 'brands';

export interface BottomTabBarProps {
  active: Exclude<RootTab, 'new'>;
  onSelect: (tab: RootTab) => void;
}

const ITEMS: Array<{
  id: RootTab;
  label: string;
  icon: typeof LayoutGrid;
}> = [
  { id: 'projects', label: 'Proyectos', icon: LayoutGrid },
  { id: 'ideas', label: 'Ideas', icon: StickyNote },
  { id: 'new', label: 'Nuevo proyecto', icon: CircleDot },
  { id: 'library', label: 'Librería', icon: Library },
  { id: 'brands', label: 'Marcas', icon: Tag },
];

export { ArrowUpDown };

export function BottomTabBar({ active, onSelect }: BottomTabBarProps) {
  return (
    <nav
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.06] bg-background/95 backdrop-blur-lg pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="mx-auto grid h-14 w-full max-w-md grid-cols-5">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = item.id !== 'new' && active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelect(item.id)}
              className={cn(
                'flex items-center justify-center transition-[transform,color] duration-150 ease-[var(--ease-out)] active:scale-[0.9] cursor-pointer',
                isActive ? 'text-white' : 'text-[#6e6e78]',
              )}
            >
              <Icon
                className={cn(item.id === 'new' ? 'size-6' : 'size-5.5')}
                strokeWidth={isActive ? 2.15 : 1.75}
              />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
