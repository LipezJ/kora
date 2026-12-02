import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface UsePlaybackClockOptions {
  totalDurationSec: number;
}

export type PlaybackClockListener = (sec: number) => void;

export interface PlaybackClock {
  playing: boolean;
  muted: boolean;
  getCurrentSec: () => number;
  seek: (sec: number) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  toggleMute: () => void;
  subscribe: (listener: PlaybackClockListener) => () => void;
}

/**
 * Imperative, zero-re-render playback clock.
 *
 * `currentSec` lives in a mutable ref and is broadcast directly to DOM/Canvas
 * subscribers on every `requestAnimationFrame` tick (60/120Hz), so React never
 * re-renders during playback or timeline scrubbing.
 */
export function usePlaybackClock({ totalDurationSec }: UsePlaybackClockOptions): PlaybackClock {
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);

  const currentSecRef = useRef(0);
  const totalRef = useRef(totalDurationSec);
  totalRef.current = totalDurationSec;

  const listenersRef = useRef<Set<PlaybackClockListener>>(new Set());
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);

  const notify = useCallback((sec: number) => {
    currentSecRef.current = sec;
    for (const listener of listenersRef.current) {
      listener(sec);
    }
  }, []);

  useEffect(() => {
    if (totalDurationSec > 0 && currentSecRef.current > totalDurationSec) {
      notify(totalDurationSec);
      setPlaying(false);
    } else if (totalDurationSec <= 0 && currentSecRef.current !== 0) {
      notify(0);
      setPlaying(false);
    }
  }, [totalDurationSec, notify]);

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
      // Clamp delta to avoid massive jumps when returning from a background tab
      const deltaSec = Math.min(0.1, Math.max(0, (now - lastTsRef.current) / 1000));
      lastTsRef.current = now;

      const max = totalRef.current;
      if (max <= 0) {
        notify(0);
        setPlaying(false);
        return;
      }

      const next = currentSecRef.current + deltaSec;
      if (next >= max) {
        notify(max);
        setPlaying(false);
        return;
      }

      notify(next);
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
  }, [playing, notify]);

  const getCurrentSec = useCallback(() => currentSecRef.current, []);

  const seek = useCallback(
    (sec: number) => {
      const max = totalRef.current;
      const clamped = max > 0 ? Math.min(max, Math.max(0, sec)) : 0;
      notify(clamped);
    },
    [notify],
  );

  const play = useCallback(() => {
    if (totalRef.current <= 0) return;
    if (currentSecRef.current >= totalRef.current - 0.05) {
      notify(0);
    }
    setPlaying(true);
  }, [notify]);

  const pause = useCallback(() => setPlaying(false), []);

  const togglePlay = useCallback(() => {
    if (totalRef.current <= 0) return;
    setPlaying((wasPlaying) => {
      if (wasPlaying) return false;
      if (currentSecRef.current >= totalRef.current - 0.05) {
        notify(0);
      }
      return true;
    });
  }, [notify]);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);

  const subscribe = useCallback((listener: PlaybackClockListener) => {
    listenersRef.current.add(listener);
    listener(currentSecRef.current);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  return useMemo(
    () => ({
      playing,
      muted,
      getCurrentSec,
      seek,
      play,
      pause,
      togglePlay,
      toggleMute,
      subscribe,
    }),
    [playing, muted, getCurrentSec, seek, play, pause, togglePlay, toggleMute, subscribe],
  );
}
