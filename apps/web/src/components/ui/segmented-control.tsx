import {
  SegmentedControl as SdkSegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem as SdkSegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import * as React from 'react';
import { cn } from '@/lib/utils';

export function SegmentedControl<T extends string = string>({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof SdkSegmentedControl<T>>, 'children'> & {
  children?: React.ReactNode;
}) {
  return (
    <SdkSegmentedControl
      data-slot="segmented-control"
      className={cn(
        'relative inline-flex items-center rounded-2xl bg-card p-1 text-muted-foreground border border-border',
        className,
      )}
      {...props}
    >
      <SegmentedControlIndicator
        aria-hidden
        className="pointer-events-none absolute rounded-xl bg-primary shadow-xs transition-[transform,width,height] duration-200 ease-[var(--ease-out)]"
        style={{
          left: 0,
          top: 0,
          width: 'var(--segmented-control-indicator-width)',
          height: 'var(--segmented-control-indicator-height)',
          transform:
            'translate3d(var(--segmented-control-indicator-left, 0px), var(--segmented-control-indicator-top, 0px), 0)',
        }}
      />
      {children}
    </SdkSegmentedControl>
  );
}

export function SegmentedControlItem({
  className,
  ...props
}: React.ComponentProps<typeof SdkSegmentedControlItem>) {
  return (
    <SdkSegmentedControlItem
      data-slot="segmented-control-item"
      className={cn(
        'relative z-10 inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[13px] font-semibold transition-colors duration-150 ease-[var(--ease-out)] cursor-pointer select-none data-[checked]:text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
