import { useCallback, useEffect, useRef, useState } from 'react';

export interface UsePlaybackClockOptions {
  totalDurationSec: number;
}

export function usePlaybackClock({ totalDurationSec }: UsePlaybackClockOptions) {
  const [currentSec, setCurrentSec] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);

  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const totalRef = useRef(totalDurationSec);
  totalRef.current = totalDurationSec;

  useEffect(() => {
    if (totalDurationSec > 0 && currentSec > totalDurationSec) {
      setCurrentSec(totalDurationSec);
      setPlaying(false);
    }
  }, [totalDurationSec, currentSec]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastTsRef.current = null;
      return;
    }

    const tick = (now: number) => {
      if (lastTsRef.current === null) {
        lastTsRef.current = now;
      }
      const deltaSec = (now - lastTsRef.current) / 1000;
      lastTsRef.current = now;

      setCurrentSec((prev) => {
        const max = totalRef.current;
        if (max <= 0) {
          setPlaying(false);
          return 0;
        }
        const next = prev + deltaSec;
        if (next >= max) {
          setPlaying(false);
          return max;
        }
        return next;
      });

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastTsRef.current = null;
    };
  }, [playing]);

  const seek = useCallback((sec: number) => {
    const max = totalRef.current;
    const clamped = max > 0 ? Math.min(max, Math.max(0, sec)) : 0;
    setCurrentSec(clamped);
  }, []);

  const togglePlay = useCallback(() => {
    if (totalRef.current <= 0) return;
    setPlaying((wasPlaying) => {
      if (wasPlaying) return false;
      setCurrentSec((prev) => (prev >= totalRef.current - 0.05 ? 0 : prev));
      return true;
    });
  }, []);

  const pause = useCallback(() => setPlaying(false), []);
  const toggleMute = useCallback(() => setMuted((m) => !m), []);

  return {
    currentSec,
    playing,
    muted,
    seek,
    togglePlay,
    pause,
    toggleMute,
  };
}
