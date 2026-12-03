import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';

/**
 * Borradores que sobreviven a recargas de pestaña.
 *
 * Varios formularios (brief, hook, subtítulos, marca) guardan su estado solo en
 * memoria: si el navegador descarta la pestaña en segundo plano (típico con poca
 * RAM) y recarga al volver, todo lo no guardado se pierde. Este hook persiste
 * cada cambio en localStorage y lo restaura al montar.
 *
 * Semántica: el borrador local fresco manda sobre el servidor al cargar; el
 * guardado explícito lo limpia vía `clear`/`clearDraft`. TTL de 7 días.
 */

const PREFIX = 'kora:draft:';
const TTL_MS = 7 * 24 * 3600 * 1000;

function readEntry<T>(key: string): { v: T; at: number } | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { v: T; at: number };
    if (!parsed || typeof parsed.at !== 'number' || Date.now() - parsed.at > TTL_MS) {
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function readDraftValue<T>(key: string, fallback: T): T {
  return readEntry<T>(key)?.v ?? fallback;
}

export function writeDraftValue(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ v: value, at: Date.now() }));
  } catch {
    /* almacenamiento lleno o privado: se pierde el borrador, no la sesión */
  }
}

export function hasDraft(key: string): boolean {
  return readEntry<unknown>(key) !== null;
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* noop */
  }
}

export function useDraft<T>(
  key: string,
  fallback: T,
): [T, Dispatch<SetStateAction<T>>, () => void] {
  const [value, setValue] = useState<T>(() => readDraftValue(key, fallback));
  const keyRef = useRef(key);
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  useEffect(() => {
    if (keyRef.current !== key) {
      keyRef.current = key;
      setValue(readDraftValue(key, fallbackRef.current));
    } else if (value === '') {
      // Vacío = no hay nada que preservar: no bloquea la sincronización.
      clearDraft(key);
    } else {
      writeDraftValue(key, value);
    }
  }, [key, value]);
  const clear = useCallback(() => clearDraft(key), [key]);
  return [value, setValue, clear];
}

export const briefDraftKey = (projectId: string | null | undefined, field: string): string =>
  `brief:${projectId ?? 'new'}:${field}`;

export const hookDraftKey = (clipId?: string | null): string => `hook:${clipId ?? 'new'}`;

export const captionDraftKey = (clipId?: string | null): string => `caption:${clipId ?? 'none'}`;

export const brandDraftKey = (brandId?: string | null): string => `brand:${brandId ?? 'new'}`;
