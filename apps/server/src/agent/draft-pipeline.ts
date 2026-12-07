import { access, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { KoraMcpToolExecutor } from '../mcp/tool-handlers';
import { readDraftEvidence, recordDraftEvidence } from './draft-audit';
import type { AgentAdapter, AgentTurnRequest } from './codex-adapter';
import type { DocumentService } from '../engine/document-service';
import type { LocalFsStore } from '../storage/fs-store';

const qaDefect = z.union([
  z.string().trim().min(1).transform((description) => ({ description, owner: undefined })),
  z.object({
    description: z.string().trim().min(1),
    owner: z.enum(['scene_artist', 'timeline_editor']).optional(),
    timeSec: z.number().finite().optional(),
  }).transform(({ description, owner, timeSec }) => ({
    description: timeSec === undefined ? description : `${timeSec}s: ${description}`,
    owner,
  })),
]);

const qaVerdict = z.object({
  pass: z.boolean(),
  reworkTarget: z.enum(['scene_artist', 'timeline_editor', 'both', 'none']).optional().catch(undefined),
  defects: z.array(qaDefect),
  checks: z.array(z.object({
    id: z.string(),
    status: z.enum(['pass', 'fail', 'unresolved']),
    evidence: z.string().trim().min(1),
  })).optional(),
});

const motionAuditEvent = z.object({
  type: z.literal('tool'),
  tool: z.string(),
  turnId: z.string(),
  ok: z.literal(true),
  input: z.object({
    source: z.string().optional(),
    attachmentId: z.string().optional(),
  }),
  output: z.object({
    frameTimestampsSec: z.array(z.number()).optional(),
    frameIndices: z.array(z.number().int()).optional(),
    sampling: z.string().optional(),
    motion: z.object({
      pairGrid: z.object({ pairs: z.array(z.object({
        fromFrame: z.number(), toFrame: z.number(),
      })) }),
    }).optional(),
  }),
});

const motionCheck = z.object({
  subject: z.string().trim().min(1),
  expected: z.string().trim().min(1),
  referencePairs: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])
    .refine(([from, to]) => from < to)).min(1),
  outputWindowSec: z.tuple([z.number().finite().nonnegative(), z.number().finite().positive()])
    .refine(([from, to]) => from < to),
});

function extractFencedJson<T>(text: string): T | null {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1]!);
  const embedded = text.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (embedded) blocks.unshift(embedded[1]!);
  for (const block of blocks.reverse()) {
    try {
      return JSON.parse(block) as T;
    } catch {
      // Try the previous JSON block when the last one is invalid.
    }
  }
  return null;
}

const motionBox = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite().positive(),
  h: z.number().finite().positive(),
});
const motionPlacement = z.object({
  startSec: z.number().finite().nonnegative(),
  durationSec: z.number().finite().positive(),
  slotBox: motionBox,
  mediaSlots: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    accepts: z.enum(['image', 'video', 'any']),
    box: motionBox.refine(({ x, y, w, h }) => x >= 0 && y >= 0 && x + w <= 1 && y + h <= 1),
  })).optional().catch(undefined),
});

const motionDelivery = motionPlacement.extend({ assetId: z.string().regex(/^mot_[\w-]+$/) });
type MotionDelivery = z.infer<typeof motionDelivery>;

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;
  const runWorker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]!, idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()));
  return results;
}

export interface MultiAgentDraftOptions {
  projectId: string;
  jobId?: string;
  undoGroupId: string;
  agent: AgentAdapter;
  store: LocalFsStore;
  docs: DocumentService;
  mcpExecutor: KoraMcpToolExecutor;
  onProgress: (pct: number, stage?: string) => void;
}

/**
 * 4-Agent Production Draft Pipeline:
 *   1. reference_analyst -> builds structured Production Blueprint from reference video + cuts + 12-frame grids
 *   2. scene_artist      -> builds organic Hyperframes 30fps scenes (zero slides!) using 12-frame reference grids
 *   3. timeline_editor   -> assembles fast viral timeline (3-2-1 pacing, punch-ins, 8-12 pre-cut SFX, dynamic captions)
 *   4. visual_qa         -> inspects 12-frame grids of the REAL COMPOSITED TIMELINE vs reference; triggers 1 rework cycle if rejected
 */
