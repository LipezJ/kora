import { MagnifyingGlass as Search, Plus, X } from '@phosphor-icons/react';
import { KoraSettingsButton } from './kora-settings-button';

export interface SearchableTabHeaderProps {
  title: string;
  searchPlaceholder: string;
  searchAriaLabel: string;
  showSearchButton?: boolean;
  extraActions?: React.ReactNode;
  searchOpen: boolean;
  query: string;
  onSearchOpenChange: (open: boolean) => void;
  onQueryChange: (query: string) => void;
}

export function SearchableTabHeader({
  title,
  searchPlaceholder,
  searchAriaLabel,
  showSearchButton = true,
  extraActions,
  searchOpen,
  query,
  onSearchOpenChange,
  onQueryChange,
}: SearchableTabHeaderProps) {
  if (searchOpen) {
    return (
      <header className="flex h-11 items-center gap-2.5">
        <div className="flex h-10 flex-1 items-center gap-2 rounded-full border border-border bg-card px-3.5">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full bg-transparent text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              aria-label="Limpiar"
              onClick={() => onQueryChange('')}
              className="flex h-5 w-5 items-center justify-center rounded-full bg-secondary text-foreground cursor-pointer"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => {
            onSearchOpenChange(false);
            onQueryChange('');
          }}
          className="text-sm font-medium text-foreground cursor-pointer"
        >
          Cancelar
        </button>
      </header>
    );
  }

  return (
    <header className="flex h-11 items-center justify-between">
      <h1 className="text-[28px] font-bold leading-none tracking-tight">{title}</h1>
      <div className="flex items-center gap-1.5">
        {showSearchButton ? (
          <button
            type="button"
            aria-label={searchAriaLabel}
            onClick={() => onSearchOpenChange(true)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.94] cursor-pointer"
          >
            <Search className="size-5" />
          </button>
        ) : null}
        {extraActions}
        <KoraSettingsButton />
      </div>
    </header>
  );
}

export interface FloatingActionButtonProps {
  ariaLabel: string;
  onClick: () => void;
}

export function FloatingActionButton({ ariaLabel, onClick }: FloatingActionButtonProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-30 flex w-full justify-end px-4 sm:px-6">
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={onClick}
        className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-xl transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
      >
        <Plus className="size-6" />
      </button>
    </div>
  );
}
