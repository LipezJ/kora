import { PencilSimple as Pencil, Sparkle as Sparkles } from '@phosphor-icons/react';
import { useState } from 'react';
import { Drawer, DrawerActionHeader, DrawerContent } from '@/components/ui/drawer';
import { cn } from '@/lib/utils';

export function formatDurationChip(sec: number): string {
  if (sec < 60) return `${sec} s`;
  if (sec % 60 === 0) return `${sec / 60} min`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

export interface DurationPickerFieldProps {
  label?: string;
  subtitle?: string;
  value: number;
  onChange: (sec: number) => void;
  presets: readonly number[];
  minSec: number;
  maxSec: number;
  stepSec?: number;
  scaleLabels: readonly [string, string, string, string];
  hint?: string;
}

export function DurationPickerField({
  label = 'Duración',
  subtitle,
  value,
  onChange,
  presets,
  minSec,
  maxSec,
  stepSec = 1,
  scaleLabels,
  hint,
}: DurationPickerFieldProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draftSec, setDraftSec] = useState(value);

  const isCustom = !presets.includes(value);
  const clampedDraft = Math.min(maxSec, Math.max(minSec, draftSec));
  const span = Math.max(1, maxSec - minSec);
  const fillPct = Math.max(8, ((clampedDraft - minSec) / span) * 100);

  return (
    <>
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
          {subtitle ? <span className="text-xs text-muted-foreground">{subtitle}</span> : null}
        </div>
        <div className="grid grid-cols-5 gap-1 rounded-2xl border border-border bg-card p-1">
          {presets.map((sec) => {
            const active = value === sec;
            return (
              <button
                key={sec}
                type="button"
                onClick={() => onChange(sec)}
                className={cn(
                  'h-10 rounded-xl text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-foreground/80 hover:text-foreground',
                )}
              >
                {formatDurationChip(sec)}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setDraftSec(value);
              setDrawerOpen(true);
            }}
            className={cn(
              'inline-flex h-10 items-center justify-center gap-1 rounded-xl text-[13px] font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
              isCustom
                ? 'bg-primary text-primary-foreground'
                : 'text-foreground/80 hover:text-foreground',
            )}
          >
            {isCustom ? (
              <>
                {formatDurationChip(value)}
                <Pencil className="size-3" />
              </>
            ) : (
              'Otra...'
            )}
          </button>
        </div>
      </section>

      <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DrawerContent>
          <DrawerActionHeader
            title="Duración"
            onCancel={() => setDrawerOpen(false)}
            onConfirm={() => {
              onChange(clampedDraft);
              setDrawerOpen(false);
            }}
          />

          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-muted-foreground">{label}</span>
              <span className="text-base font-bold tabular-nums">
                {formatDurationChip(clampedDraft)}
              </span>
            </div>

            <div className="relative flex h-14 items-center rounded-2xl border border-border bg-background px-3">
              <div className="pointer-events-none flex w-full items-center justify-between">
                {Array.from({ length: 25 }).map((_, idx) => (
                  <span
                    key={idx}
                    className={cn(
                      'w-[1.5px] rounded-full bg-muted-foreground/40',
                      idx % 4 === 0 ? 'h-5' : 'h-3',
                    )}
                  />
                ))}
              </div>
              <input
                type="range"
                min={minSec}
                max={maxSec}
                step={stepSec}
                value={clampedDraft}
                onChange={(e) => setDraftSec(Number(e.target.value))}
                aria-label="Duración en segundos"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
              <div
                aria-hidden
                className="pointer-events-none absolute bottom-0 left-0 top-0 rounded-2xl border-2 border-foreground/85 bg-foreground/[0.06]"
                style={{ width: `${fillPct}%` }}
              />
            </div>

            <div className="flex justify-between text-[11px] text-muted-foreground">
              {scaleLabels.map((lbl) => (
                <span key={lbl}>{lbl}</span>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Rápidas</span>
            <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-border bg-background p-1">
              {presets.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setDraftSec(sec)}
                  className={cn(
                    'h-9 rounded-xl text-xs font-semibold transition-colors cursor-pointer',
                    clampedDraft === sec
                      ? 'bg-primary text-primary-foreground'
                      : 'text-foreground/80',
                  )}
                >
                  {formatDurationChip(sec)}
                </button>
              ))}
            </div>
          </div>

          {hint ? (
            <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--ai-border)] bg-ai-surface p-3.5 text-xs leading-relaxed text-foreground/90">
              <Sparkles className="mt-0.5 size-3.5 shrink-0 text-ai" weight="fill" />
              <span>{hint}</span>
            </div>
          ) : null}
        </DrawerContent>
      </Drawer>
    </>
  );
}
