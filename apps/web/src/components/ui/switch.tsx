import { Switch as BaseSwitch } from '@base-ui/react/switch';
import * as React from 'react';
import { cn } from '@/lib/utils';

export function Switch({ className, ...props }: React.ComponentProps<typeof BaseSwitch.Root>) {
  return (
    <BaseSwitch.Root
      data-slot="switch"
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full bg-secondary p-0.5 transition-colors duration-200 ease-[var(--ease-out)] data-[checked]:bg-[var(--status-ready)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer',
        className,
      )}
      {...props}
    >
      <BaseSwitch.Thumb className="block h-6 w-6 rounded-full bg-white shadow-sm transition-transform duration-200 ease-[var(--ease-out)] data-[checked]:translate-x-5" />
    </BaseSwitch.Root>
  );
}
