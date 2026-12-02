import { ArrowClockwise, CaretLeft, Check, X } from '@phosphor-icons/react';
import * as React from 'react';
import { cn } from '@/lib/utils';

export type WizardStage = 1 | 2 | 3;

export interface WizardHeaderProps {
  title: string;
  subtitle?: string;
  step: WizardStage;
  leftAction?: 'close' | 'back';
  onLeftAction: () => void;
  onSelectStep?: (step: WizardStage) => void;
  completedSteps?: Partial<Record<WizardStage, boolean>>;
  disabledSteps?: Partial<Record<WizardStage, boolean>>;
  rightSlot?: React.ReactNode;
  showRefresh?: boolean;
  onRefresh?: () => void;
  /** When returning from an existing editor draft, hide the 3-step creation tabs and show a clean "Volver al editor" header. */
  returnToEditor?: () => void;
}

const STAGE_TABS: Array<{ step: WizardStage; label: string }> = [
  { step: 1, label: 'Brief' },
  { step: 2, label: 'Guión' },
  { step: 3, label: 'Tomas' },
];

export function WizardHeader({
  title,
  subtitle,
  step,
  leftAction = 'close',
  onLeftAction,
  onSelectStep,
  completedSteps,
  disabledSteps,
  rightSlot,
  showRefresh,
  onRefresh,
  returnToEditor,
}: WizardHeaderProps) {
  const sectionLabel = STAGE_TABS.find((t) => t.step === step)?.label ?? title;

  if (returnToEditor) {
    return (
      <header className="sticky top-0 z-30 border-b border-border bg-background/92 backdrop-blur-md pt-[env(safe-area-inset-top,0px)]">
        <div className="mx-auto flex h-13 w-full max-w-3xl items-center justify-between gap-2 px-4 sm:px-6">
          <button
            type="button"
            onClick={returnToEditor}
            className="inline-flex h-9 items-center gap-1 rounded-full pr-2.5 pl-1.5 text-[14px] font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary active:scale-[0.95] cursor-pointer"
          >
            <CaretLeft className="size-4.5" weight="bold" />
            <span>Volver al editor</span>
          </button>

          <h1 className="truncate text-[15px] font-semibold leading-tight tracking-tight text-foreground">
            {sectionLabel}
          </h1>

          <div className="flex h-9 min-w-[72px] items-center justify-end">
            {rightSlot ?? <span aria-hidden="true" />}
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/92 backdrop-blur-md pt-[env(safe-area-inset-top,0px)]">
      <div className="mx-auto flex h-13 w-full max-w-3xl items-center justify-between gap-2 px-4 sm:px-6">
        <button
          type="button"
          onClick={onLeftAction}
          aria-label={leftAction === 'close' ? 'Cerrar' : 'Volver'}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary active:scale-[0.94] cursor-pointer"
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
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary active:scale-[0.94] cursor-pointer"
            >
              <ArrowClockwise className="size-5" weight="bold" />
            </button>
          ) : (
            <span className="w-9" aria-hidden="true" />
          )}
        </div>
      </div>

      {/* Unified Brief | Guión | Tomas navigation tabs (Pages 01, 04, 06, 07) */}
      <nav
        aria-label="Pasos del proyecto"
        className="mx-auto grid w-full max-w-3xl grid-cols-3 px-4 sm:px-6"
      >
        {STAGE_TABS.map((tab) => {
          const active = tab.step === step;
          const done = Boolean(completedSteps?.[tab.step]);
          const disabled = Boolean(disabledSteps?.[tab.step]) && !active;
          return (
            <button
              key={tab.step}
              type="button"
              disabled={disabled}
              onClick={() => !disabled && onSelectStep?.(tab.step)}
              className={cn(
                'relative flex h-10 items-center justify-center gap-1.5 text-[14px] transition-colors duration-150 ease-[var(--ease-out)]',
                active
                  ? 'font-semibold text-foreground cursor-pointer'
                  : disabled
                    ? 'font-medium text-muted-foreground/50 cursor-default'
                    : 'font-medium text-muted-foreground hover:text-foreground cursor-pointer',
              )}
            >
              {done ? <Check className="size-3.5 text-[#22c55e]" weight="bold" /> : null}
              <span>{tab.label}</span>
              {active ? (
                <span className="absolute inset-x-6 bottom-0 h-[2px] rounded-full bg-foreground" />
              ) : null}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
