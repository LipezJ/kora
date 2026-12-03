import type { BrandSummary, Scene } from '@kora/shared';
import {
  CircleNotch as Loader2,
  Image as ImageIcon,
  Tag,
  VideoCamera,
  X,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { toast } from '@/components/ui/toaster';
import { mediaBasename } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface TeleprompterRecorderProps {
  open: boolean;
  scenes: Scene[];
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  brand?: BrandSummary;
  getMediaUrl: (filename: string) => string;
  uploading: boolean;
  onCaptureFile: (sceneId: string, file: File) => Promise<void>;
  onOpenBrandClips?: () => void;
  onClose: () => void;
}

export function TeleprompterRecorder({
  open,
  scenes,
  activeIndex,
  onSelectIndex,
  brand,
  getMediaUrl,
  uploading,
  onCaptureFile,
  onOpenBrandClips,
  onClose,
}: TeleprompterRecorderProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const nativeCameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const scene = scenes[activeIndex];
  const isVoiceover = scene?.voiceover === true;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const startCaptureStream = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraReady(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia(
          isVoiceover
            ? { audio: true, video: false }
            : {
                video: { facingMode: 'user', aspectRatio: { ideal: 9 / 16 } },
                audio: true,
              },
        );
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (!isVoiceover && videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraReady(true);
      } catch {
        setCameraReady(false);
      }
    };

    void startCaptureStream();

    return () => {
      cancelled = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setCameraReady(false);
      setRecording(false);
      setElapsedSec(0);
    };
  }, [open, isVoiceover]);

  useEffect(() => {
    if (!recording) {
      setElapsedSec(0);
      return;
    }
    const start = performance.now();
    const timer = window.setInterval(() => {
      setElapsedSec((performance.now() - start) / 1000);
    }, 100);
    return () => window.clearInterval(timer);
  }, [recording]);

  if (!open || !scene) return null;

  const words = scene.spokenText ? scene.spokenText.split(/\s+/) : [];
  const targetSec = Math.max(1, scene.targetDurationSec);
  const spokenProgress = recording ? Math.min(1, elapsedSec / targetSec) : 1;
  const highlightedWordCount = recording
    ? Math.max(1, Math.round(words.length * spokenProgress))
    : words.length;

  const handleToggleRecord = () => {
    if (uploading) return;

    if (!cameraReady || !streamRef.current || typeof MediaRecorder === 'undefined') {
      nativeCameraRef.current?.click();
      return;
    }

    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }

    try {
      chunksRef.current = [];
      const mimeType = isVoiceover
        ? MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : 'audio/webm'
        : MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
            ? 'video/webm;codecs=vp8,opus'
            : 'video/webm';
      const rec = new MediaRecorder(streamRef.current, { mimeType });
      recorderRef.current = rec;
      const targetSceneId = scene.id;

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const ext = isVoiceover
          ? mimeType.includes('mp4')
            ? 'm4a'
            : 'webm'
          : mimeType.includes('mp4')
            ? 'mp4'
            : 'webm';
        const prefix = isVoiceover ? 'voiceover' : 'take';
        const file = new File([blob], `${prefix}-${Date.now()}.${ext}`, { type: mimeType });
        void onCaptureFile(targetSceneId, file);
      };

      rec.start();
      setRecording(true);
    } catch {
      toast.error('No se pudo iniciar la grabación');
      nativeCameraRef.current?.click();
    }
  };

  const handleFilePicked = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    await onCaptureFile(scene.id, file);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0b0b0e] text-white">
      {/* Live Camera Feed (hidden in audio-only voiceover mode) */}
      {!isVoiceover ? (
        <video
          ref={videoRef}
          playsInline
          muted
          className={cn(
            'absolute inset-0 h-full w-full object-cover scale-x-[-1] transition-opacity duration-300',
            cameraReady ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
      {isVoiceover || !cameraReady ? (
        <div
          aria-hidden="true"
          className={cn(
            'absolute inset-0 flex flex-col items-center justify-center',
            isVoiceover
              ? 'bg-gradient-to-b from-[#1a1628] via-[#121118] to-[#0b0b0e]'
              : 'bg-[#1a191d]',
          )}
        >
          {isVoiceover ? (
            <div className="mb-24 flex flex-col items-center gap-3">
              <div
                className={cn(
                  'flex h-20 w-20 items-center justify-center rounded-full border transition-all',
                  recording
                    ? 'scale-110 border-red-400/70 bg-red-500/20 shadow-[0_0_40px_rgba(239,68,68,0.35)]'
                    : 'border-white/15 bg-white/8',
                )}
              >
                <span className="text-xs font-bold tracking-wider uppercase text-white/90">
                  {recording ? 'REC' : 'MIC'}
                </span>
              </div>
              <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white/85">
                Voz en off · Solo micrófono
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Hidden native camera & gallery fallbacks */}
      <input
        ref={nativeCameraRef}
        type="file"
        accept={isVoiceover ? 'audio/*' : 'video/*'}
        capture={isVoiceover ? undefined : 'user'}
        className="hidden"
        onChange={(e) => {
          void handleFilePicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          void handleFilePicked(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Top Bar (Page 07 exact) */}
      <header className="relative z-10 flex items-center justify-between gap-2 px-4 pt-[max(1rem,env(safe-area-inset-top,0px))]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar cámara"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
        >
          <X className="size-5" />
        </button>

        <div className="flex items-center gap-1.5 rounded-full bg-black/55 px-4 py-2 text-[13px] font-semibold text-white backdrop-blur-md">
          <span>
            Escena {activeIndex + 1} · {scene.title}
          </span>
          <span className="text-white/60">· {Math.round(scene.targetDurationSec)} s</span>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-9 items-center justify-center rounded-full bg-white px-4 text-[13.5px] font-semibold text-[#0b0b0e] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] cursor-pointer"
        >
          Listo
        </button>
      </header>

      {/* Teleprompter Card (Page 07 exact) */}
      <div className="relative z-10 mx-4 mt-4 rounded-[22px] bg-black/60 p-4 backdrop-blur-xl sm:mx-auto sm:w-full sm:max-w-md">
        {words.length > 0 ? (
          <p className="text-[22px] font-bold leading-snug tracking-tight">
            <span>“</span>
            {words.map((word, idx) => (
              <span
                key={`${idx}-${word}`}
                className={cn(
                  'transition-colors duration-150',
                  idx < highlightedWordCount ? 'text-white' : 'text-white/40',
                )}
              >
                {word}
                {idx < words.length - 1 ? ' ' : ''}
              </span>
            ))}
            <span>”</span>
          </p>
        ) : (
          <p className="text-[16px] font-medium text-white/70">{scene.title}</p>
        )}

        {scene.recordingHint ? (
          <div className="mt-3 flex items-start gap-2 text-[13px] leading-snug text-[#f8c6d4]">
            <VideoCamera className="mt-0.5 size-4 shrink-0" />
            <span>{scene.recordingHint}</span>
          </div>
        ) : null}
      </div>

      <div className="flex-1" />

      {/* Bottom Controls (Page 07 exact) */}
      <div className="relative z-10 flex flex-col items-center gap-5 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">
        {/* Mini scene strip + take counter */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            {scenes.map((s, idx) => {
              const selectedTake = s.takes.find((t) => t.selected) ?? s.takes[0];
              const thumb = mediaBasename(selectedTake?.thumbnailPath);
              const isCurrent = idx === activeIndex;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectIndex(idx)}
                  className={cn(
                    'relative h-14 w-10 overflow-hidden rounded-xl border bg-[#1d1d24] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer',
                    isCurrent ? 'border-2 border-white scale-105' : 'border-white/15 opacity-75',
                  )}
                >
                  {thumb ? (
                    <img
                      src={getMediaUrl(thumb)}
                      alt={s.title}
                      className="h-full w-full object-cover"
                    />
                  ) : null}
                  <span className="absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded bg-black/65 text-[10px] font-bold text-white">
                    {idx + 1}
                  </span>
                </button>
              );
            })}
          </div>
          <span className="text-xs font-medium text-white/75 tabular-nums">
            {scene.takes.length} {scene.takes.length === 1 ? 'toma' : 'tomas'}
          </span>
        </div>

        {/* Shutter Row */}
        <div className="flex w-full max-w-xs items-center justify-between px-4">
          <button
            type="button"
            aria-label="Elegir del carrete"
            onClick={() => galleryRef.current?.click()}
            className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/12 text-white backdrop-blur-md transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <ImageIcon className="size-5" />
          </button>

          <button
            type="button"
            disabled={uploading}
            aria-label={recording ? 'Detener grabación' : 'Grabar toma'}
            onClick={handleToggleRecord}
            className="flex h-[76px] w-[76px] items-center justify-center rounded-full border-[4px] border-white p-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
          >
            {uploading ? (
              <Loader2 className="size-7 animate-spin text-white" />
            ) : (
              <span
                className={cn(
                  'bg-[#ff2d55] transition-all duration-200 ease-[var(--ease-out)]',
                  recording ? 'h-7 w-7 rounded-lg' : 'h-full w-full rounded-full',
                )}
              />
            )}
          </button>

          <button
            type="button"
            aria-label={brand ? `Clips de ${brand.name}` : 'Clips de marca'}
            onClick={() => {
              onClose();
              onOpenBrandClips?.();
            }}
            className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/12 text-white backdrop-blur-md transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.92] cursor-pointer"
          >
            <Tag className="size-5" />
          </button>
        </div>

        <p className="text-xs text-white/60">
          {recording
            ? `Grabando · ${elapsedSec.toFixed(1)} s`
            : 'El guión avanza mientras hablas'}
        </p>
      </div>
    </div>
  );
}
