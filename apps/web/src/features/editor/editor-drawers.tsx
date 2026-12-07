import { LibraryBackgroundPreview } from '@/features/library/library-background-preview';
import {
  type LibraryItem,
  type ManualEditorCommand,
  SCENE_LAYOUT_SPECS,
  type SceneLayoutId,
} from '@kora/shared';
import {
  ArrowRight,
  ArrowsDownUp,
  CaretLeft,
  Check,
  LockSimple,
  Microphone as Mic,
  MusicNotes as Music,
  Palette,
  PencilSimple,
  Sparkle as Sparkles,
  Sticker,
  TextAa,
  Trash,
  UploadSimple,
  VideoCamera,
  WarningCircle,
  Waveform,
  X,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { ColorPicker } from '@/components/ui/color-picker';
import { DrawerActionHeader } from '@/components/ui/drawer';
import { LayoutPreviewIcon } from '@/components/ui/empty-state-icons';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toaster';
import type { PlaybackClock } from '@/hooks/use-playback-clock';
import { formatTimecode, mediaBasename } from '@/lib/format';
import { captionDraftKey, clearDraft, hasDraft, hookDraftKey, readDraftValue, useDraft } from '@/lib/use-draft';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';
import { evaluatePlaybackFrame, type ParsedTimeline } from './document-parser';
import { sanitizeOverlayHtml } from './preview-player';
import type { SelectedClipRef } from './editor-timeline';

export type EditorToolSheet =
  | null
  | 'copilot'
  | 'layout'
  | 'hook'
  | 'elementos'
  | 'audio'
  | 'voice'
  | 'captions'
  | 'overlay'
  | 'slots'
  | 'cutout'
  | 'speed'
  | 'framing'
  | 'replace'
  | 'transition';

/** Server-generated poster for a video asset URL (null when none). */
const thumbUrlFor = (assetUrl: string | null): string | null =>
  assetUrl ? assetUrl.replace(/\.(mp4|mov|m4v|webm|avi|mkv)(\?.*)?$/i, '.thumb.jpg') : null;

function ClipMediaPreview({ poster, video }: { poster: string | null; video: string | null }) {
  const [failedPoster, setFailedPoster] = useState<string | null>(null);
  const [failedVideo, setFailedVideo] = useState<string | null>(null);
  if (poster && failedPoster !== poster) {
    return (
      <img
        src={poster}
        alt=""
        loading="lazy"
        className="h-full w-full object-cover"
        onError={() => setFailedPoster(poster)}
      />
    );
  }
  if (video && failedVideo !== video) {
    return (
      <video
        src={`${video}#t=0.1`}
        muted
        playsInline
        preload="metadata"
        aria-hidden="true"
        className="pointer-events-none h-full w-full object-cover"
        onError={() => setFailedVideo(video)}
      />
    );
  }
  return <VideoCamera aria-hidden="true" className="absolute inset-0 m-auto size-5 text-muted-foreground" />;
}

const fmtDur = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
};

const TALKING_HEAD_LAYOUTS: Array<{ id: SceneLayoutId; shortLabel: string }> = [
  { id: 'fullscreen', shortLabel: 'Completa' },
  { id: 'presenter_cutout', shortLabel: 'Presenter' },
  { id: 'split_screen', shortLabel: 'Split' },
  { id: 'reaction_top', shortLabel: 'Reacción' },
  { id: 'pip_bubble', shortLabel: 'PiP' },
  { id: 'text_behind', shortLabel: 'Texto detrás' },
];

const MULTI_CLIP_LAYOUTS: Array<{ id: SceneLayoutId; shortLabel: string }> = [
  { id: 'collage_2x2', shortLabel: 'Collage 2×2' },
  { id: 'collage_3_stack', shortLabel: '3 franjas' },
  { id: 'montage_sequence', shortLabel: 'Montaje' },
];

const HOOK_STYLES = [
  { id: 'bold', sample: 'BOLD', className: 'font-black tracking-tight text-[#d97706] dark:text-[#fce588]' },
  { id: 'editorial', sample: 'Editorial', className: 'font-serif italic text-foreground' },
  {
    id: 'pop',
    sample: 'POP',
    className: 'rounded-md bg-[#ff7833] px-2 py-0.5 text-xs font-black text-[#0b0b0e] -rotate-3',
  },
  {
    id: 'outline',
    sample: 'OUT',
    className: 'font-black tracking-wide text-transparent [-webkit-text-stroke:1.2px_currentColor]',
  },
  { id: 'caps', sample: 'CAPS', className: 'font-extrabold tracking-widest text-foreground' },
] as const;

const CAPTION_STYLES = [
  { id: 'hormozi', label: 'Viral Pop', preview: 'text-[#FFE45C] font-black [text-shadow:2px_2px_0_#0b0b0e]' },
  { id: 'editorial_mix', label: 'Editorial Mix', preview: 'bg-black/75 text-[#FFE45C] font-serif italic font-semibold' },
  { id: 'highlighter_tape', label: 'Resaltador', preview: 'bg-[#FFE45C] text-[#0b0b0e] font-extrabold -rotate-1' },
  { id: 'karaoke', label: 'Clean Pill', preview: 'bg-[#7b4bff] text-white font-black' },
  { id: 'pop_yellow', label: 'Blur Pop', preview: 'bg-[#fce588] text-[#0b0b0e] font-black' },
  { id: 'minimal', label: 'Minimal', preview: 'bg-secondary text-foreground font-semibold' },
  { id: 'classic', label: 'Clásico', preview: 'bg-black/80 text-white' },
] as const;

const TEXT_FONTS = [
  { id: 'sans', label: 'Modern', previewClass: 'font-sans font-bold' },
  { id: 'serif', label: 'Editorial', previewClass: 'font-serif italic font-semibold' },
  { id: 'mono', label: 'Editor', previewClass: 'font-mono font-semibold' },
  { id: 'rounded', label: 'Bubble', previewClass: 'font-sans font-black tracking-tight' },
  { id: 'script', label: 'Signature', previewClass: 'font-serif italic' },
] as const;

const FADE_OPTIONS = [0, 0.5, 1, 2] as const;

const OVERLAY_PRESETS = [
  { id: 'pip_br', label: 'Esquina inferior', box: { x: 0.62, y: 0.62, w: 0.32, h: 0.28 } },
  { id: 'pip_tr', label: 'Esquina superior', box: { x: 0.62, y: 0.1, w: 0.32, h: 0.28 } },
  { id: 'split_top', label: 'Mitad superior', box: { x: 0.04, y: 0.04, w: 0.92, h: 0.44 } },
  { id: 'full', label: 'Pantalla completa', box: { x: 0, y: 0, w: 1, h: 1 } },
] as const;

const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

const TRANSITION_EFFECTS = [
  { id: 'none', label: 'Corte directo' },
  { id: 'dissolve', label: 'Disolver' },
  { id: 'flash', label: 'Flash' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'whip_pan', label: 'Whip Pan' },
  { id: 'shake', label: 'Shake' },
] as const;

export interface EditorDrawersProps {
  sheet: EditorToolSheet;
  transitionAtSec?: number | null;
  onClose: () => void;
  timeline: ParsedTimeline;
  clock: PlaybackClock;
  selectedClip: SelectedClipRef | null;
  hookText: string;
  hookLayer: 'front' | 'behind';
  hookStyle: string;
  hookColor: string;
  hookFont: string;
  onHookTextChange: (v: string) => void;
  onHookLayerChange: (v: 'front' | 'behind') => void;
  onHookStyleChange: (v: string) => void;
  onHookColorChange: (v: string) => void;
  onHookFontChange: (v: string) => void;
  onDispatchCommand: (cmd: ManualEditorCommand) => Promise<void>;
  onOpenLibrary: () => void;
}

