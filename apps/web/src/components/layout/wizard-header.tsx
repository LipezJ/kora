import { ArrowClockwise, CaretLeft, X } from '@phosphor-icons/react';
import * as React from 'react';
import { cn } from '@/lib/utils';

export interface WizardHeaderProps {
  title: string;
  subtitle?: string;
  step: 1 | 2 | 3;
  leftAction?: 'close' | 'back';
  onLeftAction: () => void;
  rightSlot?: React.ReactNode;
  showRefresh?: boolean;
  onRefresh?: () => void;
}

export function WizardHeader({
  title,
  subtitle,
  step,
  leftAction = 'back',
  onLeftAction,
  rightSlot,
  showRefresh,
  onRefresh,
}: WizardHeaderProps) {
  return (
    <header className="sticky top-0 z-30 bg-background/92 backdrop-blur-md pt-[env(safe-area-inset-top,0px)]">
      <div className="flex h-13 w-full items-center justify-between gap-2 px-4 sm:px-6">
        <button
          type="button"
          onClick={onLeftAction}
          aria-label={leftAction === 'close' ? 'Cerrar' : 'Volver'}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white/8 active:scale-[0.94] cursor-pointer"
        >
          {leftAction === 'close' ? (
            <X className="size-5" weight="bold" />
          ) : (
            <CaretLeft className="size-5" weight="bold" />
          )}
        </button>

        <div className="min-w-0 flex-1 text-center">
          <h1 className="truncate text-[15px] font-semibold leading-tight tracking-tight">
            {title}
          </h1>
          {subtitle ? (
            <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>

        <div className="flex h-9 min-w-9 items-center justify-end">
          {rightSlot ? (
            rightSlot
          ) : showRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Regenerar"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white/8 active:scale-[0.94] cursor-pointer"
            >
              <ArrowClockwise className="size-5" weight="bold" />
            </button>
          ) : (
            <span className="text-xs font-medium text-muted-foreground">{step}/3</span>
          )}
        </div>
      </div>

      {/* 3-segment thin progress bar */}
      <div className="grid w-full grid-cols-3 gap-1.5 px-4 pb-2.5 sm:px-6">
        {[1, 2, 3].map((idx) => (
          <div
            key={idx}
            className={cn(
              'h-[2.5px] rounded-full transition-colors duration-200 ease-[var(--ease-out)]',
              idx <= step ? 'bg-primary' : 'bg-border',
            )}
          />
        ))}
      </div>
    </header>
  );
}
