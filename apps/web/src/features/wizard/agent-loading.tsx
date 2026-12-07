import { Check } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Pantallas de carga del agente (diseño: "Generando guión" / "Armando
 * borrador"). La lista de progreso sigue el flujo real de agentes y
 * conserva la animación del diseño: check al completar, spinner en el
 * paso activo y círculo vacío en los pendientes.
 */
export type AgentLoadingVariant = 'guion' | 'borrador';

export interface AgentLoadingProps {
  variant: AgentLoadingVariant;
  /** Real pipeline progress (0-100) when the server reports it. */
  progressPct?: number;
  /** Live stage detail from the server ("Agente 2/4: ..."), shown verbatim. */
  stageLabel?: string;
  onCancel?: () => void;
  cancelLabel?: string;
}

const STEPS: Record<AgentLoadingVariant, string[]> = {
  guion: ['Leyendo tu brief', 'Armando el hook', 'Escenas y tomas'],
  borrador: [
    'Agente 1 · Analizando referencia',
    'Agente 2 · Creando escenas animadas',
    'Agente 3 · Montando timeline y sonido',
    'Agente 4 · Revisión visual',
  ],
};

const COPY: Record<AgentLoadingVariant, { title: string; sub: string }> = {
  guion: {
    title: 'Escribiendo tu guión',
    sub: 'Lo armamos escena por escena con tu brief. Tarda unos segundos.',
  },
  borrador: {
    title: 'Armando tu borrador',
    sub: 'Juntamos tus tomas en el editor. Podrás cambiar todo después.',
  },
};

function activeFromProgress(variant: AgentLoadingVariant, pct: number): number {
  if (variant === 'guion') return pct >= 100 ? 2 : 1;
  if (pct < 25) return 0;
  if (pct < 65) return 1;
  if (pct < 85) return 2;
  return 3;
}

function activeFromElapsed(variant: AgentLoadingVariant, elapsedSec: number): number {
  if (variant === 'guion') {
    if (elapsedSec < 8) return 1;
    return 2;
  }
  return Math.min(3, Math.floor(elapsedSec / 25));
}

function GuionIllustration() {
  const rows: Array<{ y: number; numY: number; w: number; fill: string; delay: string }> = [
    { y: 36, numY: 34, w: 54, fill: '#F9C6DA', delay: '0.0s' },
    { y: 56, numY: 54, w: 42, fill: '#FCE9A6', delay: '0.45s' },
    { y: 76, numY: 74, w: 60, fill: '#BDEBD6', delay: '0.9s' },
    { y: 96, numY: 94, w: 36, fill: '#D9CCFA', delay: '1.35s' },
  ];
  return (
    <svg width="220" height="150" viewBox="0 0 200 136" fill="none" aria-hidden="true">
      <rect className="kora-anim-float-l" x="22" y="22" width="52" height="92" rx="9" stroke="#4A4C52" strokeWidth="2" />
      <rect className="kora-anim-float-r" x="126" y="22" width="52" height="92" rx="9" stroke="#4A4C52" strokeWidth="2" />
      <rect x="50" y="16" width="100" height="104" rx="12" fill="#1A1B1F" stroke="#F5F5F7" strokeWidth="2" />
      {rows.map((r) => (
        <g key={r.y}>
          <rect className="kora-anim-num" style={{ animationDelay: r.delay }} x="62" y={r.numY} width="10" height="10" rx="2.5" fill="#F5F5F7" />
          <rect className="kora-anim-write" style={{ animationDelay: r.delay }} x="78" y={r.y} width={r.w} height="6" rx="3" fill={r.fill} />
        </g>
      ))}
      <rect className="kora-anim-caret" x="118" y="93" width="2" height="12" rx="1" fill="#F5F5F7" />
      <circle className="kora-anim-pulse" cx="154" cy="116" r="12" fill="#B9A6FF" />
      <g transform="translate(154 116) scale(0.75)">
        <path className="kora-anim-twinkle" d="M0 -9l2.2 6.8 6.8 2.2-6.8 2.2L0 9l-2.2-6.8L-9 0l6.8-2.2z" fill="#1F1440" />
      </g>
    </svg>
  );
}

function BorradorIllustration() {
  const clips: Array<{ x: number; w: number; fill: string; delay: string }> = [
    { x: 46, w: 34, fill: '#F9C6DA', delay: '0.0s' },
    { x: 82, w: 30, fill: '#BDEBD6', delay: '0.35s' },
    { x: 114, w: 40, fill: '#FCE9A6', delay: '0.7s' },
  ];
  return (
    <svg width="220" height="150" viewBox="0 0 200 136" fill="none" aria-hidden="true">
      <rect className="kora-anim-float-l" x="26" y="14" width="44" height="78" rx="8" stroke="#4A4C52" strokeWidth="2" />
      <rect className="kora-anim-float-r" x="130" y="14" width="44" height="78" rx="8" stroke="#4A4C52" strokeWidth="2" />
      <rect x="76" y="6" width="48" height="86" rx="9" fill="#1A1B1F" stroke="#F5F5F7" strokeWidth="2" />
      <g className="kora-anim-reveal">
        <circle cx="100" cy="36" r="9" fill="#D8A788" />
        <path d="M84 80a16 14 0 0 1 32 0v6H84z" fill="#E9E2D8" />
        <rect x="86" y="62" width="28" height="5" rx="2.5" fill="#FCE9A6" />
      </g>
      <rect x="40" y="100" width="120" height="22" rx="5" fill="#16161B" stroke="#4A4C52" strokeWidth="1.5" />
      {clips.map((c) => (
        <rect
          key={c.x}
          className="kora-anim-drop"
          style={{ animationDelay: c.delay }}
          x={c.x}
          y="104"
          width={c.w}
          height="14"
          rx="3"
          fill={c.fill}
        />
      ))}
      <g className="kora-anim-sweep">
        <rect x="40" y="96" width="2" height="30" rx="1" fill="#F5F5F7" />
      </g>
      <circle className="kora-anim-pulse" cx="162" cy="96" r="11" fill="#B9A6FF" />
      <g transform="translate(162 96) scale(0.6875)">
        <path className="kora-anim-twinkle" style={{ animationDelay: '0.6s' }} d="M0 -9l2.2 6.8 6.8 2.2-6.8 2.2L0 9l-2.2-6.8L-9 0l6.8-2.2z" fill="#1F1440" />
      </g>
    </svg>
  );
}

export function AgentLoading({ variant, progressPct, stageLabel, onCancel, cancelLabel = 'Cancelar' }: AgentLoadingProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const steps = STEPS[variant];
  const copy = COPY[variant];
  const active =
    progressPct != null && progressPct > 0
      ? activeFromProgress(variant, progressPct)
      : activeFromElapsed(variant, elapsedSec);
  const activeStep = Math.min(active, steps.length - 1);

  return (
    <div className="relative flex flex-1 flex-col items-center px-5 pb-24 pt-16">
      <div className="flex flex-col items-center text-center">
        {variant === 'guion' ? <GuionIllustration /> : <BorradorIllustration />}
        <h1 className="mt-[22px] text-[22px] font-bold leading-7 tracking-[-0.02em]">{copy.title}</h1>
        <p className="mt-2 max-w-[300px] text-[15px] leading-[21px] text-[#A1A1AA]">{copy.sub}</p>
        {stageLabel ? (
          <p className="mt-3 max-w-[320px] text-[13px] leading-snug text-muted-foreground">{stageLabel}</p>
        ) : null}
      </div>

      <ol aria-label="Progreso" className="mt-14 flex w-full max-w-sm list-none flex-col gap-1.5 p-0">
        {steps.map((label, i) => {
          const done = i < activeStep;
          const isActive = i === activeStep;
          return (
            <li
              key={label}
              aria-current={isActive ? 'step' : undefined}
              className={cn(
                'flex h-12 items-center gap-3 rounded-[14px] px-3.5 text-[15px]',
                isActive && 'bg-[#1D1930] font-semibold text-white',
                done && 'font-medium text-[#A1A1AA]',
                !done && !isActive && 'font-medium text-[#6E7076]',
              )}
            >
              {done ? (
                <span className="flex size-[22px] flex-none items-center justify-center rounded-full bg-[#F5F5F7] text-[#0B0B0E]">
                  <Check className="size-3" weight="bold" />
                </span>
              ) : isActive ? (
                <span className="kora-anim-spin block size-[22px] flex-none rounded-full border-[2.5px] border-[#2C2650] border-t-[#9D8CFF]" />
              ) : (
                <span className="block size-[22px] flex-none rounded-full border-2 border-[#2C2C33]" />
              )}
              {label}
            </li>
          );
        })}
      </ol>

      {onCancel ? (
        <button
          type="button"
          onClick={onCancel}
          className="absolute inset-x-0 bottom-[34px] flex h-11 items-center justify-center text-[15px] font-semibold text-[#A1A1AA] cursor-pointer"
        >
          {cancelLabel}
        </button>
      ) : null}
    </div>
  );
}
