# Especificación Técnica de Contratos

> Fuente de verdad única de **modelos de datos, estados, endpoints REST, eventos WebSocket y herramientas MCP**, auditada elemento por elemento contra todas las pantallas del flujo móvil.
> *Arquitectura y plan de implementación aparte en [arquitectura-mvp.md](file:///Users/lipez/.t3/scratch/2026-12-01-mi-novia-hace-contenido-ugc-7066fe81/arquitectura-mvp.md).*

---

## 1. Modelos de Datos (`packages/shared`)

### 1.1 Proyecto y Brief
```ts
export type ProjectKind = 'product' | 'app' | 'other';
export type ProjectStatus = 'brief' | 'script' | 'scenes' | 'editing' | 'exported';

export type AttachmentKind = 'video' | 'image' | 'pdf' | 'link';
export type AttachmentRole =
  | 'delivered_clip'    // Clip ya entregado por la marca/Higgsfield (ej. Historia, Showcase)
  | 'screen_recording'  // Grabación de pantalla / walkthrough
  | 'reference'         // Reel o imagen de referencia (ej. Pinterest)
  | 'brand_guideline';  // PDF o guía de marca

export interface ProjectAttachment {
  id: string;
  kind: AttachmentKind;
  role: AttachmentRole;
  label: string;            // Editable: ej. "Historia", "Showcase", "Pantalla", "Lume_guidelines.pdf"
  filePath?: string;        // Ruta relativa en data/projects/<id>/media/
  thumbnailPath?: string;   // Generado con ffmpeg para video/imagen
  url?: string;             // Para kind === 'link'
  extractedText?: string;   // Texto extraído automáticamente para kind === 'pdf'
  durationSec?: number;
  width?: number;
  height?: number;
}

export interface ProjectBrief {
  kind: ProjectKind;
  text: string;             // Máx. 4000 caracteres
  targetDurationSec: number; // ej. 30, 45, 60 (o valor libre)
  formatTags: string[];     // ej. ['review', 'demo', 'talking_head', 'hook_pop', 'showcase', 'tutorial']
  attachments: ProjectAttachment[];
}

export interface ProjectSummary {
  id: string;
  title: string;            // Editable (ej. "Higgsfield · Showcase")
  brand?: string;
  kind: ProjectKind;
  status: ProjectStatus;
  sceneCount: number;
  targetDurationSec: number;
  deliveredClipCount: number;
  deliveredClipTotalSec: number;
  thumbnailPath?: string;
  updatedAt: string;
}
```

### 1.2 Layouts y Hooks
```ts
export type SceneLayoutId =
  | 'fullscreen'
  | 'presenter_cutout'
  | 'split_screen'
  | 'pip_bubble'
  | 'text_behind'
  | 'reaction_top';

export type HookStyleId = 'bold' | 'editorial' | 'pop' | 'outline' | 'caps' | string;
export type HookLayer = 'front' | 'behind'; // "Delante de ti" | "Detrás de ti"

export interface SceneHookConfig {
  text: string;
  layer: HookLayer;
  styleId: HookStyleId;
  libraryHookId?: string;
  variants?: string[];      // Variantes propuestas por el agente ("✨ Variantes")
}
```

Mapeo determinístico de `SceneLayoutId` → `@pireel/studio-engine`:

| `SceneLayoutId` | Label UI | Mapeo exacto en `@pireel/studio-engine` | `cutoutEnabled` por defecto |
| :--- | :--- | :--- | :--- |
| `'fullscreen'` | Pantalla completa | Clip en `primaryNarrative` (`box` completo). | `false` |
| `'presenter_cutout'` | Presenter · recorte | `pipLayout: { layout: 'presenter' }` + `personMatte: true`. | `true` |
| `'split_screen'` | Split-screen | `pipLayout: { layout: 'split' }` (clip arriba, ella abajo). | `false` |
| `'pip_bubble'` | PiP · burbuja | `pipLayout: { layout: 'inset', position: 'bottom-right', size: 'medium' }` + máscara circular. | `false` |
| `'text_behind'` | Texto detrás | `personMatte: true` + `personFx: { personFront: true }` + bloque gráfico `personLayer: 'behind'`. | `true` |
| `'reaction_top'` | Reacción arriba | `pipLayout: { layout: 'split-bottom' }` (ella arriba, clip abajo). | `false` |

### 1.3 Guión, Escenas y Tomas
```ts
export interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
}

export interface SceneTake {
  id: string;
  assetId: string;
  filePath: string;
  thumbnailPath?: string;
  durationSec: number;
  selected: boolean;        // Soporta múltiples tomas y cambiar la elegida con 1 toque
  transcriptStatus: 'pending' | 'processing' | 'done' | 'error';
  transcriptText?: string;
  words?: WordTimestamp[];
  denoiseApplied?: boolean;
}

export interface Scene {
  id: string;
  order: number;
  title: string;             // Editable: ej. "Hook", "Showcase", "Review", "Tutorial", "Resultado + CTA"
  targetDurationSec: number;
  requiresRecording: boolean; // true => "CÓMO GRABARLO", false => "NO NECESITAS GRABAR"
  spokenText: string;        // Editable manualmente antes de grabar
  recordingHint: string;     // Indicaciones de plano, luz, aire arriba, etc.
  layout: SceneLayoutId;
  cutoutEnabled: boolean;    // Toggle "Quitar fondo automáticamente"
  captionsEnabled: boolean;  // Pill "Subtítulos" por escena
  deliveredClipIds: string[]; // IDs de ProjectAttachment asignados
  takes: SceneTake[];
  hook?: SceneHookConfig;
}

export interface ScriptRevision {
  id: string;
  createdAt: string;
  reason: string;            // ej. "Generado desde tu brief", "Ajuste: hook más corto"
  scenes: Scene[];
}
```

> **Regla de estado por escena (`computed`):** una escena está `ready` si `requiresRecording === false && deliveredClipIds.length > 0`, o si `requiresRecording === true && takes.some(t => t.selected)`. Si no, su estado es `missing_clip`.

### 1.4 Librería de Recursos (Hooks, Fondos y Sonidos)
```ts
export type LibraryCategory = 'hook' | 'background' | 'sound';
export type LibrarySource = 'user' | 'ai';

export interface LibraryItem {
  id: string;
  name: string;
  category: LibraryCategory;
  style?: HookStyleId;       // ej. 'pop', 'editorial', 'bold'
  brand?: string;            // ej. 'Higgsfield', 'Lumé'
  tags: string[];            // Búsqueda libre + chips de filtro
  source: LibrarySource;     // 'user' ("Míos") | 'ai' (badge "+ IA")
  durationSec?: number;
  // Para category === 'hook' (compatible con StoredElement de @pireel/studio-engine)
  element?: {
    seedId: string;
    innerHtml: string;
    timelineBody: string;    // Animación GSAP sincronizada al frame
    label: string;
  };
  // Para category === 'background' | 'sound' (o video hook pre-renderizado)
  filePath?: string;
  previewImagePath?: string;
  createdAt: string;
}

export interface LibraryQuery {
  q?: string;                // Buscador de texto (match en name, brand, style, tags, element.label)
  category?: LibraryCategory; // 'hook' | 'background' | 'sound'
  brand?: string;            // Filtro por marca
  style?: string;            // Filtro por estilo (ej. 'Pop', 'Editorial')
  source?: LibrarySource;    // 'user' ("Míos") | 'ai'
}
```

### 1.5 Exportación, Voiceover y Tarjetas del Copiloto
```ts
export type ExportResolution = '1080p' | '2k' | '4k';

export interface ExportJob {
  id: string;
  projectId: string;
  resolution: ExportResolution; // Selector "2K" / "1080p" / "4K" en header del editor
  fps: 30 | 60;
  format: 'mp4';
  status: 'queued' | 'rendering' | 'done' | 'error';
  progressPct: number;
  outputPath?: string;
  error?: string;
}

export interface CopilotChangeCard {
  id: string;
  icon: 'cut' | 'text' | 'layout' | 'audio' | 'caption' | 'cutout' | 'hook';
  title: string;             // ej. "Hook más corto"
  detail: string;            // ej. "3,0 s → 2,2 s" o "32 → 48 pt · últimos 3 s"
  jumpToSec: number;         // Botón "Ver" salta el playhead a este segundo
}
```

---

## 2. Persistencia en Disco Local (`data/`)

Sin Docker ni Postgres. Escrituras atómicas (`write-temp` + `rename`):

```text
data/
├── index.json                       # ProjectSummary[]
├── library/
│   ├── index.json                   # LibraryItem[] + lista de marcas/estilos activos
│   └── assets/                      # Archivos de fondos, SFX y previews de hooks
└── projects/
    └── <projectId>/
        ├── meta.json                # ProjectBrief + Scene[] + scriptHistory (ScriptRevision[])
        ├── document.json            # EditorDocumentV2 (@pireel/studio-engine)
        ├── undo-stack.json          # JSON Patches agrupados por turno (editor)
        ├── chat.json                # Historial del Copiloto (mensajes + CopilotChangeCard[])
        ├── media/                   # Clips entregados, tomas, voiceovers, PDFs y thumbnails
        ├── mattes/                  # Cache de recortes de persona (por assetId)
        └── exports/                 # MP4 finales generados
```

---

## 3. API HTTP (`apps/server`)

### 3.1 Proyectos y Brief
| Método | Ruta | Payload / Query | Respuesta |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/projects` | `?status=&q=` | `ProjectSummary[]` |
| `POST` | `/api/projects` | `{ title?, brief? }` | `Project` creado |
| `GET` | `/api/projects/:id` | — | `{ summary, brief, scenes, canUndoScript, document, canUndoDoc, canRedoDoc, chat, activeJobs }` |
| `PATCH` | `/api/projects/:id` | `{ title?, brand?, status? }` | `ProjectSummary` |
| `DELETE` | `/api/projects/:id` | — | `{ ok: true }` |
| `PATCH` | `/api/projects/:id/brief` | `Partial<ProjectBrief>` | `ProjectBrief` |
| `POST` | `/api/projects/:id/attachments` | `multipart/form-data` (video/imagen/PDF) o `{ kind: 'link', role, label, url }` | `ProjectAttachment` (con `ffprobe` metadata, thumbnail y texto extraído si es PDF) |
| `PATCH` | `/api/projects/:id/attachments/:attId` | `{ label?, role? }` | `ProjectAttachment` |
| `DELETE` | `/api/projects/:id/attachments/:attId` | — | `{ ok: true }` |

### 3.2 Guión y Escenas (incluye edición manual, ajuste con IA y undo de guión)
| Método | Ruta | Payload | Respuesta |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/projects/:id/script/generate` | `{ regenerate?: boolean }` | `Scene[]` (guarda revisión previa para botón *Deshacer*) |
| `POST` | `/api/projects/:id/script/adjust` | `{ instruction: string }` | `Scene[]` (input *"Pide un ajuste..."* en pantalla de Guión) |
| `POST` | `/api/projects/:id/script/undo` | — | `Scene[]` (botón *Deshacer* en banner de Guión) |
| `POST` | `/api/projects/:id/scenes` | `Partial<Scene>` | `Scene` (agregar escena manual) |
| `PATCH` | `/api/projects/:id/scenes/reorder` | `{ sceneIds: string[] }` | `Scene[]` |
| `PATCH` | `/api/projects/:id/scenes/:sceneId` | `Partial<Scene>` (texto, hint, layout, `cutoutEnabled`, `captionsEnabled`, `hook`, `deliveredClipIds`) | `Scene` |
| `DELETE` | `/api/projects/:id/scenes/:sceneId` | — | `{ ok: true }` |
| `POST` | `/api/projects/:id/scenes/:sceneId/takes` | `multipart/form-data` (clip de carrete o cámara directa) | `SceneTake` (dispara job ASR en background) |
| `PATCH` | `/api/projects/:id/scenes/:sceneId/takes/:takeId` | `{ selected: true }` | `Scene` |
| `DELETE` | `/api/projects/:id/scenes/:sceneId/takes/:takeId` | — | `Scene` |
| `POST` | `/api/projects/:id/scenes/:sceneId/hook/variants` | `{ currentText?, styleId? }` | `{ variants: string[] }` (botón *"✨ Variantes"* en sheet de Hook) |

### 3.3 Editor, Timeline, Voiceover, Denoise y Exportación
| Método | Ruta | Payload | Respuesta |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/projects/:id/draft/build` | `{ removeSilences?: boolean, autoMusic?: boolean }` | `{ document: EditorDocumentV2 }` |
| `POST` | `/api/projects/:id/document/command` | Ver tabla de comandos manuales (§3.4) | `{ document, canUndo, canRedo }` |
| `POST` | `/api/projects/:id/document/undo` | — | `{ document, canUndo, canRedo }` |
| `POST` | `/api/projects/:id/document/redo` | — | `{ document, canUndo, canRedo }` |
| `POST` | `/api/projects/:id/voiceover` | `multipart/form-data` (audio grabado en móvil) + `{ startSec, denoise?: boolean }` | `{ assetId, clipId, document }` (sube narración + dispara ASR) |
| `POST` | `/api/projects/:id/audio/denoise` | `{ trackId | clipId }` | `{ jobId }` (ícono `🎙️✨` en pista de audio) |
| `GET` | `/api/projects/:id/media/:assetId/peaks` | — | `{ peaks: number[], durationSec }` (para waveform de timeline) |
| `POST` | `/api/projects/:id/cutout` | `{ assetId }` | `{ jobId }` (dispara RVM si no está en cache `mattes/`) |
| `POST` | `/api/projects/:id/export` | `{ resolution: ExportResolution, fps?: 30 \| 60 }` | `ExportJob` |
| `GET` | `/api/projects/:id/exports/:exportId` | — | Stream binario `video/mp4` |

### 3.4 Comandos Manuales Soportados en `/document/command`
Cada botón de la barra inferior y controles de pista del editor móvil mapea a un comando explícito:
- **Timeline / Clips:** `add_clip`, `trim_clip`, `split_clip`, `move_clip`, `delete_clip`
- **Pistas (controles izquierda):** `toggle_track_visibility` (`👁️`), `toggle_track_mute` (`🔊`)
- **Layout:** `set_clip_layout` (uno de los 6 `SceneLayoutId`)
- **Recorte:** `set_clip_cutout` (`cutoutEnabled: boolean`)
- **Audio:** `add_audio_from_library`, `set_audio_volume`, `set_audio_fade`, `remove_audio`
- **Texto / Hook:** `add_text_block`, `update_text_block`, `set_hook_config` (`text`, `layer: 'front' | 'behind'`, `styleId`)
- **Subtítulos (`CC`):** `toggle_captions`, `set_caption_style`, `edit_caption_word`
- **Overlay:** `add_overlay_media`, `add_overlay_from_library`, `update_overlay_transform`

### 3.5 Copiloto IA (Texto y Adjuntos)
| Método | Ruta | Payload | Respuesta |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/projects/:id/chat` | `{ message: string, attachmentIds?: string[] }` | `{ turnId }` (respuesta y tarjetas llegan por WS) |
| `POST` | `/api/projects/:id/chat/undo/:turnId` | — | `{ document, undoneTurnId }` (botón *"Deshacer cambios"* del sheet) |

### 3.6 Librería (Buscador, Filtros, Upload y Generación desde Referencia)
| Método | Ruta | Payload / Query | Respuesta |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/library` | `?q=&category=&brand=&style=&source=` | `{ items: LibraryItem[], facets: { brands: string[], styles: string[] } }` |
| `POST` | `/api/library` | `multipart/form-data` (fondo/sonido) o JSON (`LibraryItem` manual) | `LibraryItem` |
| `PATCH` | `/api/library/:itemId` | `Partial<LibraryItem>` | `LibraryItem` |
| `DELETE` | `/api/library/:itemId` | — | `{ ok: true }` |
| `POST` | `/api/library/hooks/from-reference` | `multipart/form-data` (clip/imagen) o `{ url, name?, brand?, style? }` | `{ jobId }` → genera `LibraryItem` (`source: 'ai'`) |

---

## 4. Eventos WebSocket (`/ws?projectId=<id>`)

| Evento | Payload | Uso en cliente |
| :--- | :--- | :--- |
| `document:updated` | `{ document, canUndo, canRedo, source: 'manual' \| 'agent' }` | Sincroniza timeline y preview en vivo |
| `script:updated` | `{ scenes, canUndoScript }` | Actualiza pantalla de Guión / Escenas |
| `job:progress` | `{ jobId, kind: 'asr' \| 'cutout' \| 'denoise' \| 'export' \| 'hook_gen', status, progressPct, result?, error? }` | Barras de progreso y refresco al terminar |
| `agent:turn_delta` | `{ turnId, textDelta }` | Streaming de respuesta del Copiloto |
| `agent:change_card` | `{ turnId, card: CopilotChangeCard }` | Tarjetas accionables con botón *"Ver"* |
| `agent:turn_done` | `{ turnId, undoGroupId, totalChanges }` | Actualiza badge numérico del Copiloto y habilita *"Deshacer cambios"* |

---

## 5. Servidor MCP Local (`ugc-mcp`) para `codex app-server`

El backend levanta `codex app-server` (binario oficial local) conectado a este servidor MCP. Toda mutación al editor durante un turno se agrupa en **1 solo Undo** y emite su `CopilotChangeCard`:

### Grupo A — Contexto, Guión y Escenas
1. `get_project_context` → brief, attachments (incluyendo texto extraído de PDFs), duración de clips entregados y escenas actuales.
2. `set_script_scenes` → escribe/reemplaza `Scene[]` con `requiresRecording`, `spokenText`, `recordingHint` y `layout` sugerido.
3. `update_scene` → edita una escena puntual (texto, hint, layout, clips asignados, hook).
4. `propose_hook_variants` → devuelve 3–5 variantes de texto/estilo para un hook.

### Grupo B — Edición en `@pireel/studio-engine`
5. `get_timeline_state` → resumen compacto de pistas, clips, tiempos, layouts y visibilidad.
6. `get_scene_transcripts` → timestamps por palabra (`WordTimestamp[]`) de cada toma y voiceover.
7. `assemble_draft_from_scenes` → genera el `EditorDocumentV2` inicial desde las escenas listas.
8. `remove_silences` → limpia pausas mayores a `thresholdSec` en clips hablados.
9. `remove_words` → borra palabras/muletillas/tomas repetidas cortando video y audio sincronizados.
10. `split_or_trim_clip` → recorta inicio/fin o parte un clip en un segundo exacto.
11. `apply_scene_layout` → aplica uno de los 6 `SceneLayoutId`.
12. `toggle_person_cutout` → activa/desactiva `personMatte` en un clip (dispara RVM si falta cache).
13. `set_captions` → genera/estiliza subtítulos cinéticos sincronizados a la transcripción o edita palabras.
14. `place_graphic_or_hook` → inserta un hook de la librería o compone un overlay HTML+GSAP (`layer: 'front' | 'behind'`).
15. `add_or_update_audio` → agrega música/SFX de la librería, ajusta volumen/fades o activa denoise.
16. `add_transition` → aplica transición entre escenas/clips.
17. `undo_last_turn` → revierte el último turno de cambios.

### Grupo C — Librería
18. `search_library` → busca en `data/library/` con `LibraryQuery` (`q`, `category`, `brand`, `style`, `source`).
19. `save_hook_to_library` → guarda un nuevo hook componible (`StoredElement` HTML+GSAP) en `data/library/`.
