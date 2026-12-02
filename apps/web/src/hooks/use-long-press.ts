import { useCallback, useEffect, useRef } from 'react';
import { triggerHaptic } from '@/lib/format';

export interface UseLongPressOptions<T> {
  onLongPress: (payload: T) => void;
  delayMs?: number;
  moveTolerancePx?: number;
}

export function useLongPress<T>({
  onLongPress,
  delayMs = 420,
  moveTolerancePx = 8,
}: UseLongPressOptions<T>) {
  const timerRef = useRef<number | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const firedRef = useRef(false);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startRef.current = null;
  }, []);

  useEffect(() => clear, [clear]);

  const consumeLongPress = useCallback(() => {
    if (!firedRef.current) return false;
    firedRef.current = false;
    return true;
  }, []);

  const getHandlers = useCallback(
    (payload: T) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        firedRef.current = false;
        startRef.current = { x: e.clientX, y: e.clientY };
        clear();
        timerRef.current = window.setTimeout(() => {
          firedRef.current = true;
          triggerHaptic(10);
          onLongPress(payload);
        }, delayMs);
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (!startRef.current) return;
        if (
          Math.hypot(e.clientX - startRef.current.x, e.clientY - startRef.current.y) >
          moveTolerancePx
        ) {
          clear();
        }
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onPointerLeave: clear,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        clear();
        onLongPress(payload);
      },
    }),
    [clear, delayMs, moveTolerancePx, onLongPress],
  );

  return { getHandlers, consumeLongPress, clear };
}
