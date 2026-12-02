import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/lib/utils';

export const Sheet = BaseDialog.Root;
export const SheetTrigger = BaseDialog.Trigger;
export const SheetClose = BaseDialog.Close;

const sheetVariants = cva(
  'fixed z-50 flex flex-col gap-4 border-border bg-card p-5 text-card-foreground shadow-2xl transition-transform duration-200',
  {
    variants: {
      side: {
        bottom:
          'inset-x-0 bottom-0 max-h-[85dvh] rounded-t-2xl border-t pb-[max(1.25rem,env(safe-area-inset-bottom))] data-[starting-style]:translate-y-full data-[ending-style]:translate-y-full',
        right:
          'inset-y-0 right-0 h-full w-[min(24rem,92vw)] border-l data-[starting-style]:translate-x-full data-[ending-style]:translate-x-full',
        left:
          'inset-y-0 left-0 h-full w-[min(20rem,88vw)] border-r data-[starting-style]:-translate-x-full data-[ending-style]:-translate-x-full',
      },
    },
    defaultVariants: {
      side: 'bottom',
    },
  },
);

export interface SheetContentProps
  extends React.ComponentProps<typeof BaseDialog.Popup>,
    VariantProps<typeof sheetVariants> {
  showClose?: boolean;
}

export function SheetContent({
  side = 'bottom',
  showClose = true,
  className,
  children,
  ...props
}: SheetContentProps) {
  return (
    <BaseDialog.Portal>
      <BaseDialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs transition-opacity data-[starting-style]:opacity-0 data-[ending-style]:opacity-0" />
      <BaseDialog.Popup
        data-slot="sheet-content"
        className={cn(sheetVariants({ side }), className)}
        {...props}
      >
        {side === 'bottom' ? (
          <div className="mx-auto -mt-1.5 h-1.5 w-10 shrink-0 rounded-full bg-muted-foreground/30" />
        ) : null}
        {children}
        {showClose ? (
          <BaseDialog.Close
            aria-label="Cerrar panel"
            className="absolute right-3.5 top-3.5 inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
          >
            <X className="size-4" />
          </BaseDialog.Close>
        ) : null}
      </BaseDialog.Popup>
    </BaseDialog.Portal>
  );
}

export function SheetTitle({ className, ...props }: React.ComponentProps<typeof BaseDialog.Title>) {
  return (
    <BaseDialog.Title
      className={cn('text-base font-semibold leading-snug tracking-tight', className)}
      {...props}
    />
  );
}

export function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof BaseDialog.Description>) {
  return (
    <BaseDialog.Description className={cn('text-sm text-muted-foreground', className)} {...props} />
  );
}