export function EditorDrawers({
  sheet,
  transitionAtSec,
  onClose,
  timeline,
  clock,
  selectedClip,
  hookText,
  hookLayer,
  hookStyle,
  hookColor,
  hookFont,
  onHookTextChange,
  onHookLayerChange,
  onHookStyleChange,
  onHookColorChange,
  onHookFontChange,
  onDispatchCommand,
  onOpenLibrary,
}: EditorDrawersProps) {
  const { api, state, openProject, uploadAttachment } = useStudio();
  const projectId = state.summary?.id ?? null;

  const [layout, setLayout] = useState<SceneLayoutId>('fullscreen');
  const [layoutStep, setLayoutStep] = useState<'pick' | 'clips'>('pick');
  const [autoCutout, setAutoCutout] = useState(false);
  const [layoutAssetIds, setLayoutAssetIds] = useState<string[]>([]);

  const [volumeDb, setVolumeDb] = useState(-6);
  const [fadeInSec, setFadeInSec] = useState(0);
  const [fadeOutSec, setFadeOutSec] = useState(0);

  const [voiceVolumeDb, setVoiceVolumeDb] = useState(0);
  const [busyJob, setBusyJob] = useState<string | null>(null);
  const [slotBusy, setSlotBusy] = useState<string | null>(null);

  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  // Borrador por subtítulo: sobrevive a recargas de pestaña.
  const [editingCaptionText, setEditingCaptionText] = useDraft(
    captionDraftKey(editingCaptionId),
    '',
  );
  const [captionTab, setCaptionTab] = useState<'text' | 'font' | 'color'>('text');
  const [captionColor, setCaptionColor] = useState('#FFFFFF');
  const [captionFont, setCaptionFont] = useState('sans');

  const [hookTab, setHookTab] = useState<'text' | 'font' | 'color'>('text');

  const [speedValue, setSpeedValue] = useState(1);
  const [framingZoom, setFramingZoom] = useState(1);
  const [framingX, setFramingX] = useState(0);
  const [framingY, setFramingY] = useState(0);
  const [transitionEffect, setTransitionEffect] =
    useState<(typeof TRANSITION_EFFECTS)[number]['id']>('dissolve');
  const [transitionDur, setTransitionDur] = useState(0.35);

  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);

  const currentSec = clock.getCurrentSec();
  const activeFrame = evaluatePlaybackFrame(timeline, currentSec);
  const targetNarrativeClip =
    (selectedClip?.kind === 'narrative'
      ? timeline.narrativeClips.find((c) => c.id === selectedClip.id)
      : undefined) ??
    activeFrame.narrative?.clip ??
    timeline.narrativeClips[0] ??
    null;

  const targetAudioClip =
    (selectedClip?.kind === 'audio'
      ? timeline.audioClips.find((c) => c.id === selectedClip.id)
      : undefined) ??
    activeFrame.audio[0]?.clip ??
    timeline.audioClips[0] ??
    null;

  const targetOverlayClip =
    (selectedClip?.kind === 'media'
      ? timeline.mediaOverlayClips.find((c) => c.id === selectedClip.id)
      : undefined) ??
    activeFrame.mediaOverlays[0]?.clip ??
    timeline.mediaOverlayClips[0] ??
    null;

  const targetGraphicClip =
    selectedClip?.kind === 'graphic'
      ? timeline.graphicClips.find((c) => c.id === selectedClip.id) ?? null
      : null;

  const targetCutoutClip =
    selectedClip?.kind === 'media'
      ? targetOverlayClip
      : targetNarrativeClip;

  // Sync local drawer state when opening a specific tool sheet
  useEffect(() => {
    if (sheet === 'layout' || sheet === 'cutout') {
      setAutoCutout(targetCutoutClip?.personMatte ?? false);
      if (sheet === 'layout' && targetNarrativeClip) {
        const overlapping = timeline.mediaOverlayClips
          .filter((c) => c.startSec < targetNarrativeClip.endSec && c.endSec > targetNarrativeClip.startSec)
          .map((c) => c.assetId);
        setLayoutAssetIds(overlapping);
        let derived: SceneLayoutId = 'fullscreen';
        if (targetNarrativeClip.layoutMode === 'split_bottom') {
          derived = 'split_screen';
        } else if (targetNarrativeClip.layoutMode === 'split_top') {
          derived = 'reaction_top';
        } else if (targetNarrativeClip.layoutMode === 'presenter_front') {
          derived = 'presenter_cutout';
        } else if (overlapping.length >= 4) {
          derived = 'collage_2x2';
        } else if (overlapping.length === 3) {
          derived = 'collage_3_stack';
        } else if (overlapping.length === 1) {
          derived = 'pip_bubble';
        } else if (targetNarrativeClip.personMatte) {
          derived = 'text_behind';
        }
        setLayout(derived);
        // Si ya hay un layout configurado (con slots de clips), abrir directo en su configuración.
        const derivedSpec = SCENE_LAYOUT_SPECS[derived];
        const derivedNeedsClips =
          (derivedSpec.collageBoxes ? derivedSpec.collageBoxes.length : derivedSpec.pipLayout ? 1 : 0) > 0;
        const hasConfiguredLayout =
          targetNarrativeClip.layoutMode === 'split_bottom' ||
          targetNarrativeClip.layoutMode === 'split_top' ||
          targetNarrativeClip.layoutMode === 'presenter_front' ||
          overlapping.length > 0;
        setLayoutStep(derivedNeedsClips && hasConfiguredLayout ? 'clips' : 'pick');
      }
    }
    if (sheet === 'audio') {
      setVolumeDb(targetAudioClip?.volumeDb ?? -8);
      setFadeInSec(targetAudioClip?.fadeInSec ?? 0);
      setFadeOutSec(targetAudioClip?.fadeOutSec ?? 0);
      void api
        .listLibrary({ category: 'sound', approvedOnly: true })
        .then((res) => setLibraryItems(res.items))
        .catch(() => setLibraryItems([]));
    }
    if (sheet === 'voice') {
      const targetDb =
        selectedClip?.kind === 'media'
          ? (targetOverlayClip?.volumeDb ?? 0)
          : (targetNarrativeClip?.volumeDb ?? 0);
      setVoiceVolumeDb(targetDb);
    }
    if (sheet === 'speed') {
      setSpeedValue(targetNarrativeClip?.speed ?? 1);
    }
    if (sheet === 'framing') {
      setFramingZoom(targetNarrativeClip?.zoom ?? 1);
      setFramingX(targetNarrativeClip?.offsetX ?? 0);
      setFramingY(targetNarrativeClip?.offsetY ?? 0);
    }
    if (sheet === 'transition' && transitionAtSec != null) {
      const existing = timeline.transitions.find((t) => Math.abs(t.atSec - transitionAtSec) < 0.15);
      setTransitionEffect(
        (existing?.effect as (typeof TRANSITION_EFFECTS)[number]['id'] | undefined) ?? 'none',
      );
      setTransitionDur(existing?.durationSec ?? 0.35);
    }
    if (sheet === 'overlay') {
      void api
        .listLibrary({ category: 'background', approvedOnly: true })
        .then((res) => setLibraryItems(res.items))
        .catch(() => setLibraryItems([]));
    }
    if (sheet === 'elementos') {
      void api
        .listLibrary({ category: 'hook', approvedOnly: true })
        .then((res) => setLibraryItems(res.items))
        .catch(() => setLibraryItems([]));
    }
    if (sheet === 'hook') {
      setHookTab('text');
      if (targetGraphicClip) {
        // No pisar un borrador sin guardar con el texto viejo del servidor.
        if (!hasDraft(hookDraftKey(targetGraphicClip.id))) {
          onHookTextChange(targetGraphicClip.text);
        }
        onHookLayerChange(targetGraphicClip.personLayer);
        onHookStyleChange(targetGraphicClip.styleId);
        onHookColorChange(targetGraphicClip.color ?? '#FCE588');
        onHookFontChange(targetGraphicClip.fontFamily ?? 'sans');
      }
    }
    if (sheet === 'captions') {
      setCaptionTab('text');
      setCaptionColor(timeline.captionTransform.color ?? '#FFFFFF');
      setCaptionFont(timeline.captionTransform.fontFamily ?? 'sans');
      const cap =
        selectedClip?.kind === 'caption'
          ? timeline.captionClips.find((c) => c.id === selectedClip.id)
          : activeFrame.caption;
      if (cap) {
        setEditingCaptionId(cap.id);
        setEditingCaptionText(cap.text);
      } else {
        setEditingCaptionId(null);
        setEditingCaptionText('');
      }
    }
  }, [sheet]);

  const handleSaveLayout = async (overrideLayout?: SceneLayoutId, overrideAssets?: string[]) => {
    if (!targetNarrativeClip) {
      onClose();
      return;
    }
    const nextLayout = overrideLayout ?? layout;
    const nextAssets = overrideAssets ?? layoutAssetIds;
    try {
      await onDispatchCommand({
        type: 'set_clip_layout',
        clipId: targetNarrativeClip.id,
        layout: nextLayout,
        ...(nextAssets.length > 0 ? { assetIds: nextAssets } : {}),
      });
      onClose();
      toast.success('Layout actualizado');
    } catch (err) {
      toast.error('No se pudo actualizar el layout', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSaveHook = async () => {
    const clean = hookText.trim();
    if (!clean) {
      onClose();
      return;
    }
    try {
      if (targetGraphicClip) {
        await onDispatchCommand({
          type: 'update_text_block',
          clipId: targetGraphicClip.id,
          text: clean,
          styleId: hookStyle,
          color: hookColor,
          fontFamily: hookFont,
        });
      } else {
        await onDispatchCommand({
          type: 'set_hook_config',
          text: clean,
          layer: hookLayer,
          styleId: hookStyle,
          color: hookColor,
          fontFamily: hookFont,
        });
      }
      onHookTextChange('');
      onClose();
      toast.success('Texto actualizado en el timeline');
    } catch (err) {
      toast.error('No se pudo guardar el texto', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSaveAudio = async () => {
    if (!targetAudioClip) {
      onClose();
      return;
    }
    try {
      await onDispatchCommand({
        type: 'set_audio_volume',
        clipId: targetAudioClip.id,
        volumeDb,
      });
      await onDispatchCommand({
        type: 'set_audio_fade',
        clipId: targetAudioClip.id,
        fadeInSec,
        fadeOutSec,
      });
      onClose();
      toast.success('Audio actualizado');
    } catch (err) {
      toast.error('No se pudo actualizar el audio', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSaveVoice = async () => {
    const targetClipId =
      selectedClip?.kind === 'media'
        ? targetOverlayClip?.id
        : targetNarrativeClip?.id;
    if (!targetClipId) {
      onClose();
      return;
    }
    try {
      await onDispatchCommand({
        type: 'set_audio_volume',
        clipId: targetClipId,
        volumeDb: voiceVolumeDb,
      });
      onClose();
      toast.success('Volumen actualizado');
    } catch (err) {
      toast.error('No se pudo ajustar el volumen', err instanceof Error ? err.message : undefined);
    }
  };

  const handleRunDenoise = async () => {
    if (!projectId || !targetNarrativeClip) return;
    setBusyJob('denoise');
    try {
      await api.runDenoise(projectId, { clipId: targetNarrativeClip.id });
      await openProject(projectId);
      toast.success('Ruido de fondo reducido');
    } catch (err) {
      toast.error('Error al limpiar audio', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyJob(null);
    }
  };

  const handleUploadVoiceover = async (file: File | undefined) => {
    if (!file || !projectId) return;
    setBusyJob('voiceover');
    try {
      await api.uploadVoiceover(projectId, file, clock.getCurrentSec());
      await openProject(projectId);
      toast.success('Voz en off añadida al timeline');
    } catch (err) {
      toast.error('No se pudo subir la voz en off', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyJob(null);
    }
  };

  const handleSaveCaptionEdit = async () => {
    if (!editingCaptionId) {
      onClose();
      return;
    }
    const clip = timeline.captionClips.find((c) => c.id === editingCaptionId);
    const nextWords = editingCaptionText.trim().split(/\s+/).filter(Boolean);
    if (!clip || nextWords.length === 0) {
      onClose();
      return;
    }
    const prevWords = clip.text.trim().split(/\s+/);
    try {
      // Update each changed word via edit_caption_word
      const count = Math.min(prevWords.length, nextWords.length);
      for (let i = 0; i < count; i++) {
        const nextWord = i === count - 1 && nextWords.length > prevWords.length
          ? nextWords.slice(i).join(' ')
          : nextWords[i]!;
        if (nextWord !== prevWords[i]) {
          await onDispatchCommand({
            type: 'edit_caption_word',
            clipId: clip.id,
            wordIndex: i,
            text: nextWord,
          });
        }
      }
      toast.success('Subtítulo actualizado');
      clearDraft(captionDraftKey(editingCaptionId));
      onClose();
    } catch (err) {
      toast.error('No se pudo editar el subtítulo', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSaveCutout = async () => {
    if (!targetCutoutClip) {
      onClose();
      return;
    }
    try {
      await onDispatchCommand({
        type: 'set_clip_cutout',
        clipId: targetCutoutClip.id,
        cutoutEnabled: autoCutout,
      });
      onClose();
      toast.success(autoCutout ? 'Recorte activado' : 'Recorte desactivado');
    } catch (err) {
      toast.error('No se pudo actualizar el recorte', err instanceof Error ? err.message : undefined);
    }
  };

  const handleRunCutoutJob = async () => {
    if (!projectId || !targetCutoutClip) return;
    setBusyJob('cutout');
    try {
      await api.runCutout(projectId, { clipId: targetCutoutClip.id });
      await onDispatchCommand({
        type: 'set_clip_cutout',
        clipId: targetCutoutClip.id,
        cutoutEnabled: true,
      });
      await openProject(projectId);
      setAutoCutout(true);
      toast.success('Recorte de sujeto listo');
    } catch (err) {
      toast.error('Error al generar recorte', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyJob(null);
    }
  };

  const captionsEnabled = !timeline.trackMeta.captions?.hidden;
  const narrativeMuted = Boolean(timeline.trackMeta.narrative?.muted);
  const projectVideoAssets = Object.values(timeline.assets).filter(
    (a) => a.id !== '__slot_empty' && (a.kind === 'video' || a.kind === 'image'),
  );

  return (
    <>
      {/* Sheet: Layout (Claude Design 2-step flow: Paso 1 Elegir Layout -> Paso 2 Asignar Clips) */}
      <Sheet open={sheet === 'layout'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          {(() => {
            const spec = SCENE_LAYOUT_SPECS[layout];
            const maxSlots = spec.collageBoxes
              ? spec.collageBoxes.length
              : spec.pipLayout
                ? 1
                : 0;
            const needsClipsStep = maxSlots > 0;
            const secondaryAssets = projectVideoAssets.filter(
              (a) => a.id !== targetNarrativeClip?.assetId,
            );
            const selectableAssets =
              secondaryAssets.length > 0 && maxSlots === 1 ? secondaryAssets : projectVideoAssets;

            const handleNextFromPick = () => {
              if (needsClipsStep) {
                if (layoutAssetIds.length === 0 && selectableAssets[0]) {
                  setLayoutAssetIds(
                    maxSlots === 1
                      ? [selectableAssets[0].id]
                      : selectableAssets.slice(0, maxSlots).map((a) => a.id),
                  );
                }
                setLayoutStep('clips');
              } else {
                void handleSaveLayout(layout, []);
              }
            };

            if (layoutStep === 'pick') {
              return (
                <div className="flex flex-col gap-4">
                  {/* Header diseño: título + botón circular con flecha */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-[17px] font-bold tracking-tight text-foreground">
                        Layouts
                      </h3>
                      <p className="truncate text-xs text-muted-foreground">
                        {targetNarrativeClip
                          ? `${spec.label} · desde ${formatTimecode(targetNarrativeClip.startSec)}`
                          : spec.label}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={needsClipsStep ? 'Continuar a elegir clips' : 'Aplicar layout'}
                      onClick={handleNextFromPick}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground text-background shadow-sm transition-transform active:scale-95 cursor-pointer"
                    >
                      <ArrowRight className="size-5" weight="bold" />
                    </button>
                  </div>

                  {/* Section 1: Talking head */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-muted-foreground">Talking head</div>
                    <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none]">
                      {TALKING_HEAD_LAYOUTS.map((item) => {
                        const active = layout === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setLayout(item.id)}
                            className="flex shrink-0 flex-col items-center gap-1.5 cursor-pointer group"
                          >
                            <div
                              className={cn(
                                'flex h-[74px] w-[66px] items-center justify-center rounded-2xl border transition-all duration-150 active:scale-95',
                                active
                                  ? 'border-2 border-foreground bg-secondary shadow-sm'
                                  : 'border-border/70 bg-secondary/45 group-hover:bg-secondary/70',
                              )}
                            >
                              <LayoutPreviewIcon layout={item.id} />
                            </div>
                            <span
                              className={cn(
                                'text-[11px] font-medium leading-tight',
                                active ? 'font-semibold text-foreground' : 'text-muted-foreground',
                              )}
                            >
                              {item.shortLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Section 2: Multi-clip · 2 a 4 clips */}
                  <div className="space-y-2">
                    <div className="flex items-baseline gap-1.5 text-xs">
                      <span className="font-semibold text-muted-foreground">Multi-clip</span>
                      <span className="text-muted-foreground/60">· 2 a 4 clips</span>
                    </div>
                    <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none]">
                      {MULTI_CLIP_LAYOUTS.map((item) => {
                        const active = layout === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setLayout(item.id)}
                            className="flex shrink-0 flex-col items-center gap-1.5 cursor-pointer group"
                          >
                            <div
                              className={cn(
                                'flex h-[74px] w-[66px] items-center justify-center rounded-2xl border transition-all duration-150 active:scale-95',
                                active
                                  ? 'border-2 border-foreground bg-secondary shadow-sm'
                                  : 'border-border/70 bg-secondary/45 group-hover:bg-secondary/70',
                              )}
                            >
                              <LayoutPreviewIcon layout={item.id} />
                            </div>
                            <span
                              className={cn(
                                'text-[11px] font-medium leading-tight',
                                active ? 'font-semibold text-foreground' : 'text-muted-foreground',
                              )}
                            >
                              {item.shortLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            // Paso 2: Asignar clips al layout elegido (Split-screen, Reacción, Presenter, PiP, Collage)
            const isSplitPair = layout === 'split_screen' || layout === 'reaction_top';
            const editableZoneLabel =
              layout === 'split_screen'
                ? 'Arriba'
                : layout === 'reaction_top'
                  ? 'Abajo'
                  : layout === 'presenter_cutout'
                    ? 'Fondo'
                    : 'Burbuja / Overlay';
            const lockedZoneLabel =
              layout === 'reaction_top' ? 'Arriba · Tú' : 'Abajo · Tú';

            return (
              <div className="flex flex-col gap-4">
                {/* Step 2 Header diseño: < Título + botón circular con check */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label="Volver a layouts"
                    onClick={() => setLayoutStep('pick')}
                    className="inline-flex min-w-0 items-center gap-0.5 text-[17px] font-bold tracking-tight text-foreground active:opacity-70 cursor-pointer"
                  >
                    <CaretLeft className="size-5 shrink-0" weight="bold" />
                    <span className="truncate">{spec.label}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Confirmar layout"
                    onClick={() => void handleSaveLayout(layout, layoutAssetIds)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground text-background shadow-sm transition-transform active:scale-95 cursor-pointer"
                  >
                    <Check className="size-5" weight="bold" />
                  </button>
                </div>

                {/* Sub-header según diseño: zona editable + Invertir / hint de intercambio */}
                {maxSlots === 1 ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] text-muted-foreground">
                      Elige el clip de{' '}
                      <span className="font-bold text-foreground">{editableZoneLabel}</span>
                    </span>
                    {isSplitPair ? (
                      <button
                        type="button"
                        onClick={() =>
                          setLayout((prev) =>
                            prev === 'split_screen' ? 'reaction_top' : 'split_screen',
                          )
                        }
                        aria-label="Invertir split"
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary px-3.5 py-2 text-xs font-semibold text-foreground transition-transform active:scale-95 cursor-pointer"
                      >
                        <ArrowsDownUp className="size-3.5" weight="bold" />
                        <span>Invertir</span>
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-muted-foreground">
                      Arrastra una celda para intercambiar
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-foreground/80">
                      {layoutAssetIds.length} de {selectableAssets.length}
                    </span>
                  </div>
                )}

                {/* 9:16 Video Thumbnail Picker */}
                <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none]">
                  {selectableAssets.map((asset) => {
                    const idx = layoutAssetIds.indexOf(asset.id);
                    const picked = idx >= 0;
                    const thumb = thumbUrlFor(asset.url);
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => {
                          if (maxSlots === 1) {
                            setLayoutAssetIds([asset.id]);
                          } else {
                            setLayoutAssetIds((prev) =>
                              picked
                                ? prev.filter((x) => x !== asset.id)
                                : prev.length < maxSlots
                                  ? [...prev, asset.id]
                                  : [...prev.slice(1), asset.id],
                            );
                          }
                        }}
                        className="flex w-[74px] shrink-0 flex-col items-start gap-1.5 cursor-pointer"
                      >
                        <div
                          className={cn(
                            'relative h-[106px] w-[74px] overflow-hidden rounded-xl border bg-secondary/70 transition-all active:scale-95',
                            picked
                              ? 'border-2 border-foreground shadow-sm'
                              : 'border-border/60 opacity-85 hover:opacity-100',
                          )}
                        >
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={asset.label}
                              className="h-full w-full object-cover"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = 'none';
                              }}
                            />
                          ) : null}
                          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/15" />

                          {picked && maxSlots === 1 ? (
                            <span className="absolute top-1.5 left-1.5 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-black shadow">
                              {editableZoneLabel}
                            </span>
                          ) : null}

                          {picked && maxSlots > 1 ? (
                            <span className="absolute top-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/80 text-[11px] font-bold text-white ring-1 ring-white/30">
                              {idx + 1}
                            </span>
                          ) : null}

                          <span className="absolute right-1.5 bottom-1 text-[10px] font-semibold tabular-nums text-white/95">
                            {fmtDur(asset.durationSec)}
                          </span>
                        </div>
                        <span
                          className={cn(
                            'w-full truncate text-left text-[11px]',
                            picked ? 'font-semibold text-foreground' : 'text-muted-foreground',
                          )}
                        >
                          {asset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Locked Primary Spine Row + Invert Button (matches Claude Design page 60) */}
                {maxSlots === 1 ? (
                  <div className="space-y-3 border-t border-border/60 pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="flex flex-col gap-0.5">
                          <span
                            className={cn(
                              'h-2.5 w-3.5 rounded-[2px]',
                              layout === 'reaction_top' ? 'bg-foreground' : 'bg-muted-foreground/35',
                            )}
                          />
                          <span
                            className={cn(
                              'h-2.5 w-3.5 rounded-[2px]',
                              layout === 'reaction_top' ? 'bg-muted-foreground/35' : 'bg-foreground',
                            )}
                          />
                        </div>
                        <div>
                          <div className="text-sm font-bold leading-tight text-foreground">
                            {lockedZoneLabel}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Tu línea principal, no se cambia
                          </div>
                        </div>
                      </div>
                      <LockSimple className="size-4 shrink-0 text-muted-foreground/70" />
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* Sheet: Hook / Texto (Edits-grade tabs: Texto · Fuente · Color) */}
      <Sheet open={sheet === 'hook'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title={targetGraphicClip ? 'Editar texto' : 'Hook y texto'}
            onCancel={onClose}
            onConfirm={() => void handleSaveHook()}
          />

          {/* Icon Tab Strip matching Edits */}
          <div className="flex items-center justify-center gap-3">
            {(
              [
                { id: 'text', label: 'Texto', icon: PencilSimple },
                { id: 'font', label: 'Fuente', icon: TextAa },
                { id: 'color', label: 'Color', icon: Palette },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = hookTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-label={tab.label}
                  onClick={() => setHookTab(tab.id)}
                  className={cn(
                    'flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.95] cursor-pointer',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary/60 text-foreground/80',
                  )}
                >
                  <Icon className="size-4" weight="bold" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {hookTab === 'text' ? (
            <>
              <div className="flex items-center gap-2 rounded-2xl border border-border bg-background px-3.5 py-2">
                <input
                  value={hookText}
                  onChange={(e) => onHookTextChange(e.target.value)}
                  placeholder="Texto del hook..."
                  className="min-w-0 flex-1 bg-transparent text-[16px] font-semibold text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!hookText.trim()) return;
                    void onDispatchCommand({
                      type: 'add_text_block',
                      text: hookText.trim(),
                      startSec: Number(clock.getCurrentSec().toFixed(2)),
                      durationSec: 3,
                      styleId: hookStyle,
                    }).then(() => {
                      onHookTextChange('');
                      onClose();
                      toast.success('Texto añadido en el punto actual');
                    });
                  }}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[var(--ai-border)] bg-ai-surface px-3 text-xs font-semibold text-ai active:scale-[0.96] cursor-pointer"
                >
                  <Sparkles className="size-3.5" weight="fill" />
                  Aquí
                </button>
              </div>

              <SegmentedControl
                value={hookLayer}
                onValueChange={(next) => {
                  if (next) onHookLayerChange(next);
                }}
                className="w-full"
              >
                <SegmentedControlItem value="front">Delante de ti</SegmentedControlItem>
                <SegmentedControlItem value="behind">Detrás de ti</SegmentedControlItem>
              </SegmentedControl>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Estilo</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenLibrary();
                    }}
                    className="text-xs font-semibold text-ai cursor-pointer"
                  >
                    Librería
                  </button>
                </div>
                <div className="no-scrollbar -mx-1.5 -my-1.5 flex gap-2 overflow-x-auto p-1.5">
                  {HOOK_STYLES.map((st) => {
                    const active = hookStyle === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => onHookStyleChange(st.id)}
                        className={cn(
                          'flex h-16 w-[76px] shrink-0 items-center justify-center rounded-2xl border bg-background transition-[transform,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer',
                          active ? 'border-foreground ring-1 ring-foreground' : 'border-border',
                        )}
                      >
                        <span className={cn('text-sm', st.className)}>{st.sample}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}

          {hookTab === 'font' ? (
            <div className="grid grid-cols-2 gap-2">
              {TEXT_FONTS.map((f) => {
                const active = hookFont === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onHookFontChange(f.id)}
                    className={cn(
                      'flex h-12 items-center justify-center rounded-xl border bg-secondary/40 text-sm transition-[transform,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer',
                      active
                        ? 'border-foreground bg-secondary text-foreground'
                        : 'border-border text-foreground/85',
                      f.previewClass,
                    )}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          ) : null}

          {hookTab === 'color' ? (
            <ColorPicker
              value={hookColor}
              onChange={(hex) => onHookColorChange(hex)}
              showSwatches={true}
              showHexInput={false}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Sheet: Elementos (stickers, burbujas, flechas de tu librería, sin salir del editor) */}
      <Sheet open={sheet === 'elementos'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          {(() => {
            const replaceClip =
              selectedClip?.kind === 'graphic'
                ? (timeline.graphicClips.find((c) => c.id === selectedClip.id)?.html
                  ? timeline.graphicClips.find((c) => c.id === selectedClip.id)
                  : null)
                : null;
            const placeElement = (item: LibraryItem) => {
              const html = item.element?.innerHtml?.trim();
              if (!html) {
                toast.error('Ese recurso no tiene contenido para colocar');
                return;
              }
              if (replaceClip) {
                void onDispatchCommand({
                  type: 'update_text_block',
                  clipId: replaceClip.id,
                  text: item.name,
                  html,
                }).then(() => {
                  onClose();
                  toast.success('Elemento cambiado');
                });
              } else {
                void onDispatchCommand({
                  type: 'add_element_from_library',
                  libraryItemId: item.id,
                  startSec: Number(clock.getCurrentSec().toFixed(2)),
                  durationSec: 3,
                }).then(() => {
                  toast.success(`"${item.name}" añadido`);
                });
              }
            };
            return (
              <div className="flex flex-col gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-[17px] font-bold tracking-tight text-foreground">
                      Elementos
                    </h3>
                    <p className="truncate text-xs text-muted-foreground">
                      {replaceClip
                        ? 'Toca para cambiar el elemento seleccionado'
                        : `Se coloca en ${formatTimecode(currentSec)} · arrástralo en el preview`}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Cerrar elementos"
                    onClick={onClose}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground text-background shadow-sm transition-transform active:scale-95 cursor-pointer"
                  >
                    <X className="size-5" weight="bold" />
                  </button>
                </div>

                {libraryItems.length > 0 ? (
                  <div className="grid max-h-64 grid-cols-3 gap-2.5 overflow-y-auto pb-1">
                    {libraryItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => placeElement(item)}
                        className="flex flex-col items-stretch gap-1.5 cursor-pointer group"
                      >
                        <div className="relative flex h-[92px] items-center justify-center overflow-hidden rounded-2xl border border-border/70 bg-secondary/45 transition-all active:scale-95 group-hover:bg-secondary/70">
                          {item.element?.innerHtml?.trim() ? (
                            <div
                              aria-hidden
                              className="pointer-events-none flex h-full w-full items-center justify-center overflow-hidden"
                            >
                              <div
                                className="origin-center scale-[0.28]"
                                style={{ width: 360 }}
                                dangerouslySetInnerHTML={{
                                  __html: sanitizeOverlayHtml(item.element.innerHtml),
                                }}
                              />
                            </div>
                          ) : (
                            <Sticker className="size-6 text-muted-foreground" weight="bold" />
                          )}
                        </div>
                        <span className="truncate text-center text-[11px] font-medium text-muted-foreground">
                          {item.name}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    Aún no tienes elementos. Guarda burbujas, stickers y flechas en tu librería
                    para colocarlas aquí sin salir del editor.
                  </div>
                )}
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* Sheet: Audio / Música */}
      <Sheet open={sheet === 'audio'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Audio y música"
            onCancel={onClose}
            onConfirm={() => void handleSaveAudio()}
          />

          {targetAudioClip ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between rounded-2xl border border-border bg-secondary/40 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Music className="size-4 shrink-0 text-ai" />
                  <span className="truncate text-sm font-semibold">{targetAudioClip.label}</span>
                </div>
                <button
                  type="button"
                  aria-label="Eliminar pista de audio"
                  onClick={() => {
                    void onDispatchCommand({ type: 'remove_audio', clipId: targetAudioClip.id });
                    toast.success('Audio eliminado');
                  }}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-destructive hover:bg-destructive/10 cursor-pointer"
                >
                  <Trash className="size-4" />
                </button>
              </div>

              <div className="flex flex-col gap-1.5 rounded-2xl bg-secondary/40 px-3.5 py-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-muted-foreground">Volumen</span>
                  <span className="font-semibold tabular-nums text-foreground">{volumeDb} dB</span>
                </div>
                <input
                  type="range"
                  min={-24}
                  max={6}
                  step={1}
                  value={volumeDb}
                  onChange={(e) => setVolumeDb(Number(e.target.value))}
                  className="w-full accent-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1.5 rounded-2xl bg-secondary/40 p-3">
                  <span className="text-xs font-medium text-muted-foreground">Fade In</span>
                  <div className="flex flex-wrap gap-1">
                    {FADE_OPTIONS.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setFadeInSec(sec)}
                        className={cn(
                          'rounded-lg px-2 py-1 text-xs font-semibold cursor-pointer',
                          fadeInSec === sec
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-background text-foreground',
                        )}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-1.5 rounded-2xl bg-secondary/40 p-3">
                  <span className="text-xs font-medium text-muted-foreground">Fade Out</span>
                  <div className="flex flex-wrap gap-1">
                    {FADE_OPTIONS.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setFadeOutSec(sec)}
                        className={cn(
                          'rounded-lg px-2 py-1 text-xs font-semibold cursor-pointer',
                          fadeOutSec === sec
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-background text-foreground',
                        )}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
              No hay música en el timeline todavía. Añade una pista desde tu librería.
            </div>
          )}

          {libraryItems.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">Desde tu librería</span>
              <div className="flex max-h-36 flex-col gap-1.5 overflow-y-auto">
                {libraryItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      void onDispatchCommand({
                        type: 'add_audio_from_library',
                        libraryItemId: item.id,
                        startSec: Number(clock.getCurrentSec().toFixed(2)),
                        volumeDb: -10,
                      }).then(() => toast.success(`"${item.name}" añadido`));
                    }}
                    className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2 text-left text-xs font-medium hover:bg-secondary/60 cursor-pointer"
                  >
                    <span className="truncate">{item.name}</span>
                    <span className="text-ai font-semibold">Añadir</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Sheet: Voz */}
      <Sheet open={sheet === 'voice'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Voz y limpieza"
            onCancel={onClose}
            onConfirm={() => void handleSaveVoice()}
          />

          <div className="flex items-center justify-between rounded-2xl bg-secondary/50 px-3.5 py-3">
            <span className="text-sm font-medium">Silenciar voz original</span>
            <Switch
              checked={narrativeMuted}
              onCheckedChange={(muted) => {
                if (!timeline.trackIds.narrative) return;
                void onDispatchCommand({
                  type: 'toggle_track_mute',
                  trackId: timeline.trackIds.narrative,
                  muted,
                });
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5 rounded-2xl bg-secondary/40 px-3.5 py-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-muted-foreground">Ganancia del clip actual</span>
              <span className="font-semibold tabular-nums text-foreground">{voiceVolumeDb} dB</span>
            </div>
            <input
              type="range"
              min={-12}
              max={6}
              step={1}
              value={voiceVolumeDb}
              onChange={(e) => setVoiceVolumeDb(Number(e.target.value))}
              className="w-full accent-foreground"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={!targetNarrativeClip || busyJob === 'denoise'}
              onClick={() => void handleRunDenoise()}
              className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-3.5 py-3 text-xs font-semibold text-ai disabled:opacity-40 active:scale-[0.97] cursor-pointer"
            >
              <Waveform className="size-4" />
              {busyJob === 'denoise' ? 'Limpiando...' : 'Limpiar ruido'}
            </button>

            <label className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-secondary px-3.5 py-3 text-xs font-semibold text-foreground active:scale-[0.97] cursor-pointer">
              <UploadSimple className="size-4" />
              {busyJob === 'voiceover' ? 'Subiendo...' : 'Subir voz en off'}
              <input
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleUploadVoiceover(file);
                }}
              />
            </label>
          </div>
        </SheetContent>
      </Sheet>

      {/* Sheet: Subtítulos (Edits-grade tabs: Texto · Fuente · Color) */}
      <Sheet open={sheet === 'captions'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Subtítulos"
            onCancel={onClose}
            onConfirm={() => void handleSaveCaptionEdit()}
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {(
                [
                  { id: 'text', label: 'Texto', icon: PencilSimple },
                  { id: 'font', label: 'Fuente', icon: TextAa },
                  { id: 'color', label: 'Color', icon: Palette },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = captionTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-label={tab.label}
                    onClick={() => setCaptionTab(tab.id)}
                    className={cn(
                      'flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.95] cursor-pointer',
                      active
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary/60 text-foreground/80',
                    )}
                  >
                    <Icon className="size-3.5" weight="bold" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
            <Switch
              checked={captionsEnabled}
              onCheckedChange={(enabled) =>
                void onDispatchCommand({ type: 'toggle_captions', enabled })
              }
            />
          </div>

          {captionTab === 'text' ? (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">Estilo</span>
                <div className="no-scrollbar -mx-1.5 -my-1.5 flex gap-2 overflow-x-auto p-1.5">
                  {CAPTION_STYLES.map((st) => {
                    const active = timeline.captionStyleId === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() =>
                          void onDispatchCommand({ type: 'set_caption_style', styleId: st.id })
                        }
                        className={cn(
                          'flex shrink-0 flex-col items-center gap-1.5 rounded-2xl border bg-background px-3 py-2.5 transition-[transform,border-color] active:scale-[0.96] cursor-pointer',
                          active ? 'border-foreground ring-1 ring-foreground' : 'border-border',
                        )}
                      >
                        <span className={cn('rounded-lg px-2 py-0.5 text-[11px]', st.preview)}>
                          Hola
                        </span>
                        <span className="text-[11px] font-medium text-foreground">{st.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {timeline.captionClips.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-muted-foreground">Frases en el timeline</span>
                  <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
                    {timeline.captionClips.map((cap) => {
                      const isEditing = editingCaptionId === cap.id;
                      return (
                        <div
                          key={cap.id}
                          className={cn(
                            'flex flex-col gap-1.5 rounded-xl border p-2.5',
                            isEditing
                              ? 'border-foreground bg-secondary/60'
                              : 'border-border bg-background',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              clock.seek(cap.startSec + 0.05);
                              setEditingCaptionId(cap.id);
                              // Restaura borrador sin guardar antes que el texto viejo.
                              setEditingCaptionText(readDraftValue(captionDraftKey(cap.id), cap.text));
                            }}
                            className="flex items-center justify-between gap-2 text-left cursor-pointer"
                          >
                            <span className="truncate text-xs font-semibold text-foreground">
                              {cap.text}
                            </span>
                            <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                              {formatTimecode(cap.startSec)}
                            </span>
                          </button>
                          {isEditing ? (
                            <input
                              value={editingCaptionText}
                              onChange={(e) => setEditingCaptionText(e.target.value)}
                              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-[16px] text-foreground focus:outline-none"
                            />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                  Regenera el borrador desde Tomas para generar subtítulos del guión.
                </div>
              )}
            </>
          ) : null}

          {captionTab === 'font' ? (
            <div className="grid grid-cols-2 gap-2">
              {TEXT_FONTS.map((f) => {
                const active = captionFont === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setCaptionFont(f.id);
                      void onDispatchCommand({ type: 'set_caption_style', fontFamily: f.id });
                    }}
                    className={cn(
                      'flex h-12 items-center justify-center rounded-xl border bg-secondary/40 text-sm transition-[transform,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer',
                      active
                        ? 'border-foreground bg-secondary text-foreground'
                        : 'border-border text-foreground/85',
                      f.previewClass,
                    )}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          ) : null}

          {captionTab === 'color' ? (
            <ColorPicker
              value={captionColor}
              onChange={(hex) => {
                setCaptionColor(hex);
                void onDispatchCommand({ type: 'set_caption_style', color: hex });
              }}
              showSwatches={true}
              showHexInput={false}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Sheet: Overlay / B-roll */}
      <Sheet open={sheet === 'overlay'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader title="Overlay y B-roll" onCancel={onClose} onConfirm={onClose} />

          {targetOverlayClip ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Posición del overlay activo
              </span>
              <div className="grid grid-cols-2 gap-2">
                {OVERLAY_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      void onDispatchCommand({
                        type: 'update_overlay_transform',
                        clipId: targetOverlayClip.id,
                        box: preset.box,
                      }).then(() => toast.success(`Posición: ${preset.label}`));
                    }}
                    className="flex items-center justify-between rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-xs font-medium text-foreground active:scale-[0.97] cursor-pointer"
                  >
                    <span>{preset.label}</span>
                    <Check className="size-3.5 text-muted-foreground" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Añadir clip del proyecto como overlay aquí ({formatTimecode(currentSec)})
            </span>
            <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none]">
              {projectVideoAssets.map((asset) => {
                const thumb = asset.kind === 'image' ? asset.url : thumbUrlFor(asset.url);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => {
                      void onDispatchCommand({
                        type: 'add_overlay_media',
                        assetId: asset.id,
                        startSec: Number(clock.getCurrentSec().toFixed(2)),
                        durationSec: Math.min(4, Math.max(1.5, asset.durationSec || 3)),
                      }).then(() => {
                        onClose();
                        toast.success('Overlay añadido');
                      });
                    }}
                    className="flex w-[74px] shrink-0 flex-col items-start gap-1.5 cursor-pointer"
                  >
                    <div className="relative h-[106px] w-[74px] overflow-hidden rounded-xl border border-border/60 bg-secondary/70 opacity-85 transition-all active:scale-95 hover:opacity-100">
                      <ClipMediaPreview poster={thumb} video={asset.kind === 'video' ? asset.url : null} />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/15" />
                      <span className="absolute right-1.5 bottom-1 text-[10px] font-semibold tabular-nums text-white/95">
                        {fmtDur(asset.durationSec)}
                      </span>
                    </div>
                    <span className="w-full truncate text-left text-[11px] text-muted-foreground">
                      {asset.label}
                    </span>
                  </button>
                );
              })}
              {libraryItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    void onDispatchCommand({
                      type: 'add_overlay_from_library',
                      libraryItemId: item.id,
                      startSec: Number(clock.getCurrentSec().toFixed(2)),
                      durationSec: 3,
                    }).then(() => {
                      onClose();
                      toast.success(`"${item.name}" añadido`);
                    });
                  }}
                  className="flex w-[74px] shrink-0 flex-col items-start gap-1.5 cursor-pointer"
                >
                  <div className="relative flex h-[106px] w-[74px] items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-secondary/70 opacity-85 transition-all active:scale-95 hover:opacity-100">
                    {item.filePath ? (
                      <LibraryBackgroundPreview item={item} />
                    ) : (
                      <Sparkles className="size-6 text-muted-foreground" weight="bold" />
                    )}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/15" />
                    <span className="absolute top-1.5 left-1.5 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-black shadow">
                      Librería
                    </span>
                  </div>
                  <span className="w-full truncate text-left text-[11px] text-muted-foreground">
                    {item.name}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Sheet: Recorte de persona */}
      <Sheet open={sheet === 'cutout'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Recorte de persona"
            onCancel={onClose}
            onConfirm={() => void handleSaveCutout()}
          />

          <div className="flex items-center justify-between rounded-2xl bg-secondary/50 px-3.5 py-3">
            <div className="flex flex-col">
              <span className="text-sm font-medium">Quitar fondo automáticamente</span>
              <span className="text-xs text-muted-foreground">
                Permite poner texto y gráficos detrás de ti
              </span>
            </div>
            <Switch checked={autoCutout} onCheckedChange={setAutoCutout} />
          </div>

          <button
            type="button"
            disabled={!targetCutoutClip || busyJob === 'cutout'}
            onClick={() => void handleRunCutoutJob()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-[var(--ai-border)] bg-ai-surface px-4 py-3 text-sm font-semibold text-ai disabled:opacity-40 active:scale-[0.98] cursor-pointer"
          >
            <Mic className="hidden" />
            <Sparkles className="size-4" weight="fill" />
            {busyJob === 'cutout' ? 'Procesando máscara...' : 'Generar máscara de recorte ahora'}
          </button>
        </SheetContent>
      </Sheet>

      {/* Sheet: Velocidad (Speed) */}
      <Sheet open={sheet === 'speed'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Velocidad"
            onCancel={onClose}
            onConfirm={() => {
              if (!targetNarrativeClip) {
                onClose();
                return;
              }
              void onDispatchCommand({
                type: 'set_clip_speed',
                clipId: targetNarrativeClip.id,
                speed: speedValue,
              }).then(() => {
                onClose();
                toast.success(`Velocidad ${speedValue}x aplicada`);
              });
            }}
          />

          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-muted-foreground">Multiplicador</span>
              <span className="font-mono text-sm font-bold tabular-nums text-foreground">
                {speedValue.toFixed(2).replace(/\.00$/, '')}x
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.05}
              value={speedValue}
              onChange={(e) => setSpeedValue(Number(e.target.value))}
              className="w-full accent-foreground"
            />
            <div className="grid grid-cols-6 gap-1.5">
              {SPEED_PRESETS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSpeedValue(sp)}
                  className={cn(
                    'h-9 rounded-xl border text-xs font-semibold tabular-nums transition-colors cursor-pointer',
                    Math.abs(speedValue - sp) < 0.01
                      ? 'border-foreground bg-primary text-primary-foreground'
                      : 'border-border bg-secondary/40 text-foreground',
                  )}
                >
                  {sp}x
                </button>
              ))}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Sheet: Encuadre / Recorte (Crop & Framing) */}
      <Sheet open={sheet === 'framing'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Encuadre"
            onCancel={onClose}
            onConfirm={() => {
              if (!targetNarrativeClip) {
                onClose();
                return;
              }
              void onDispatchCommand({
                type: 'set_clip_framing',
                clipId: targetNarrativeClip.id,
                zoom: framingZoom,
                x: framingX,
                y: framingY,
              }).then(() => {
                onClose();
                toast.success('Encuadre actualizado');
              });
            }}
          />

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5 rounded-2xl bg-secondary/40 px-3.5 py-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-muted-foreground">Zoom</span>
                <span className="font-semibold tabular-nums text-foreground">
                  {Math.round(framingZoom * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={2.2}
                step={0.05}
                value={framingZoom}
                onChange={(e) => setFramingZoom(Number(e.target.value))}
                className="w-full accent-foreground"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1.5 rounded-2xl bg-secondary/40 px-3.5 py-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Horizontal</span>
                  <span className="font-semibold tabular-nums">{framingX}%</span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={1}
                  value={framingX}
                  onChange={(e) => setFramingX(Number(e.target.value))}
                  className="w-full accent-foreground"
                />
              </div>
              <div className="flex flex-col gap-1.5 rounded-2xl bg-secondary/40 px-3.5 py-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Vertical</span>
                  <span className="font-semibold tabular-nums">{framingY}%</span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={1}
                  value={framingY}
                  onChange={(e) => setFramingY(Number(e.target.value))}
                  className="w-full accent-foreground"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setFramingZoom(1);
                setFramingX(0);
                setFramingY(0);
              }}
              className="self-center text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Restablecer encuadre
            </button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Sheet: Reemplazar clip (Replace) */}
      <Sheet open={sheet === 'replace'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader title="Reemplazar clip" onCancel={onClose} onConfirm={onClose} />

          <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none]">
            {projectVideoAssets.map((asset) => {
              const thumb = thumbUrlFor(asset.url);
              const targetId = selectedClip?.id ?? targetNarrativeClip?.id;
              const targetAssetId =
                timeline.narrativeClips.find((c) => c.id === targetId)?.assetId ??
                timeline.mediaOverlayClips.find((c) => c.id === targetId)?.assetId;
              const isCurrent = targetAssetId != null && targetAssetId === asset.id;
              return (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => {
                    const targetId = selectedClip?.id ?? targetNarrativeClip?.id;
                    if (!targetId) return;
                    void onDispatchCommand({
                      type: 'replace_clip_asset',
                      clipId: targetId,
                      assetId: asset.id,
                    }).then(() => {
                      onClose();
                      toast.success('Clip reemplazado');
                    });
                  }}
                  className="flex w-[74px] shrink-0 flex-col items-start gap-1.5 cursor-pointer"
                >
                  <div
                    className={cn(
                      'relative h-[106px] w-[74px] overflow-hidden rounded-xl border bg-secondary/70 transition-all active:scale-95',
                      isCurrent
                        ? 'border-2 border-foreground shadow-sm'
                        : 'border-border/60 opacity-85 hover:opacity-100',
                    )}
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={asset.label}
                        className="h-full w-full object-cover"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    ) : null}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/15" />
                    {isCurrent ? (
                      <span className="absolute top-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-background shadow">
                        <Check className="size-3" weight="bold" />
                      </span>
                    ) : null}
                    <span className="absolute right-1.5 bottom-1 text-[10px] font-semibold tabular-nums text-white/95">
                      {fmtDur(asset.durationSec)}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'w-full truncate text-left text-[11px]',
                      isCurrent ? 'font-semibold text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {asset.label}
                  </span>
                </button>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>

      {/* Sheet: Recursos de ranuras vivas del clip seleccionado */}
      <Sheet open={sheet === 'slots'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader title="Recursos del clip" onCancel={onClose} onConfirm={onClose} />
          {(() => {
            const selectedMedia = selectedClip
              ? timeline.mediaOverlayClips.find((c) => c.id === selectedClip.id)
              : undefined;
            const slotTargets = (
              selectedMedia?.slot
                ? [selectedMedia]
                : timeline.mediaOverlayClips.filter(
                    (c) => c.slot && c.slot.parentClipId === selectedClip?.id,
                  )
            ).filter((c) => c.slot);
            const targets = slotTargets.length > 0 ? slotTargets : timeline.mediaOverlayClips.filter((c) => c.slot);
            if (targets.length === 0) {
              return (
                <p className="text-sm text-muted-foreground">
                  Este clip no tiene ranuras. El agente las declara al generar clips con huecos para tus fotos o videos.
                </p>
              );
            }
            return (
              <div className="flex max-h-[52dvh] flex-col gap-4 overflow-y-auto pb-1">
                {targets.map((slotClip) => {
                  const slot = slotClip.slot!;
                  const acceptsKind = (k: string) =>
                    slot.accepts === 'any' || slot.accepts === k;
                  const docCandidates = projectVideoAssets.filter(
                    (a) => acceptsKind(a.kind),
                  );
                  const docIds = new Set(docCandidates.map((a) => a.id));
                  const briefCandidates = (state.brief?.attachments ?? []).filter(
                    (a) =>
                      (a.kind === 'video' || a.kind === 'image') &&
                      a.filePath &&
                      acceptsKind(a.kind) &&
                      !docIds.has(a.id),
                  );
                  const currentAsset = timeline.assets[slotClip.assetId];
                  const fillWith = async (assetId: string) => {
                    try {
                      await onDispatchCommand({ type: 'replace_clip_asset', clipId: slotClip.id, assetId });
                      toast.success(`Recurso añadido: ${slot.label}`);
                    } catch (err) {
                      toast.error('No se pudo asignar el recurso', err instanceof Error ? err.message : undefined);
                    }
                  };
                  const cardFor = (key: string, label: string, thumb: string | null, video: string | null, durSec: number, isCurrent: boolean, onPick: () => void) => (
                    <button
                      key={key}
                      type="button"
                      onClick={onPick}
                      className="flex w-[74px] shrink-0 flex-col items-start gap-1.5 cursor-pointer"
                    >
                      <div
                        className={cn(
                          'relative h-[106px] w-[74px] overflow-hidden rounded-xl border bg-secondary/70 transition-all active:scale-95',
                          isCurrent ? 'border-2 border-foreground shadow-sm' : 'border-border/60 opacity-85 hover:opacity-100',
                        )}
                      >
                        <ClipMediaPreview poster={thumb} video={video} />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/15" />
                        {isCurrent ? (
                          <span className="absolute top-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-background shadow">
                            <Check className="size-3" weight="bold" />
                          </span>
                        ) : null}
                        {durSec > 0 ? (
                          <span className="absolute right-1.5 bottom-1 text-[10px] font-semibold tabular-nums text-white/95">
                            {fmtDur(durSec)}
                          </span>
                        ) : null}
                      </div>
                      <span
                        className={cn(
                          'w-full truncate text-left text-[11px]',
                          isCurrent ? 'font-semibold text-foreground' : 'text-muted-foreground',
                        )}
                      >
                        {label}
                      </span>
                    </button>
                  );
                  return (
                    <div key={slotClip.id} className="flex flex-col gap-2">
                      <div className="flex items-center gap-2">
                        {slot.empty ? (
                          <WarningCircle className="size-4 shrink-0 text-[#FFE45C]" weight="fill" />
                        ) : (
                          <Check className="size-4 shrink-0 text-[var(--status-ready)]" weight="bold" />
                        )}
                        <span className="text-sm font-semibold">{slot.label}</span>
                        <span className="text-xs text-muted-foreground">
                          {slot.empty
                            ? `Vacía · falta ${slot.accepts === 'image' ? 'una foto' : slot.accepts === 'video' ? 'un video' : 'foto o video'}`
                            : (currentAsset?.label ?? 'Rellena')}
                        </span>
                      </div>
                      <div className="-mx-1.5 -my-1.5 flex gap-2.5 overflow-x-auto p-1.5 [scrollbar-width:none]">
                        <label className="flex w-[74px] shrink-0 cursor-pointer flex-col items-start gap-1.5">
                          <span className="flex h-[106px] w-[74px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-secondary/40 text-muted-foreground transition-all active:scale-95">
                            <UploadSimple className="size-5" />
                            <span className="px-1 text-center text-[10px] font-medium leading-tight">
                              {slotBusy === slotClip.id ? 'Subiendo…' : 'Subir nuevo'}
                            </span>
                          </span>
                          <input
                            type="file"
                            accept={slot.accepts === 'image' ? 'image/*' : slot.accepts === 'video' ? 'video/*' : 'image/*,video/*'}
                            disabled={slotBusy !== null}
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              setSlotBusy(slotClip.id);
                              void (async () => {
                                try {
                                  const att = await uploadAttachment(file, { role: 'delivered_clip' });
                                  if (!att) throw new Error('sin respuesta del servidor');
                                  await fillWith(att.id);
                                } catch (err) {
                                  toast.error('No se pudo subir el recurso', err instanceof Error ? err.message : undefined);
                                } finally {
                                  setSlotBusy(null);
                                }
                              })();
                            }}
                          />
                        </label>
                        {docCandidates.map((asset) =>
                          cardFor(
                            asset.id,
                            asset.label,
                            asset.kind === 'image' ? asset.url : thumbUrlFor(asset.url),
                            asset.kind === 'video' ? asset.url : null,
                            asset.durationSec || 0,
                            slotClip.assetId === asset.id,
                            () => fillWith(asset.id),
                          ),
                        )}
                        {briefCandidates.map((att) => {
                          const fname = mediaBasename(att.filePath);
                          const url = projectId && fname ? api.getMediaUrl(projectId, fname) : null;
                          const thumbName = att.thumbnailPath ? mediaBasename(att.thumbnailPath) : null;
                          const thumb =
                            att.kind === 'image'
                              ? url
                              : projectId && thumbName
                                ? api.getMediaUrl(projectId, thumbName)
                                : thumbUrlFor(url);
                          return cardFor(
                            att.id,
                            att.label || att.id,
                            thumb,
                            att.kind === 'video' ? url : null,
                            att.durationSec ?? 0,
                            slotClip.assetId === att.id,
                            () => fillWith(att.id),
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* Sheet: Transición entre clips */}
      <Sheet open={sheet === 'transition'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="bottom">
          <DrawerActionHeader
            title="Transición"
            onCancel={onClose}
            onConfirm={() => {
              if (transitionAtSec == null) {
                onClose();
                return;
              }
              void onDispatchCommand({
                type: 'set_transition',
                atSec: transitionAtSec,
                effect: transitionEffect,
                durationSec: transitionDur,
              }).then(() => {
                onClose();
                toast.success(
                  transitionEffect === 'none' ? 'Transición eliminada' : 'Transición aplicada',
                );
              });
            }}
          />

          <div className="grid grid-cols-3 gap-2">
            {TRANSITION_EFFECTS.map((tr) => (
              <button
                key={tr.id}
                type="button"
                onClick={() => setTransitionEffect(tr.id)}
                className={cn(
                  'flex h-12 items-center justify-center rounded-2xl border px-2 text-xs font-semibold transition-colors cursor-pointer',
                  transitionEffect === tr.id
                    ? 'border-foreground bg-primary text-primary-foreground'
                    : 'border-border bg-secondary/40 text-foreground',
                )}
              >
                {tr.label}
              </button>
            ))}
          </div>

          {transitionEffect !== 'none' ? (
            <div className="flex flex-col gap-1.5 rounded-2xl bg-secondary/40 px-3.5 py-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-muted-foreground">Duración</span>
                <span className="font-semibold tabular-nums text-foreground">
                  {transitionDur.toFixed(2)} s
                </span>
              </div>
              <input
                type="range"
                min={0.15}
                max={1.2}
                step={0.05}
                value={transitionDur}
                onChange={(e) => setTransitionDur(Number(e.target.value))}
                className="w-full accent-foreground"
              />
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
