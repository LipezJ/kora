import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

export const QUICK_COLOR_SWATCHES = [
  '#FFFFFF',
  '#0B0B0E',
  '#0EA5E9',
  '#22C55E',
  '#FCE588',
  '#F97316',
  '#F43F5E',
  '#EC4899',
  '#A855F7',
] as const;

export function hsvToHex(h: number, s: number, v: number): string {
  const sn = s / 100;
  const vn = v / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = vn - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { h: 34, s: 73, v: 90 };
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h: Math.round(h), s: Math.round(s), v: Math.round(v) };
}

export interface ColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  showSwatches?: boolean;
  showHexInput?: boolean;
  swatches?: readonly string[];
  className?: string;
}

export function ColorPicker({
  value,
  onChange,
  showSwatches = true,
  showHexInput = true,
  swatches = QUICK_COLOR_SWATCHES,
  className,
}: ColorPickerProps) {
  const initial = hexToHsv(value);
  const [hue, setHue] = useState(initial.h);
  const [sat, setSat] = useState(initial.s);
  const [val, setVal] = useState(initial.v);
  const [hexInput, setHexInput] = useState(value.replace('#', '').toUpperCase());

  useEffect(() => {
    const normalized = value.replace('#', '').toUpperCase();
    if (normalized.length === 6 && normalized !== hexInput) {
      const next = hexToHsv(`#${normalized}`);
      setHue(next.h);
      setSat(next.s);
      setVal(next.v);
      setHexInput(normalized);
    }
  }, [value]);

  const currentHex = `#${hexInput.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).padEnd(6, '0')}`;
  const pureHueHex = hsvToHex(hue, 100, 100);
  const satHex = hsvToHex(hue, sat, 100);

  const updateFromHsv = (nh: number, ns: number, nv: number) => {
    setHue(nh);
    setSat(ns);
    setVal(nv);
    const nextHex = hsvToHex(nh, ns, nv);
    setHexInput(nextHex.replace('#', ''));
    onChange(nextHex);
  };

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {showSwatches ? (
        <div className="no-scrollbar -mx-1.5 -my-1.5 flex items-center gap-2 overflow-x-auto p-1.5">
          {swatches.map((swatch) => {
            const active = currentHex.toUpperCase() === swatch.toUpperCase();
            return (
              <button
                key={swatch}
                type="button"
                aria-label={`Color ${swatch}`}
                onClick={() => {
                  const next = hexToHsv(swatch);
                  setHue(next.h);
                  setSat(next.s);
                  setVal(next.v);
                  setHexInput(swatch.replace('#', '').toUpperCase());
                  onChange(swatch.toUpperCase());
                }}
                className={cn(
                  'h-8 w-8 shrink-0 rounded-full border transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.9] cursor-pointer',
                  active
                    ? 'scale-105 border-foreground ring-2 ring-foreground ring-offset-2 ring-offset-background'
                    : 'border-border/80',
                )}
                style={{ backgroundColor: swatch }}
              />
            );
          })}
        </div>
      ) : null}

      {showHexInput ? (
        <div className="flex items-center gap-3">
          <div
            className="h-12 w-12 shrink-0 rounded-2xl border border-border"
            style={{ backgroundColor: currentHex }}
          />
          <div className="flex flex-1 flex-col rounded-2xl border border-border bg-background px-3.5 py-1.5">
            <span className="text-[10px] text-muted-foreground">Hex</span>
            <div className="flex items-center gap-1 font-mono text-base font-bold">
              <span className="text-muted-foreground">#</span>
              <input
                value={hexInput}
                onChange={(e) => {
                  const clean = e.target.value
                    .replace(/[^0-9a-fA-F]/g, '')
                    .slice(0, 6)
                    .toUpperCase();
                  setHexInput(clean);
                  if (clean.length === 6) {
                    const next = hexToHsv(`#${clean}`);
                    setHue(next.h);
                    setSat(next.s);
                    setVal(next.v);
                    onChange(`#${clean}`);
                  }
                }}
                className="w-full bg-transparent uppercase focus:outline-none"
              />
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Tono</span>
            <span className="tabular-nums">{hue}°</span>
          </div>
          <input
            type="range"
            min={0}
            max={360}
            value={hue}
            onChange={(e) => updateFromHsv(Number(e.target.value), sat, val)}
            className="h-2.5 w-full appearance-none rounded-full cursor-pointer"
            style={{
              background:
                'linear-gradient(to right, #ff3b30, #ffcc00, #34c759, #00c7be, #007aff, #af52de, #ff2d55, #ff3b30)',
            }}
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Saturación</span>
            <span className="tabular-nums">{sat} %</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={sat}
            onChange={(e) => updateFromHsv(hue, Number(e.target.value), val)}
            className="h-2.5 w-full appearance-none rounded-full cursor-pointer"
            style={{
              background: `linear-gradient(to right, #ffffff, ${pureHueHex})`,
            }}
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Brillo</span>
            <span className="tabular-nums">{val} %</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={val}
            onChange={(e) => updateFromHsv(hue, sat, Number(e.target.value))}
            className="h-2.5 w-full appearance-none rounded-full cursor-pointer"
            style={{
              background: `linear-gradient(to right, #000000, ${satHex})`,
            }}
          />
        </label>
      </div>
    </div>
  );
}
