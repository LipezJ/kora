export interface ParsedAsset {
  id: string;
  kind: 'video' | 'image' | 'audio';
  label: string;
  url: string | null;
  matteUrl: string | null;
  durationSec: number;
  hasAudio: boolean;
  /** Probed source dimensions (0 when unknown) — used for aspect-aware cell framing. */
  width: number;
  height: number;
}

export interface ParsedVideoClip {
  id: string;
  trackId: string;
  assetId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  sourceInSec: number;
  sourceOutSec: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
  personMatte: boolean;
  layoutMode: 'full' | 'split_bottom' | 'split_top' | 'presenter_front';
  splitRatio: number;
  muted: boolean;
  volume: number;
  volumeDb: number;
  fadeInSec: number;
  fadeOutSec: number;
  speed: number;
}

/** Placeholder assetId for live slots the creator has not filled yet. */
export const SLOT_EMPTY_ASSET_ID = '__slot_empty';

export interface ParsedMediaOverlayClip {
  id: string;
  trackId: string;
  assetId: string;
  /** Live slot declared by the agent: she fills it from the slot drawer. */
  slot?: {
    label: string;
    accepts: 'image' | 'video' | 'any';
    parentClipId?: string;
    empty: boolean;
  };
  startSec: number;
  endSec: number;
  durationSec: number;
  sourceInSec: number;
  sourceOutSec: number;
  pipLayout?: {
    layout?: string;
    layer?: 'front' | 'behind_person';
    circularMask?: boolean;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    borderRadius?: number;
    rotation?: number;
    /** Content zoom inside the cell (1 = cover fit). */
    zoom?: number;
    /** Focal point of the content in source space (0..1, default 0.5). */
    focusX?: number;
    focusY?: number;
  };
  personMatte: boolean;
  muted: boolean;
  volume: number;
  volumeDb: number;
}

export interface ParsedGraphicClip {
  id: string;
  trackId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  text: string;
  styleId: string;
  personLayer: 'front' | 'behind';
  html?: string;
  libraryItemId?: string;
  timelineBody?: string;
  lottieJson?: string;
  color?: string;
  fontFamily?: string;
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

export interface ParsedCaptionTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  color?: string;
  fontFamily?: string;
}

export interface ParsedCaptionWord {
  w: string;
  s: number;
  e: number;
}

export interface ParsedCaptionClip {
  id: string;
  trackId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  text: string;
  words?: ParsedCaptionWord[];
  /** Word index active at the evaluated frame time (karaoke highlight). */
  activeWordIndex?: number;
}

export interface ParsedAudioClip {
  id: string;
  trackId: string;
  assetId: string;
  label: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  sourceInSec: number;
  volume: number;
  volumeDb: number;
  fadeInSec: number;
  fadeOutSec: number;
  muted: boolean;
}

export interface ParsedTransition {
  id: string;
  atSec: number;
  durationSec: number;
  effect: string;
}

export interface ParsedTrackMeta {
  id: string;
  hidden: boolean;
  muted: boolean;
}

export type ParsedTrackLaneRole =
  | 'graphics'
  | 'elements'
  | 'captions'
  | 'broll'
  | 'audio'
  | 'narrative';

export interface ParsedTrackLane {
  id: string;
  name: string;
  role: ParsedTrackLaneRole;
  hidden: boolean;
  muted: boolean;
  clipIds: string[];
}

export interface ParsedTimeline {
  fps: number;
  totalDurationSec: number;
  captionStyleId: string;
  captionTransform: ParsedCaptionTransform;
  assets: Record<string, ParsedAsset>;
  /** Asset IDs actually referenced by at least one active clip on the timeline */
  referencedAssetIds: string[];
  tracks: ParsedTrackLane[];
  narrativeClips: ParsedVideoClip[];
  mediaOverlayClips: ParsedMediaOverlayClip[];
  graphicClips: ParsedGraphicClip[];
  captionClips: ParsedCaptionClip[];
  audioClips: ParsedAudioClip[];
  transitions: ParsedTransition[];
  trackIds: {
    narrative?: string;
    broll?: string;
    graphics?: string;
    captions?: string;
    audio?: string;
  };
  trackMeta: {
    narrative?: ParsedTrackMeta;
    broll?: ParsedTrackMeta;
    graphics?: ParsedTrackMeta;
    captions?: ParsedTrackMeta;
    audio?: ParsedTrackMeta;
  };
}

