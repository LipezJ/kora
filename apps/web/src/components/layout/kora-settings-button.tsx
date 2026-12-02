import { Moon, Sun } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';

type ThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'kora:theme';

function readStoredTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

export function applyTheme(theme: ThemeMode): void {
  const isDark = theme === 'dark';
  document.documentElement.classList.toggle('dark', isDark);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage errors
  }
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', isDark ? '#0b0b0e' : '#f6f6f8');
  }
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) {
    schemeMeta.setAttribute('content', isDark ? 'dark' : 'light');
  }
}

export function initKoraTheme(): void {
  if (typeof window !== 'undefined') {
    applyTheme(readStoredTheme());
  }
}

export function KoraSettingsButton() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme);

  useEffect(() => {
    if (open) {
      setTheme(readStoredTheme());
    }
  }, [open]);

  const handleThemeChange = (next: ThemeMode) => {
    setTheme(next);
    applyTheme(next);
  };

  return (
    <>
      <button
        type="button"
        aria-label="Ajustes de Kora"
        onClick={() => setOpen(true)}
        className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
      >
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M4.2 2.7V13.3M4.2 8.2L10.9 2.7M7.1 6.1L11.6 13.3"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent>
          <DrawerTitle className="text-center">Ajustes</DrawerTitle>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Apariencia</span>
            <SegmentedControl
              value={theme}
              onValueChange={(next) => {
                if (next) handleThemeChange(next);
              }}
              className="w-full"
            >
              <SegmentedControlItem value="dark">
                <Moon className="size-3.5" />
                Oscuro
              </SegmentedControlItem>
              <SegmentedControlItem value="light">
                <Sun className="size-3.5" />
                Claro
              </SegmentedControlItem>
            </SegmentedControl>
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
