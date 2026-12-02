import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/lib/utils';

export const Sheet = BaseDialog.Root;
export const SheetTrigger = BaseDialog.Trigger;
export const SheetClose = BaseDialog.Close;

const sheetVariants = cva(
  'fixed z-50 flex flex-col gap-4 border-border bg-[#16161b] text-card-foreground shadow-2xl transition-transform duration-[280ms] ease-[var(--ease-drawer)]',
  {
    variants: {
      side: {
        bottom:
          'inset-x-0 bottom-0 mx-auto max-h-[82dvh] w-full sm:max-w-xl overflow-y-auto overscroll-contain rounded-t-[26px] border-t border-white/10 px-4 sm:px-6 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] data-[starting-style]:translate-y-full data-[ending-style]:translate-y-full',
        right:
          'inset-y-0 right-0 h-full w-[min(24rem,92vw)] border-l p-5 data-[starting-style]:translate-x-full data-[ending-style]:translate-x-full',
        left:
          'inset-y-0 left-0 h-full w-[min(20rem,88vw)] border-r p-5 data-[starting-style]:-translate-x-full data-[ending-style]:-translate-x-full',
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
  showClose = false,
  className,
  children,
  ...props
}: SheetContentProps) {
  return (
    <BaseDialog.Portal>
      <BaseDialog.Backdrop className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] transition-opacity duration-200 ease-[var(--ease-out)] data-[starting-style]:opacity-0 data-[ending-style]:opacity-0" />
      <BaseDialog.Popup
        data-slot="sheet-content"
        className={cn(sheetVariants({ side }), className)}
        {...props}
      >
        {side === 'bottom' ? (
          <div className="mx-auto h-1 w-9 shrink-0 rounded-full bg-white/20" />
        ) : null}
        {children}
        {showClose ? (
          <BaseDialog.Close
            aria-label="Cerrar panel"
            className="absolute right-3.5 top-3.5 inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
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
      className={cn('text-[15px] font-semibold leading-snug tracking-tight', className)}
      {...props}
    />
  );
}

export function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof BaseDialog.Description>) {
  return (
    <BaseDialog.Description className={cn('text-xs text-muted-foreground', className)} {...props} />
  );
}