export interface ActivePlaybackFrame {
  currentSec: number;
  captionStyleId: string;
  captionTransform: ParsedCaptionTransform;
  narrative: { clip: ParsedVideoClip; asset: ParsedAsset; sourceTimeSec: number } | null;
  mediaOverlays: Array<{ clip: ParsedMediaOverlayClip; asset: ParsedAsset; sourceTimeSec: number }>;
  graphics: ParsedGraphicClip[];
  caption: ParsedCaptionClip | null;
  audio: Array<{ clip: ParsedAudioClip; asset: ParsedAsset; sourceTimeSec: number }>;
  transition: { effect: string; progress: number } | null;
}

function dbToLinear(db: number): number {
  if (db <= -60) return 0;
  return Math.min(2, Math.max(0, Math.pow(10, db / 20)));
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asNumber(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function parseStudioDocument(rawDoc: Record<string, unknown> | null): ParsedTimeline {
  const defaultCaptionTransform: ParsedCaptionTransform = {
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
  };
  const empty: ParsedTimeline = {
    fps: 30,
    totalDurationSec: 0,
    captionStyleId: 'classic',
    captionTransform: defaultCaptionTransform,
    assets: {},
    referencedAssetIds: [],
    tracks: [],
    narrativeClips: [],
    mediaOverlayClips: [],
    graphicClips: [],
    captionClips: [],
    audioClips: [],
    transitions: [],
    trackIds: {},
    trackMeta: {},
  };

  if (!rawDoc) return empty;

  const timeline = asRecord(rawDoc.timeline);
  const canvas = asRecord(rawDoc.canvas);
  const appearance = asRecord(rawDoc.appearance);
  const captionStyle = asRecord(appearance?.captionStyle);
  const captionStyleId =
    typeof captionStyle?.preset === 'string' && captionStyle.preset.trim()
      ? captionStyle.preset
      : 'classic';
  const captionTransform: ParsedCaptionTransform = {
    x: asNumber(captionStyle?.x, 0),
    y: asNumber(captionStyle?.y, 0),
    scale: Math.min(2.5, Math.max(0.5, asNumber(captionStyle?.scale, 1))),
    rotation: asNumber(captionStyle?.rotation, 0),
    color: typeof captionStyle?.color === 'string' ? captionStyle.color : undefined,
    fontFamily: typeof captionStyle?.fontFamily === 'string' ? captionStyle.fontFamily : undefined,
  };

  const fps = Math.max(1, asNumber(timeline?.fps, asNumber(canvas?.fps, 30)));
  const rawAssets = asRecord(rawDoc.assets) ?? {};
  const assets: Record<string, ParsedAsset> = {};

  for (const [id, val] of Object.entries(rawAssets)) {
    const rec = asRecord(val);
    if (!rec) continue;
    const locator = asRecord(rec.locator);
    const meta = asRecord(rec.metadata);
    const kindRaw = String(rec.kind ?? 'video');
    const kind: ParsedAsset['kind'] =
      kindRaw === 'image' ? 'image' : kindRaw === 'audio' ? 'audio' : 'video';
    assets[id] = {
      id,
      kind,
      label: String(rec.label ?? id),
      url: typeof locator?.remoteUrl === 'string' ? locator.remoteUrl : null,
      matteUrl: typeof rec.matteUrl === 'string' ? rec.matteUrl : null,
      durationSec: asNumber(meta?.durationSec, 0),
      hasAudio: Boolean(meta?.hasAudio),
      width: asNumber(meta?.width, 0),
      height: asNumber(meta?.height, 0),
    };
  }

  const narrativeClips: ParsedVideoClip[] = [];
  const mediaOverlayClips: ParsedMediaOverlayClip[] = [];
  const graphicClips: ParsedGraphicClip[] = [];
  const captionClips: ParsedCaptionClip[] = [];
  const audioClips: ParsedAudioClip[] = [];
  const tracks: ParsedTrackLane[] = [];
  const trackIds: ParsedTimeline['trackIds'] = {};
  const trackMeta: ParsedTimeline['trackMeta'] = {};

  const rawTracks = Array.isArray(timeline?.tracks) ? timeline.tracks : [];
  let maxEndSec = 0;

  for (const rawTrack of rawTracks) {
    const track = asRecord(rawTrack);
    if (!track) continue;
    const trackId = String(track.id ?? '');
    const trackName = String(track.name ?? trackId);
    const role = String(track.role ?? '');
    const trackType = String(track.type ?? '');
    const trackHidden = track.hidden === true || track.visible === false;
    const trackMuted = track.muted === true;
    const metaEntry: ParsedTrackMeta = { id: trackId, hidden: trackHidden, muted: trackMuted };

    let laneRole: ParsedTrackLaneRole | null = null;
    if (role === 'primaryNarrative') {
      trackIds.narrative = trackId;
      trackMeta.narrative = metaEntry;
      laneRole = 'narrative';
    } else if (role === 'broll') {
      trackIds.broll = trackId;
      trackMeta.broll = metaEntry;
      laneRole = 'broll';
    } else if (role === 'graphics') {
      trackIds.graphics = trackId;
      trackMeta.graphics = metaEntry;
      laneRole = 'graphics';
    } else if (role === 'managedCaptions') {
      trackIds.captions = trackId;
      trackMeta.captions = metaEntry;
      laneRole = 'captions';
    } else if (role === 'audio' || role === 'music' || trackType === 'audio') {
      trackIds.audio = trackId;
      trackMeta.audio = metaEntry;
      laneRole = 'audio';
    }

    const laneClipIds: string[] = [];
    const clips = Array.isArray(track.clips) ? track.clips : [];
    for (const rawClip of clips) {
      const clip = asRecord(rawClip);
      if (!clip || clip.enabled === false) continue;

      const startFrame = asNumber(clip.startFrame, 0);
      const durationFrames = Math.max(1, asNumber(clip.durationFrames, fps));
      const startSec = startFrame / fps;
      const durationSec = durationFrames / fps;
      const endSec = startSec + durationSec;
      if (endSec > maxEndSec) maxEndSec = endSec;

      const kind = String(clip.kind ?? '');
      const id = String(clip.id ?? `${trackId}_${startFrame}`);
      laneClipIds.push(id);

      if (kind === 'narrative' && !trackHidden) {
        const props = asRecord(clip.properties);
        const framing = asRecord(props?.framing);
        const volumeDb = asNumber(props?.volumeDb, 0);
        const volume =
          typeof props?.volumeDb === 'number'
            ? dbToLinear(volumeDb)
            : asNumber(props?.volume, 1);
        const rawLayoutMode = String(props?.layoutMode ?? 'full');
        const layoutMode: ParsedVideoClip['layoutMode'] =
          rawLayoutMode === 'split_bottom' ||
          rawLayoutMode === 'split_top' ||
          rawLayoutMode === 'presenter_front'
            ? rawLayoutMode
            : 'full';
        narrativeClips.push({
          id,
          trackId,
          assetId: String(clip.assetId ?? ''),
          startSec,
          endSec,
          durationSec,
          sourceInSec: asNumber(clip.sourceInSec, 0),
          sourceOutSec: asNumber(clip.sourceOutSec, durationSec),
          zoom: asNumber(framing?.zoom, 1),
          offsetX: asNumber(framing?.x, 0),
          offsetY: asNumber(framing?.y, 0),
          rotation: asNumber(framing?.rotation, 0),
          personMatte: Boolean(props?.personMatte),
          layoutMode,
          splitRatio: Math.min(
            0.75,
            Math.max(0.25, asNumber(props?.splitRatio, layoutMode === 'split_top' ? 0.42 : 0.5)),
          ),
          muted: trackMuted || Boolean(props?.audioMuted),
          volume,
          volumeDb,
          fadeInSec: asNumber(props?.audioFadeInSec, 0),
          fadeOutSec: asNumber(props?.audioFadeOutSec, 0),
          speed: Math.min(4, Math.max(0.25, asNumber(props?.speed, 1))),
        });
      } else if (kind === 'media' && !trackHidden) {
        const video = asRecord(clip.video);
        const pip = asRecord(clip.pipLayout);
        const box = asRecord(clip.box);
        const volumeDb = asNumber(video?.volumeDb, 0);
        const volume =
          typeof video?.volumeDb === 'number' ? dbToLinear(volumeDb) : 1;
        const pipKind = typeof pip?.layout === 'string' ? pip.layout : undefined;
        const pipLayer: 'front' | 'behind_person' =
          pip?.layer === 'behind_person' || pipKind === 'presenter' ? 'behind_person' : 'front';
        const circularMask = Boolean(pip?.circularMask);

        // Compute semantic defaults from pipLayout.layout so split/presenter/inset work even without explicit `box`
        let defaultBox: { x: number; y: number; width: number; height: number; borderRadius: number } | null = null;
        if (pipKind === 'split') {
          defaultBox = { x: 0, y: 0, width: 1, height: 0.5, borderRadius: 0 };
        } else if (pipKind === 'split-bottom') {
          defaultBox = { x: 0, y: 0.42, width: 1, height: 0.58, borderRadius: 0 };
        } else if (pipKind === 'presenter') {
          defaultBox = { x: 0, y: 0, width: 1, height: 1, borderRadius: 0 };
        } else if (pipKind === 'inset') {
          const pos = String(pip?.position ?? 'bottom-right');
          const w = pip?.size === 'small' ? 0.28 : pip?.size === 'large' ? 0.44 : 0.36;
          const h = circularMask ? w * (1080 / 1920) : 0.26;
          const x = pos.includes('left') ? 0.06 : 1 - w - 0.06;
          const y = pos.includes('top') ? 0.08 : 1 - h - 0.16;
          defaultBox = { x, y, width: w, height: h, borderRadius: circularMask ? 999 : 20 };
        }

        const clampZoom = (v: unknown) =>
          typeof v === 'number' && Number.isFinite(v) ? Math.min(3, Math.max(1, v)) : 1;
        const clampFocus = (v: unknown) =>
          typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5;
        const resolvedPip = box
          ? {
              layout: pipKind,
              layer: pipLayer,
              circularMask,
              x: typeof box.x === 'number' ? box.x : defaultBox?.x,
              y: typeof box.y === 'number' ? box.y : defaultBox?.y,
              width: typeof box.w === 'number' ? box.w : defaultBox?.width,
              height: typeof box.h === 'number' ? box.h : defaultBox?.height,
              borderRadius:
                typeof pip?.borderRadius === 'number'
                  ? pip.borderRadius
                  : (defaultBox?.borderRadius ?? 16),
              rotation: typeof box.rotation === 'number' ? box.rotation : 0,
              zoom: clampZoom(box.zoom),
              focusX: clampFocus(box.focusX),
              focusY: clampFocus(box.focusY),
            }
          : pip
            ? {
                layout: pipKind,
                layer: pipLayer,
                circularMask,
                x: typeof pip.x === 'number' ? pip.x : defaultBox?.x,
                y: typeof pip.y === 'number' ? pip.y : defaultBox?.y,
                width: typeof pip.width === 'number' ? pip.width : defaultBox?.width,
                height: typeof pip.height === 'number' ? pip.height : defaultBox?.height,
                borderRadius:
                  typeof pip.borderRadius === 'number'
                    ? pip.borderRadius
                    : defaultBox?.borderRadius,
                rotation: typeof pip.rotation === 'number' ? pip.rotation : 0,
              }
            : undefined;
        const slotRaw = asRecord(clip.slot);
        const slotLabel = typeof slotRaw?.label === 'string' ? slotRaw.label.trim() : '';
        mediaOverlayClips.push({
          id,
          trackId,
          assetId: String(clip.assetId ?? ''),
          ...(slotLabel
            ? {
                slot: {
                  label: slotLabel,
                  accepts: (slotRaw?.accepts === 'image' || slotRaw?.accepts === 'video'
                    ? slotRaw.accepts
                    : 'any') as 'image' | 'video' | 'any',
                  ...(typeof slotRaw?.parentClipId === 'string' && slotRaw.parentClipId
                    ? { parentClipId: slotRaw.parentClipId }
                    : {}),
                  empty: String(clip.assetId ?? '') === SLOT_EMPTY_ASSET_ID,
                },
              }
            : {}),
          startSec,
          endSec,
          durationSec,
          sourceInSec: asNumber(clip.sourceInSec, 0),
          sourceOutSec: asNumber(clip.sourceOutSec, durationSec),
          pipLayout: resolvedPip,
          personMatte: Boolean(video?.personMatte),
          muted: trackMuted || video?.audioMuted === true,
          volume,
          volumeDb,
        });
      } else if (kind === 'graphic' && !trackHidden) {
        const block = asRecord(clip.block);
        const text = String(block?.text ?? '').trim();
        const html = typeof block?.html === 'string' ? block.html : undefined;
        if (text || html) {
          graphicClips.push({
            id,
            trackId,
            startSec,
            endSec,
            durationSec,
            text,
            styleId: String(block?.style ?? 'bold'),
            personLayer: block?.personLayer === 'behind' ? 'behind' : 'front',
            html,
            libraryItemId:
              typeof block?.libraryItemId === 'string' && block.libraryItemId ? block.libraryItemId : undefined,
            timelineBody:
              typeof block?.timelineBody === 'string' && block.timelineBody ? block.timelineBody : undefined,
            lottieJson:
              typeof block?.lottieJson === 'string' && block.lottieJson ? block.lottieJson : undefined,
            color: typeof block?.color === 'string' ? block.color : undefined,
            fontFamily: typeof block?.fontFamily === 'string' ? block.fontFamily : undefined,
            x: asNumber(block?.x, 0),
            y: asNumber(block?.y, 0),
            scale: Math.min(3, Math.max(0.4, asNumber(block?.scale, 1))),
            rotation: asNumber(block?.rotation, 0),
          });
        }
      } else if (kind === 'caption' && !trackHidden) {
        const block = asRecord(clip.block);
        const text = String(block?.text ?? '').trim();
        if (text) {
          const rawWords = Array.isArray(block?.words) ? block.words : [];
          const words: ParsedCaptionWord[] = [];
          for (const rw of rawWords) {
            const r = asRecord(rw);
            if (typeof r?.w === 'string' && typeof r?.s === 'number' && typeof r?.e === 'number') {
              words.push({ w: r.w, s: r.s, e: r.e });
            }
          }
          captionClips.push({
            id,
            trackId,
            startSec,
            endSec,
            durationSec,
            text,
            ...(words.length > 0 ? { words } : {}),
          });
        }
      } else if (kind === 'audio') {
        const assetId = String(clip.assetId ?? '');
        const props = asRecord(clip.properties);
        const volumeDb = asNumber(props?.volumeDb, -6);
        const volume =
          typeof props?.volumeDb === 'number'
            ? dbToLinear(volumeDb)
            : asNumber(clip.volume, 0.8);
        audioClips.push({
          id,
          trackId,
          assetId,
          label: assets[assetId]?.label ?? 'Audio',
          startSec,
          endSec,
          durationSec,
          sourceInSec: asNumber(clip.sourceInSec, 0),
          volume,
          volumeDb,
          fadeInSec: asNumber(props?.fadeInSec, 0),
          fadeOutSec: asNumber(props?.fadeOutSec, 0),
          muted: trackMuted || Boolean(clip.muted),
        });
      }
    }

    if (laneRole) {
      tracks.push({
        id: trackId,
        name: trackName,
        role: laneRole,
        hidden: trackHidden,
        muted: trackMuted,
        clipIds: laneClipIds,
      });
    }
  }

  const rawTransitions = Array.isArray(timeline?.transitions) ? timeline.transitions : [];
  const transitions: ParsedTransition[] = rawTransitions
    .map((t, idx) => {
      const rec = asRecord(t);
      if (!rec) return null;
      return {
        id: String(rec.id ?? `tr_${idx}`),
        atSec: asNumber(rec.atSec, 0),
        durationSec: Math.max(0.1, asNumber(rec.durationSec, 0.35)),
        effect: String(rec.effect ?? 'dissolve'),
      };
    })
    .filter((t): t is ParsedTransition => Boolean(t));

  narrativeClips.sort((a, b) => a.startSec - b.startSec);
  mediaOverlayClips.sort((a, b) => a.startSec - b.startSec);
  graphicClips.sort((a, b) => a.startSec - b.startSec);
  captionClips.sort((a, b) => a.startSec - b.startSec);
  audioClips.sort((a, b) => a.startSec - b.startSec);

  const roleOrder: Record<ParsedTrackLaneRole, number> = {
    graphics: 0,
    elements: 1,
    captions: 2,
    broll: 3,
    audio: 4,
    narrative: 5,
  };
  tracks.sort((a, b) => roleOrder[a.role] - roleOrder[b.role]);

  const referencedSet = new Set<string>();
  for (const c of narrativeClips) if (c.assetId) referencedSet.add(c.assetId);
  for (const c of mediaOverlayClips) if (c.assetId) referencedSet.add(c.assetId);
  for (const c of audioClips) if (c.assetId) referencedSet.add(c.assetId);

  return {
    fps,
    totalDurationSec: Number(maxEndSec.toFixed(2)),
    captionStyleId,
    captionTransform,
    assets,
    referencedAssetIds: Array.from(referencedSet),
    tracks,
    narrativeClips,
    mediaOverlayClips,
    graphicClips,
    captionClips,
    audioClips,
    transitions,
    trackIds,
    trackMeta,
  };
}

export function evaluatePlaybackFrame(
  timeline: ParsedTimeline,
  currentSec: number,
): ActivePlaybackFrame {
  const t = Math.max(0, currentSec);

  const navClip =
    timeline.narrativeClips.find((c) => t >= c.startSec && t < c.endSec) ??
    (t >= timeline.totalDurationSec && timeline.narrativeClips.length > 0
      ? timeline.narrativeClips[timeline.narrativeClips.length - 1]
      : undefined);

  const narrative =
    navClip && timeline.assets[navClip.assetId]
      ? {
          clip: navClip,
          asset: timeline.assets[navClip.assetId]!,
          sourceTimeSec: navClip.sourceInSec + Math.max(0, t - navClip.startSec) * navClip.speed,
        }
      : null;

  const mediaOverlays = timeline.mediaOverlayClips
    .filter((c) => t >= c.startSec && t < c.endSec)
    .map((ovClip) => {
      const asset = timeline.assets[ovClip.assetId];
      if (!asset) return null;
      return {
        clip: ovClip,
        asset,
        sourceTimeSec: ovClip.sourceInSec + Math.max(0, t - ovClip.startSec),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const graphics = timeline.graphicClips.filter((c) => t >= c.startSec && t < c.endSec);
  const rawCaption = timeline.captionClips.find((c) => t >= c.startSec && t < c.endSec) ?? null;
  // Karaoke: resolve which word sounds at this frame time.
  let caption: ParsedCaptionClip | null = null;
  if (rawCaption) {
    caption = rawCaption;
    if (rawCaption.words && rawCaption.words.length > 0) {
      const local = t - rawCaption.startSec;
      const idx = rawCaption.words.findIndex((wd) => local >= wd.s && local < wd.e);
      caption = {
        ...rawCaption,
        activeWordIndex: idx >= 0 ? idx : rawCaption.words.length - 1,
      };
    }
  }

  const audio = timeline.audioClips
    .filter((c) => !c.muted && t >= c.startSec && t < c.endSec)
    .map((clip) => {
      const asset = timeline.assets[clip.assetId];
      if (!asset) return null;
      return {
        clip,
        asset,
        sourceTimeSec: clip.sourceInSec + Math.max(0, t - clip.startSec),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  let transition: ActivePlaybackFrame['transition'] = null;
  for (const tr of timeline.transitions) {
    const half = tr.durationSec / 2;
    const start = tr.atSec - half;
    const end = tr.atSec + half;
    if (t >= start && t <= end) {
      transition = {
        effect: tr.effect,
        progress: (t - start) / tr.durationSec,
      };
      break;
    }
  }

  return {
    currentSec: t,
    captionStyleId: timeline.captionStyleId,
    captionTransform: timeline.captionTransform,
    narrative,
    mediaOverlays,
    graphics,
    caption,
    audio,
    transition,
  };
}
