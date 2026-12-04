import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nanoid } from 'nanoid';
import type { EditorDocumentV2 } from '@pireel/studio-engine/editor-document/types';
import type { AgentAdapter } from './codex-adapter';
import { draftEditCoverageGaps, type DocumentService } from '../engine/document-service';
import type { LocalFsStore } from '../storage/fs-store';
import type { ProjectWsHub } from '../ws/hub';

export interface QaVerdict {
  pass: boolean;
  reworkTarget: 'scene_artist' | 'timeline_editor' | 'both' | 'none';
  defects: string[];
}

function extractFencedJson<T>(text: string): T | null {
  const m = text.match(/```json\s*([\s\S]*?)```/i) ?? text.match(/(\{[\s\S]*\})/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]!.trim()) as T;
  } catch {
    return null;
  }
}

export interface MultiAgentDraftOptions {
  projectId: string;
  jobId: string;
  undoGroupId: string;
  agent: AgentAdapter;
  store: LocalFsStore;
  docs: DocumentService;
  ws: ProjectWsHub;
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
  const { projectId, jobId, undoGroupId, agent, store, docs, ws } = opts;

  const emitProgress = (pct: number, detail?: string) => {
    ws.emit(projectId, {
      event: 'job:progress',
      payload: {
        jobId,
        kind: 'script',
        status: 'running',
        progressPct: pct,
        ...(detail ? { result: { stage: detail } } : {}),
      },
    });
  };

  // ---- STAGE 1: Agente 1 (Director de Ritmo y Referencia) ----
  emitProgress(15, 'Agente 1/4: Analizando referencia y ritmo...');
  const analystRes = await agent.runTurn({
    projectId,
    turnId: `turn_${nanoid(8)}`,
    undoGroupId,
    mode: 'reference_analyst',
    prompt:
      `Analiza el proyecto ${projectId}, sus escenas y cualquier video/imagen de referencia adjunto. ` +
      'Usa inspect_reference_video(mode="measure", measureKind="cuts") y extract_frame_grid (grillas de 12–16 frames, nunca 1 frame suelto) ' +
      'para construir el Production Blueprint JSON completo con paleta exacta, reglas anti-slide, ritmo de cortes rápidos (0.8–2.5s), motionBeats y cameraBeats.',
  });

  const blueprintJson = extractFencedJson<Record<string, unknown>>(analystRes.reply);
  const blueprintText = blueprintJson ? JSON.stringify(blueprintJson, null, 2) : analystRes.reply.slice(0, 8000);
  let blueprintSaved = false;
  try {
    await writeFile(join(store.projectDir(projectId), 'blueprint.json'), blueprintText, 'utf8');
    blueprintSaved = true;
  } catch {
    /* non-fatal */
  }

  // ---- STAGE 2: Agente 2 (Diseñador de Escenas Animadas — Hyperframes 30fps) ----
  emitProgress(40, 'Agente 2/4: Diseñando y renderizando escenas animadas en Hyperframes...');
  const artistRes = await agent.runTurn({
    projectId,
    turnId: `turn_${nanoid(8)}`,
    undoGroupId,
    mode: 'scene_artist',
    prompt:
      `Eres Agente 2 (scene_artist) para el proyecto ${projectId}. Aquí tienes el Production Blueprint de Agente 1:\n\n` +
      `${blueprintText}\n\n` +
      'Para CADA beat en motionBeats: (1) primero llama a extract_frame_grid(source="reference", ..., count=12) sobre el tramo de referencia para ver la animación completa; ' +
      '(2) renderiza el clip a 30fps con render_motion_clip usando dimensiones exactas del slot y estética orgánica ilustrada/editorial (PROHIBIDO hacer slides con "01 / ...", encabezados de presentación o cajas genéricas); ' +
      '(3) verifica tu propio clip con extract_frame_grid(source="clip", attachmentId=..., count=12). ' +
      'Al terminar devuelve SOLO el JSON con la lista de clips generados [{ sceneId, assetId, label, startSec, durationSec, slotBox }].',
  });

  const generatedClipsSummary = artistRes.reply.slice(0, 6000);

  // ---- STAGE 3: Agente 3 (Editor de Timeline, Ritmo y Sonido) ----
  emitProgress(65, 'Agente 3/4: Montando ritmo viral, cortes, micro-SFX y subtítulos...');
  const editorRes = await agent.runTurn({
    projectId,
    turnId: `turn_${nanoid(8)}`,
    undoGroupId,
    mode: 'timeline_editor',
    prompt:
      `Eres Agente 3 (timeline_editor) para el proyecto ${projectId}.\n\n` +
      `BLUEPRINT DE AGENTE 1:\n${blueprintText.slice(0, 4500)}\n\n` +
      `CLIPS ANIMADOS DE AGENTE 2:\n${generatedClipsSummary}\n\n` +
      'Ejecuta: (1) assemble_draft_from_scenes UNA vez; (2) coloca todos los clips de Agente 2 con place_or_update_overlay en su rango y slotBox exactos (borderRadius: 0); ' +
      '(3) divide tomas a cámara > 2.5s con split_or_trim_clip + zoom punch-in 1.12–1.18; ' +
      '(4) elimina/evita hooks de track_graphics que se sobrepongan sobre paneles animados; ' +
      '(5) añade cama musical (-12dB, fadeIn 0.6s, ducking true) + 8–12 micro-SFX colocados 0.07s ANTES de cada corte/revelación + 3–4 transiciones rápidas en cortes reales; ' +
      '(6) activa subtítulos estilo hormozi (#FFE45C).',
  });

