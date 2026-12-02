import { Slider as BaseSlider } from '@base-ui/react/slider';
import * as React from 'react';
import { cn } from '@/lib/utils';

export function Slider({ className, ...props }: React.ComponentProps<typeof BaseSlider.Root>) {
  return (
    <BaseSlider.Root
      data-slot="slider"
      className={cn('relative flex w-full touch-none items-center select-none', className)}
      {...props}
    >
      <BaseSlider.Control className="flex w-full items-center py-2 cursor-pointer">
        <BaseSlider.Track className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <BaseSlider.Indicator className="h-full rounded-full bg-primary" />
          <BaseSlider.Thumb className="block h-4 w-4 rounded-full border-2 border-primary bg-background shadow-sm transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
}
