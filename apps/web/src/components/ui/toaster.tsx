import { Toast } from '@base-ui/react/toast';
import { CheckCircle, Sparkle, WarningCircle, X } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';

export const toastManager = Toast.createToastManager();

export const toast = {
  info(title: string, description?: string) {
    return toastManager.add({ title, description, type: 'default' });
  },
  success(title: string, description?: string) {
    return toastManager.add({ title, description, type: 'success' });
  },
  error(title: string, description?: string) {
    // Cuota/límites y errores largos necesitan tiempo de lectura: el toast
    // estándar de 3.4s se iba antes de poder leer "vuelve a las 6:18 PM".
    const needsReading =
      /límite|usage limit|quota|crédito|rate limit/i.test(description ?? '') ||
      (description?.length ?? 0) > 120;
    return toastManager.add({
      title,
      description,
      type: 'error',
      timeout: needsReading ? 15000 : 3400,
    });
  },
};

function ToastIcon({ type }: { type?: string }) {
  if (type === 'success')
    return <CheckCircle className="size-4 shrink-0 text-[var(--status-ready)]" weight="fill" />;
  if (type === 'error')
    return <WarningCircle className="size-4 shrink-0 text-destructive" weight="fill" />;
  return <Sparkle className="size-4 shrink-0 text-ai" weight="fill" />;
}

function ToastList() {
  const { toasts } = Toast.useToastManager();

  return (
    <Toast.Portal>
      <Toast.Viewport className="fixed inset-x-0 top-3 z-[60] mx-auto flex w-[calc(100%-1.5rem)] max-w-sm flex-col gap-2 outline-none">
        {toasts.map((t) => (
          <Toast.Root
            key={t.id}
            toast={t}
            className={cn(
              'relative flex items-start gap-2.5 rounded-2xl border border-border bg-popover/96 p-3.5 text-popover-foreground shadow-2xl backdrop-blur-md transition-[transform,opacity] duration-200 ease-[var(--ease-out)] data-[starting-style]:-translate-y-2 data-[starting-style]:opacity-0 data-[ending-style]:-translate-y-2 data-[ending-style]:opacity-0',
              t.type === 'error' && 'border-destructive/40',
            )}
          >
            <div className="mt-0.5">
              <ToastIcon type={t.type} />
            </div>
            <Toast.Content className="min-w-0 flex-1">
              {t.title ? (
                <Toast.Title className="text-[13px] font-semibold leading-snug">{t.title}</Toast.Title>
              ) : null}
              {t.description ? (
                <Toast.Description className="mt-0.5 text-xs text-muted-foreground">
                  {t.description}
                </Toast.Description>
              ) : null}
            </Toast.Content>
            <Toast.Close
              aria-label="Cerrar notificación"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground cursor-pointer"
            >
              <X className="size-3.5" />
            </Toast.Close>
          </Toast.Root>
        ))}
      </Toast.Viewport>
    </Toast.Portal>
  );
}

export function KoraToaster({ children }: { children: React.ReactNode }) {
  return (
    <Toast.Provider toastManager={toastManager} timeout={3400}>
      {children}
      <ToastList />
    </Toast.Provider>
  );
}