export async function runMultiAgentDraftPipeline(
  opts: MultiAgentDraftOptions,
): Promise<{ reply: string; blueprintSaved: boolean; qaPassed: boolean }> {
  const { projectId, undoGroupId, agent, store, docs, mcpExecutor, onProgress: emitProgress } = opts;

  async function runTurn(request: AgentTurnRequest) {
    const { jobId } = opts;
    if (!jobId) return agent.runTurn(request);
    const dir = store.projectDir(projectId);
    const stage = { turnId: request.turnId, mode: request.mode };
    await recordDraftEvidence(dir, jobId, { type: 'stage_started', ...stage, prompt: request.prompt });
    try {
      const response = await agent.runTurn({ ...request, draftJobId: jobId });
      await recordDraftEvidence(dir, jobId, { type: 'stage_finished', ...stage, reply: response.reply });
      return response;
    } catch (error) {
      await recordDraftEvidence(dir, jobId, {
        type: 'stage_failed', ...stage, error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  async function evidenceFor(turnId: string) {
    if (!opts.jobId) return [];
    const entries = await readDraftEvidence(store.projectDir(projectId), opts.jobId);
    return entries.flatMap((entry) => {
      const parsed = motionAuditEvent.safeParse(entry);
      return parsed.success && parsed.data.turnId === turnId ? [parsed.data] : [];
    });
  }

  function coversReference(
    evidence: z.infer<typeof motionAuditEvent>[],
    check: { refAttachmentId: unknown; referencePairs: Array<[number, number]> },
  ) {
    const reference = evidence.filter(({ input }) => input.attachmentId === check.refAttachmentId);
    const pairs = reference.flatMap(({ tool, output }) =>
      tool === 'inspect_reference_video' ? output.motion?.pairGrid.pairs ?? [] : []);
    const nativeFrames = new Set(reference.flatMap(({ tool, input, output }) =>
      tool === 'extract_frame_grid' && input.source === 'reference' && output.sampling === 'native'
        ? output.frameIndices ?? [] : []));
    return check.referencePairs.every(([from, to]) =>
      (nativeFrames.has(from) && nativeFrames.has(to)) ||
      pairs.some(({ fromFrame, toFrame }) => fromFrame === from && toFrame === to));
  }

  // Build the new timeline under the same undo group before any agent reads it.
  const meta = await store.getProjectMeta(projectId);
  const editorialIds = new Set(meta?.brief.editorialTextSceneIds ?? []);
  const { document: base } = await docs.assembleDraftFromScenes(
    projectId, { fresh: true, removeSilences: editorialIds.size === 0 }, undoGroupId,
  );
  const fps = base.canvas.fps;
  const narrative = base.timeline.tracks.find((track) => track.role === 'primaryNarrative');
  const editorialRanges = base.semantics.scenes
    .filter((scene) => editorialIds.has(scene.id))
    .flatMap((scene) => (narrative?.clips ?? []).filter((clip) => scene.clipIds.includes(clip.id))
      .map((clip) => ({
        sceneId: scene.id, startSec: clip.startFrame / fps,
        endSec: (clip.startFrame + clip.durationFrames) / fps,
      })));
  const editorialContract = editorialRanges.length
    ? 'TEXTO EDITORIAL OBLIGATORIO: cubre la totalidad de estos rangos hablados con motionBeats marcados captionMode="editorial" y su sceneId: ' +
      JSON.stringify(editorialRanges) +
      '. Diseña una secuencia de frases habladas, cambios de composición y acentos. El texto editorial acompaña la voz y sustituye sus subtítulos gestionados. ' +
      'Durante la voz conserva un foco visible con presencia en el cuadro. Amplía o recompón si el rostro y los elementos se concentran en una zona pequeña con grandes áreas vacías sin función. Los tramos de demostración pueden llevar acentos donde cambie un paso; conserva sus subtítulos integrados y no tapes la interfaz. '
    : '';

  // ---- STAGE 1: Agente 1 (Director de Ritmo y Referencia) ----
  emitProgress(12, 'Agente 1/4: Analizando referencia frame a frame (grillas adaptativas)...');
  const analystRes = await runTurn({
    projectId,
    turnId: `turn_${nanoid(8)}`,
    undoGroupId,
    mode: 'reference_analyst',
    prompt:
      `Analiza el proyecto ${projectId}, sus escenas, recursos product_asset y cualquier video/imagen de referencia adjunto. ` +
      'Haz un mapa por tramos con cortes, sonido/voz si son relevantes y una vista general. Para cada hipótesis de movimiento, pide más evidencia cuando la muestra inicial no resuelva el gesto, contacto o relevo. Usa startFrame/frameCount en la ventana mínima que pueda cambiar una decisión y comprueba la fase en otro ciclo si queda duda. Reutiliza la evidencia y detente cuando baste o cuando otra muestra no pueda aclararlo. ' +
      'Construye el Production Blueprint JSON completo con paleta exacta, productAssetIds, ritmo de acciones, pausas de lectura, reglas anti-slide, motionBeats detallados (con refStartSec/refEndSec exactos) y cameraBeats. Para cada beat basado en un video de referencia, inspecciona los fotogramas nativos o sus mapas por pares y entrega motionChecks según el esquema. Identifica el protagonista, cualquier reacción secundaria y el orden de salida o asentamiento antes de empezar a producir. ' + editorialContract,
  });

  const referenceVideos = (meta?.brief.attachments ?? []).filter(
    (asset) => asset.kind === 'video' && asset.role === 'reference',
  );
  function validateBlueprint(reply: string, evidence: z.infer<typeof motionAuditEvent>[]) {
    const blueprintJson = extractFencedJson<Record<string, unknown>>(reply);
    const rawBeats = blueprintJson?.motionBeats;
    if (!Array.isArray(rawBeats) || rawBeats.some((beat) => !beat || typeof beat !== 'object' ||
        !motionPlacement.safeParse(beat).success)) {
      throw new Error('El plan inicial no contiene un montaje verificable de motionBeats.');
    }

    for (const range of editorialRanges) {
      const matching = rawBeats.filter((beat) => beat.sceneId === range.sceneId && beat.captionMode === 'editorial')
        .sort((a, b) => a.startSec - b.startSec);
      let end = range.startSec;
      for (const beat of matching) {
        if (beat.startSec > end + 1 / fps) break;
        end = Math.max(end, beat.startSec + beat.durationSec);
      }
      if (end < range.endSec - 1 / fps) {
        throw new Error(`Falta cobertura de texto editorial en la escena ${range.sceneId}, desde ${end.toFixed(2)} s.`);
      }
    }

    const motionChecks = rawBeats.flatMap((beat, index) => {
      if (referenceVideos.length === 0) return [];
      if (!referenceVideos.some((asset) => asset.id === beat.refAttachmentId)) {
        if (beat.referenceMotion === 'original' && typeof beat.referenceMotionReason === 'string' &&
            beat.referenceMotionReason.trim()) return [];
        throw new Error(`El tramo ${index + 1} debe identificar su video de referencia o explicar su movimiento original.`);
      }
      const parsed = z.array(motionCheck).min(1).safeParse(beat.motionChecks);
      if (!parsed.success) {
        throw new Error(`El tramo ${index + 1} carece de requisitos de movimiento con pares de referencia y ventanas de salida.`);
      }
      return parsed.data.map((check, item) => ({
        ...check, id: `${index + 1}.${item + 1}`, refAttachmentId: beat.refAttachmentId,
      }));
    });
    if (opts.jobId && motionChecks.length > 0) {
      const missing = motionChecks.find((check) => !coversReference(evidence, check));
      if (missing) throw new Error(`El plan inicial carece de evidencia registrada para «${missing.subject}».`);
    }
    return { blueprintJson, rawBeats, motionChecks };
  }

  const initialEvidence = referenceVideos.length ? await evidenceFor(analystRes.turnId) : [];
  let plan: ReturnType<typeof validateBlueprint>;
  try {
    plan = validateBlueprint(analystRes.reply, initialEvidence);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    emitProgress(18, 'Completando la evidencia del plan antes del render...');
    const revised = await runTurn({
      projectId, turnId: `turn_${nanoid(8)}`, undoGroupId, mode: 'reference_analyst',
      prompt: `Completa el plan de ${projectId} antes de producir. Validación: ${reason}\n` +
        'Conserva toda decisión respaldada. Abre los pares de referencia que falten y devuelve el blueprint JSON completo. ' + editorialContract +
        'Revisa todas las piezas y fases afectadas en vez de corregir solo el primer error reportado.\n' + analystRes.reply,
    });
    const addedEvidence = referenceVideos.length ? await evidenceFor(revised.turnId) : [];
    plan = validateBlueprint(revised.reply, [...initialEvidence, ...addedEvidence]);
  }
  const { blueprintJson, rawBeats, motionChecks } = plan;
  const blueprintText = JSON.stringify(blueprintJson, null, 2);
  let blueprintSaved = false;
  try {
    await writeFile(join(store.projectDir(projectId), 'blueprint.json'), blueprintText, 'utf8');
    blueprintSaved = true;
  } catch {
    /* non-fatal */
  }

  // ---- STAGE 2: Agente 2 — Fan-out paralelo de micro-agentes especialistas (1 agente por beat!) ----
  const previousAssetIds = new Set(Object.keys((await docs.ensureDocument(projectId)).assets));
  let deliveredClips: MotionDelivery[] = [];
  let motionRenderFailure: string | undefined;

  if (rawBeats.length > 0) {
    const sharedContext = JSON.stringify(
      {
        palette: blueprintJson?.palette,
        designTokens: blueprintJson?.designTokens,
        pacing: blueprintJson?.pacing,
        choreography: blueprintJson?.choreography,
        motionBudget: blueprintJson?.motionBudget,
        visualLanguage: blueprintJson?.visualLanguage,
        productAssetIds: blueprintJson?.productAssetIds,
        referenceAnalysis: blueprintJson?.referenceAnalysis,
      },
      null,
      2,
    );
    let completedBeats = 0;
    emitProgress(25, `Agente 2/4: Lanzando ${rawBeats.length} especialistas en paralelo con contrato de continuidad...`);

    const beatResults = await runWithConcurrency(rawBeats, 3, async (beat, idx) => {
      const beatLabel = String(beat.label ?? beat.sceneId ?? `Beat ${idx + 1}`);
      const beatDur = Number(beat.durationSec ?? 2.5);
      const prevBeat = idx > 0 ? rawBeats[idx - 1] : null;
      const nextBeat = idx < rawBeats.length - 1 ? rawBeats[idx + 1] : null;
      const neighborHandoff = JSON.stringify(
        {
          prevBeat: prevBeat
            ? { label: prevBeat.label, exitState: prevBeat.exitState ?? null, endSec: Number(prevBeat.startSec) + Number(prevBeat.durationSec) }
            : 'INICIO DEL VIDEO (t=0)',
          nextBeat: nextBeat
            ? { label: nextBeat.label, entryState: nextBeat.entryState ?? null, startSec: nextBeat.startSec }
            : 'FINAL DEL VIDEO',
        },
        null,
        2,
      );
      const gridHint =
        beatDur > 3.2
          ? 'extrae 2 grillas consecutivas de 16–25 frames (32–50 frames) cubriendo [max(0, refStartSec - 0.25), refEndSec + 0.25] para ver la coreografía y los empalmes de entrada/salida'
          : 'extrae 1 grilla densa de 25 frames sobre [max(0, refStartSec - 0.25), refEndSec + 0.25] (8–15 fps reales del golpe + 0.25s de borde)';

      const res = await runTurn({
        projectId,
        turnId: `turn_${nanoid(8)}`,
        undoGroupId,
        mode: 'scene_artist',
        prompt:
          `Eres el especialista dedicado EXCLUSIVAMENTE al golpe ${idx + 1}/${rawBeats.length} ("${beatLabel}") del proyecto ${projectId}.\n\n` +
          `CONTRATO GLOBAL INMUTABLE (paleta, designTokens, lenguaje visual y productAssetIds):\n${sharedContext}\n\n` +
          `CONTRATO DE CONTINUIDAD CON VECINOS (empalme obligatorio en t=0 y t=fin):\n${neighborHandoff}\n\n` +
          `TU ÚNICO BEAT ASIGNADO:\n${JSON.stringify(beat, null, 2)}\n\n` +
          `REGLAS OBLIGATORIAS PARA ESTE BEAT:\n` +
          `1) Antes de programar, ${gridHint} con extract_frame_grid(source="reference", ...) para orientarte. Si hay contacto, transferencia o desfase, inspecciona también ventanas nativas consecutivas alrededor de esos eventos y conserva el orden y las trayectorias del plan. Usa toda la lista motionChecks del beat como requisitos de render. Si captionMode="editorial", renderiza las frases habladas de todo el tramo como texto editorial sincronizado, con el movimiento y los cambios de composición del plan. Conserva el metraje y el audio fuente en fase. Antes de entregar, verifica cada elemento con ventanas alineadas del archivo generado y de la referencia. Si falta una reacción o la fase se desplaza, corrige el render en este turno.\n` +
          `2) CONTINUIDAD EXACTA: respeta al píxel \`designTokens\` (misma tipografía, tamaños y logo fijo en esquina si aplica), arranca t=0 empalmando con \`prevBeat.exitState\` / \`entryState\`, y termina t=durationSec entregando \`exitState\` listo para \`nextBeat.entryState\`.\n` +
          `3) RITMO: define un foco, deja que la acción y el texto se lean antes del siguiente acento. Si el encuadre o el tiempo quedan apretados, simplifica la acción o redistribuye el tiempo dentro del beat. Reproduce a 1x.\n` +
          `4) ALINEACIÓN Y DENSIDAD EXACTA: si hay ondas/contornos detrás de una botella o producto, alinea su centro, ángulo y silueta EXACTAMENTE con el producto; replica la densidad visual real de la referencia (ej. si la rueda tiene 8–10 botellas llenando el cuadro, usa 8–10 botellas, nunca 4 dispersas).\n` +
          `5) USA LOS PNG REALES: si hay productAssetIds, móntalos siempre con <img src="{{asset:ID}}" />.\n` +
          `6) Renderiza a 60fps con render_motion_clip usando como label EXACTAMENTE el label de TU ÚNICO BEAT y luego inspecciona TU PROPIO CLIP con extract_frame_grid(source="clip", attachmentId=..., count=16) lado a lado con la referencia. Revisa que el foco se revele por completo y se lea antes de salir. Si el final tapa el texto demasiado pronto, simplifica la salida o conserva el texto visible. Respeta las aberturas de mediaSlots únicamente si el beat las declara. Verifica cada apoyo con su propia región en la referencia y en el render. Conserva cambios pequeños de los apoyos aunque no dominen la escena. Distingue piezas visibles, parcialmente visibles e identidades que se relevan; conserva la cantidad observada o justifica la adaptación. Si el beat trae maxAllowedHoldSec, pásalo al render para revisar la pausa comparándola con la referencia.\n` +
          `7) Devuelve SOLO el JSON de tu clip: { "sceneId", "assetId", "label", "startSec", "durationSec", "slotBox" }.`,
      }).catch((error: unknown) => {
        console.warn(`[draft ${projectId}] Falló la entrega de «${beatLabel}»:`, error);
        if (!motionRenderFailure && error instanceof Error && /límite de uso de codex/i.test(error.message)) {
          motionRenderFailure = 'Se alcanzó el límite de uso de Codex mientras se renderizaban los clips.';
        }
        return null;
      });

      completedBeats++;
      const pct = Math.min(60, 25 + Math.round((completedBeats / rawBeats.length) * 35));
      emitProgress(pct, `Agente 2/4: ${completedBeats}/${rawBeats.length} intentos de render completados...`);
      const reply = extractFencedJson<Record<string, unknown>>(res?.reply ?? '');
      return { beat, assetId: reply?.assetId, label: beatLabel };
    });

    const { assets } = await docs.ensureDocument(projectId);
    const freshAssets = Object.values(assets).filter(
      (asset) => asset.id.startsWith('mot_') && !previousAssetIds.has(asset.id),
    );
    for (const result of beatResults) {
      const reported = freshAssets.find((asset) => asset.id === result.assetId);
      // An artist can render successfully and fail before sending its final JSON.
      const asset = reported ?? freshAssets.findLast((candidate) => candidate.label === result.label);
      const delivery = motionDelivery.safeParse({ ...result.beat, assetId: asset?.id });
      if (delivery.success) deliveredClips.push(delivery.data);
    }
  }

  const { assets } = await docs.ensureDocument(projectId);
  const available = await Promise.all(deliveredClips.map(async (clip) => {
    const asset = assets[clip.assetId];
    const url = asset?.locator.remoteUrl;
    if (!url || asset.kind !== 'video') return null;
    try {
      await access(join(store.projectMediaDir(projectId), basename(url)));
    } catch {
      return null;
    }
    return { ...clip, durationSec: Math.min(clip.durationSec, asset.metadata?.durationSec || clip.durationSec) };
  }));
  deliveredClips = available.filter((clip) => clip !== null);
  if (deliveredClips.length !== rawBeats.length) {
    throw new Error(motionRenderFailure ??
      `Faltan ${rawBeats.length - deliveredClips.length} clips del plan de movimiento. La generación quedó incompleta.`);
  }

  const placementContext = { projectId, turnId: `turn_${nanoid(8)}`, undoGroupId };
  async function placeMissingMotionClips() {
    const document = await docs.ensureDocument(projectId);
    const visibleClips = document.timeline.tracks
      .filter((track) => track.role === 'broll' && !track.hidden)
      .flatMap((track) => track.clips);
    for (const clip of deliveredClips) {
      const startFrame = Math.round(clip.startSec * document.canvas.fps);
      const existing = visibleClips.find((item) =>
        item.kind === 'media' && item.enabled !== false &&
        item.assetId === clip.assetId && item.startFrame === startFrame
      );
      let parentId = existing?.id;
      if (!parentId) {
        const result = await mcpExecutor.execute('place_or_update_overlay', {
          assetId: clip.assetId,
          startSec: clip.startSec,
          durationSec: clip.durationSec,
          ...clip.slotBox,
          borderRadius: 0,
        }, placementContext);
        if (!result.ok) throw new Error(result.error || 'No se pudo colocar un clip animado.');
        parentId = (result.data as { clipId: string }).clipId;
      }
      for (const slot of clip.mediaSlots ?? []) {
        if (visibleClips.some((item) => {
          const declared = (item as { slot?: { label?: string; parentClipId?: string } }).slot;
          return declared?.parentClipId === parentId && declared?.label === slot.label;
        })) continue;
        const result = await mcpExecutor.execute('place_or_update_overlay', {
          startSec: clip.startSec,
          durationSec: clip.durationSec,
          ...slot.box,
          borderRadius: 0,
          slotParentClipId: parentId,
          slotLabel: slot.label,
          slotAccepts: slot.accepts,
        }, placementContext);
        if (!result.ok) throw new Error(result.error || 'No se pudo crear un espacio para recursos.');
      }
    }
  }

  // ---- STAGE 3: Agente 3 (Editor de Timeline, Ritmo y Sonido) ----
  emitProgress(65, 'Agente 3/4: Montando cortes, acentos de sonido y subtítulos...');
  const editorRes = await runTurn({
    projectId,
    turnId: `turn_${nanoid(8)}`,
    undoGroupId,
    mode: 'timeline_editor',
    prompt:
      `Eres Agente 3 (timeline_editor) para el proyecto ${projectId}.\n\n` +
      `BLUEPRINT DE AGENTE 1:\n${blueprintText}\n\n` +
      `CLIPS ANIMADOS DE AGENTE 2:\n${JSON.stringify(deliveredClips)}\n\n` +
      'Kora ya ensambló una base nueva desde las tomas para este turno. Conserva esa base y coloca todos los clips de Agente 2 con place_or_update_overlay en su rango y slotBox exactos (borderRadius: 0); ' +
      '(3) corta o acerca la cámara en cambios de intención, conservando las pausas de lectura y la reproducción a 1x; ' +
      '(4) elimina/evita hooks de track_graphics que se sobrepongan sobre paneles animados; ' +
      '(5) usa audio aprobado y transiciones únicamente cuando refuercen la acción; ' +
      '(6) activa subtítulos solo en los tramos del plan que los requieran. ' + editorialContract,
  });

  await placeMissingMotionClips();

  async function suppressEditorialCaptions() {
    if (editorialRanges.length === 0) return;
    await docs.commitMutation(projectId, 'Texto editorial en lugar de subtítulos', 'agent', (doc) => {
      for (const track of doc.timeline.tracks.filter((item) => item.type === 'caption')) {
        for (const caption of track.clips) {
          if (editorialRanges.some(({ startSec, endSec }) =>
            caption.startFrame < Math.round(endSec * fps) &&
            caption.startFrame + caption.durationFrames > Math.round(startSec * fps))) {
            caption.enabled = false;
          }
        }
      }
    }, undoGroupId);
  }
  await suppressEditorialCaptions();

  // Verify the final composition after all planned clips and slots are placed.
  emitProgress(85, 'Agente 4/4: Auditando el montaje compuesto...');
  const contract = JSON.stringify(motionChecks);
  const editorialNotes = editorRes.reply.trim();
  const rubric =
    'Inspecciona el montaje compuesto real con get_timeline_state y extract_frame_grid. ' +
    'En cada requisito inspecciona los fotogramas nativos de referencia, o sus mapas framePairs, y una grilla del compuesto dentro de la ventana de salida. Usa framePairs a cuadro completo cuando necesites medir variaciones pequeñas ' +
    'y regiones separadas para contrastar la trayectoria, orientación, impulso y cada elemento de apoyo. ' +
    'Recorre TODO el compuesto por tercios y contrástalo con las decisiones globales del brief, además de cada requisito puntual. ' +
    'Inspecciona profundidad de la adaptación, densidad editorial, acentos durante demostraciones, visibilidad del plano bajo las capas, ' +
    'espacio muerto durante la voz, texto añadido sin autorización y colisiones entre texto editorial, cara, interfaz y subtítulos. ' +
    'Cada problema material mencionado por montador o artista se verifica y, si persiste, se asigna a su dueño. ' +
    'Conserva evidencia de ambos lados del relevo, revisa la lectura y continuidad y señala toda regresión. ' +
    editorialContract +
    'Una afirmación sin evidencia queda unresolved y bloquea la aprobación. ' +
    'Devuelve solo JSON {pass, reworkTarget, defects, checks}. Cada check: {id,status:"pass"|"fail"|"unresolved",evidence}. ' +
    'Cita fotogramas y observaciones concretas. Cada defecto: {description,owner:"scene_artist"|"timeline_editor",timeSec}. ' +
    'reworkTarget: scene_artist, timeline_editor, both o none. ' +
    `REQUISITOS DEL PLAN: ${contract}\nObservaciones del montador a verificar: ${editorialNotes}`;

  async function review(previousDefects?: string[]) {
    const document = await docs.ensureDocument(projectId);
    const result = await runTurn({
      projectId, turnId: `turn_${nanoid(8)}`, undoGroupId, mode: 'visual_qa',
      prompt: rubric + (previousDefects
        ? '\nSegunda y última revisión. Comprueba todos los requisitos y vuelve a medir cada corrección en el compuesto actual. ' +
          'Conserva el criterio inicial. Defectos de la primera revisión:\n' + previousDefects.join('\n')
        : '\nPrimera revisión. Incluye todos los defectos accionables y el resultado esperado para cada uno.'),
    });
    if (JSON.stringify(await docs.ensureDocument(projectId)) !== JSON.stringify(document)) {
      throw new Error('El montaje cambió durante QA y el veredicto ya no corresponde a la versión final.');
    }
    const parsed = qaVerdict.safeParse(extractFencedJson<unknown>(result.reply));
    if (!parsed.success) throw new Error('QA devolvió un veredicto ilegible.');
    const verdict = parsed.data;
    const checks = verdict.checks ?? [];
    const evidence = opts.jobId && motionChecks.length > 0 ? await evidenceFor(result.turnId) : [];
    const timelineTimes = evidence.flatMap(({ tool, input, output }) =>
      tool === 'extract_frame_grid' && input.source === 'timeline' ? output.frameTimestampsSec ?? [] : []);
    const unchecked = motionChecks.flatMap((check) => {
      const found = checks.filter(({ id }) => id === check.id);
      const [start, end] = check.outputWindowSec;
      const audited = !opts.jobId || (coversReference(evidence, check) &&
        new Set(timelineTimes.filter((time) => time >= start && time <= end)).size >= 2);
      return audited && found.length === 1 && found[0]?.status === 'pass' ? [] : [{
        description: `Requisito ${check.id} · ${check.subject}: ${check.expected}. Evidencia: ${found.map((item) => item.evidence).join(' / ') || 'sin medición verificable'}${audited ? '' : ' (faltan mediciones registradas de referencia o del compuesto)'}.`,
        owner: 'scene_artist' as const,
      }];
    });
    const defects = [...verdict.defects, ...unchecked];
    return { ...verdict, defects, pass: verdict.pass && defects.length === 0 };
  }

  async function repair(verdict: Awaited<ReturnType<typeof review>>, last: boolean) {
    const descriptions = verdict.defects.map(({ description }, index) => `${index + 1}. ${description}`);
    const failures: string[] = [];
    if (descriptions.length === 0) return { descriptions, failures };
    emitProgress(last ? 99 : 92, last
      ? 'Aplicando los últimos ajustes al borrador...'
      : 'Corrigiendo los hallazgos de la primera revisión...');
    for (const mode of ['scene_artist', 'timeline_editor'] as const) {
      const assigned = descriptions.filter((_, index) => {
        const owner = verdict.defects[index]?.owner;
        return owner ? owner === mode
          : !verdict.reworkTarget || verdict.reworkTarget === 'none' ||
            verdict.reworkTarget === 'both' || verdict.reworkTarget === mode;
      });
      if (assigned.length === 0) continue;
      try {
        await runTurn({
          projectId, turnId: `turn_${nanoid(8)}`, undoGroupId, mode,
          prompt: `Corrige todos los hallazgos asignados en el montaje de ${projectId}.\n` +
            assigned.join('\n') +
            '\nRevisa la referencia, mide los mismos pares en el resultado y comprueba cada ajuste en tu propio turno. ' +
            'Conserva el montaje y los requisitos ya logrados. Conserva los clips vigentes mientras preparas los reemplazos. ' +
            (last ? 'Esta es la última reparación. Entrega los mejores ajustes disponibles. No habrá otra pasada de QA. '
              : 'Los cambios se revisarán en la segunda pasada de QA. ') +
            'Si un cambio es imposible, indica exactamente qué quedó abierto. ' +
            `Requisitos originales: ${contract}`,
        });
      } catch (error) {
        failures.push(mode);
        if (!opts.jobId) console.warn(`[draft ${projectId}] Falló la reparación de ${mode}:`, error);
      }
    }
    return { descriptions, failures };
  }

  const first = await review();
  if (first.pass) {
    return { reply: `${editorRes.reply.trim()} QA visual aprobado.`, blueprintSaved, qaPassed: true };
  }

  const initialRepair = await repair(first, false);
  await suppressEditorialCaptions();
  emitProgress(97, 'Segunda y última revisión del compuesto...');
  const final = await review(initialRepair.descriptions);
  if (final.pass) {
    return { reply: `${editorRes.reply.trim()} Correcciones verificadas en la segunda revisión.`, blueprintSaved, qaPassed: true };
  }

  const lastRepair = await repair(final, true);
  await suppressEditorialCaptions();
  const repairStatus = lastRepair.failures.length
    ? 'Se entregó el borrador disponible. Parte de la reparación final se interrumpió.'
    : lastRepair.descriptions.length
      ? 'Se entregó el borrador tras la reparación final, sin una tercera revisión de QA.'
      : 'Se entregó el borrador disponible. La segunda revisión no indicó ajustes concretos.';
  return { reply: `${editorRes.reply.trim()} ${repairStatus}`, blueprintSaved, qaPassed: false };
}
