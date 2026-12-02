export function mediaBasename(path?: string | null): string | null {
  if (!path) return null;
  const parts = path.split('/');
  return parts[parts.length - 1] || null;
}

export function formatTimecode(sec?: number | null): string {
  const safe = sec !== undefined && sec !== null && Number.isFinite(sec) && sec > 0 ? sec : 0;
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDurationChip(sec: number): string {
  if (sec < 60) return `${sec} s`;
  if (sec % 60 === 0) return `${sec / 60} min`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'hoy';
  if (diffDays === 1) return 'ayer';
  return date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
}

export function triggerHaptic(durationMs = 10): void {
  if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  try {
    navigator.vibrate(durationMs);
  } catch {
    // ignore on platforms that reject vibrate
  }
}