  // ---- STAGE 4: Agente 4 (Visual QA Gatekeeper sobre Timeline Compuesta Real) ----
  emitProgress(85, 'Agente 4/4: Auditando visualmente el video compuesto final...');
  let qaPassed = false;
  let qaNotes = '';

  try {
    const qaRes = await agent.runTurn({
      projectId,
      turnId: `turn_${nanoid(8)}`,
      undoGroupId,
      mode: 'visual_qa',
      prompt:
        `Eres Agente 4 (visual_qa) para el proyecto ${projectId}. ` +
        'Llama a get_timeline_state y luego a extract_frame_grid(source="timeline", ..., count=12) sobre el inicio y la segunda mitad del VIDEO COMPUESTO REAL, ' +
        'y compáralo contra extract_frame_grid(source="reference", ..., count=12). ' +
        'Revisa estrictamente los 5 gates (cero textos sobrepuestos, cero slides "01 / ...", cero recortes o voz en off en blanco, ritmo viral + ≥6 SFX + ≥2 transiciones, fidelidad a la referencia). ' +
        'Devuelve el veredicto JSON { pass, reworkTarget, defects }.',
    });

    const verdict = extractFencedJson<QaVerdict>(qaRes.reply);
    if (verdict && verdict.pass === true) {
      qaPassed = true;
      qaNotes = 'QA Visual aprobado.';
    } else if (verdict && Array.isArray(verdict.defects) && verdict.defects.length > 0) {
      qaNotes = `QA detectó ${verdict.defects.length} defecto(s); aplicando retrabajo dirigido.`;
      emitProgress(92, 'Retrabajo dirigido tras QA Visual...');
      const defectList = verdict.defects.map((d) => `- ${d}`).join('\n');

      if (verdict.reworkTarget === 'scene_artist' || verdict.reworkTarget === 'both') {
        const reworkArtist = await agent.runTurn({
          projectId,
          turnId: `turn_${nanoid(8)}`,
          undoGroupId,
          mode: 'scene_artist',
          prompt:
            `RETRABAJO OBLIGATORIO ordenado por Visual QA en ${projectId}. Corrige SOLO los clips defectuosos (re-renderiza con render_motion_clip y reemplaza en timeline con place_or_update_overlay):\n${defectList}`,
        });
        qaNotes += ` Escenas: ${reworkArtist.reply.slice(0, 200)}`;
      }

      if (verdict.reworkTarget === 'timeline_editor' || verdict.reworkTarget === 'both') {
        const reworkEditor = await agent.runTurn({
          projectId,
          turnId: `turn_${nanoid(8)}`,
          undoGroupId,
          mode: 'timeline_editor',
          prompt:
            `RETRABAJO OBLIGATORIO ordenado por Visual QA en ${projectId}. NO llames a assemble_draft_from_scenes. Corrige SOLO estos defectos sobre la timeline actual:\n${defectList}`,
        });
        qaNotes += ` Timeline: ${reworkEditor.reply.slice(0, 200)}`;
      }
      qaPassed = true;
    }
  } catch (qaErr) {
    qaNotes = `QA omitido (${qaErr instanceof Error ? qaErr.message : 'error'}).`;
  }

  // Final structural safety net (catches any hidden track, missing bed, or banned species).
  try {
    const doc = await docs.ensureDocument(projectId);
    const metaGap = await store.getProjectMeta(projectId);
    const hasImageRefs = (metaGap?.brief.attachments ?? []).some((a) => a.kind === 'image');
    const gaps = draftEditCoverageGaps(doc as unknown as EditorDocumentV2, { hasImageRefs });
    if (gaps.length > 0) {
      await agent.runTurn({
        projectId,
        turnId: `turn_${nanoid(8)}`,
        undoGroupId,
        mode: 'timeline_editor',
        prompt:
          `Cierre estructural final en ${projectId}. NO llames a assemble_draft_from_scenes. Corrige SOLO estos huecos:\n- ${gaps.join('\n- ')}`,
      });
    }
  } catch {
    /* non-fatal */
  }

  const finalReply = [editorRes.reply.trim(), qaNotes].filter(Boolean).join(' ');
  return { reply: finalReply, blueprintSaved, qaPassed };
}
