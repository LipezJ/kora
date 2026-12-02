import { Drawer as BaseDrawer } from '@base-ui/react/drawer';
import * as React from 'react';
import { cn } from '@/lib/utils';

export function Drawer({
  swipeDirection = 'down',
  ...props
}: React.ComponentProps<typeof BaseDrawer.Root>) {
  return <BaseDrawer.Root swipeDirection={swipeDirection} {...props} />;
}

export const DrawerTrigger = BaseDrawer.Trigger;
export const DrawerClose = BaseDrawer.Close;

export function DrawerContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof BaseDrawer.Popup>) {
  return (
    <BaseDrawer.Portal>
      <BaseDrawer.Backdrop className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] transition-opacity duration-200 ease-[var(--ease-out)] data-[starting-style]:opacity-0 data-[ending-style]:opacity-0" />
      <BaseDrawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center pointer-events-none">
        <BaseDrawer.Popup
          data-slot="drawer-content"
          className={cn(
            'pointer-events-auto flex max-h-[85dvh] w-full sm:max-w-xl flex-col gap-4 overflow-y-auto overscroll-contain rounded-t-[26px] border-t border-border bg-card px-4 sm:px-6 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] text-card-foreground shadow-2xl transition-transform duration-[280ms] ease-[var(--ease-drawer)] data-[swiping]:transition-none data-[starting-style]:translate-y-full data-[ending-style]:translate-y-full',
            className,
          )}
          style={{
            transform: 'translateY(var(--drawer-swipe-movement-y, 0px))',
          }}
          {...props}
        >
          <div className="mx-auto h-1 w-9 shrink-0 rounded-full bg-muted-foreground/30" />
          <BaseDrawer.Content className="flex flex-col gap-4">{children}</BaseDrawer.Content>
        </BaseDrawer.Popup>
      </BaseDrawer.Viewport>
    </BaseDrawer.Portal>
  );
}

export function DrawerTitle({
  className,
  ...props
}: React.ComponentProps<typeof BaseDrawer.Title>) {
  return (
    <BaseDrawer.Title
      className={cn('text-[15px] font-semibold leading-snug tracking-tight', className)}
      {...props}
    />
  );
}

export function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof BaseDrawer.Description>) {
  return (
    <BaseDrawer.Description
      className={cn('text-xs text-muted-foreground', className)}
      {...props}
    />
  );
}
