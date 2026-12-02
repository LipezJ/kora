# Investigación de Herramientas y Stack Técnico

> Fase 2 de la investigación: evaluación práctica de motores, librerías y herramientas candidatas para construir el entorno UGC asistido por IA.

---

## 1. Motor de Edición y Composición (Núcleo)

### Candidato Principal: `pireel/pireel`
- **Repositorio:** `https://github.com/pireel/pireel`
- **Licencia:** `AGPL-3.0-only` (core del editor) · `Apache-2.0` (conector `pireel-agent`).
- **Stack:** React + TypeScript + Tailwind CSS v4 + WebCodecs + WebGL + ONNX Runtime Web (WebGPU).
- **Empaquetado:** Embebible mediante `@pireel/studio-ui` (`<PireelEditor />`) y `@pireel/studio-engine` con inyección de `providers` (LLM, transcripción, persistencia, librería de componentes) y `extensions` (`StudioShell.WorkflowEntry`).

#### Qué resuelve de fábrica (verificado en código)
- **Recorte de persona en video (`person-matte.ts`):**
  - Implementa **Robust Video Matting (RVM, `mobilenetv3` ONNX en WebGPU)** con modelos dedicados para vertical (**720×1280**) y horizontal (**1280×720**), con memoria temporal entre frames (fallback a MediaPipe si no hay WebGPU).
  - **Texto/gráficos detrás de la persona:** `personFx.personFront` + `personLayer: 'behind'`.
  - **Talking head recortado sobre demo (estilo Higgsfield):** `pipLayout: { layout: 'presenter' }` activa `personMatte: true` automáticamente y sigue los cortes.
- **Primitivas abiertas para agente IA (`v3-tool-defs.ts`):**
  - Timeline y composición: `add_clips`, `insert_clips`, `move_clips`, `split_clips`, `ripple_delete_ranges`, `swap_clip_media`, `set_clip_framing`, `apply_layout`, `set_keyframes`, `manage_tracks`, `add_transition` (shaders WebGL), `set_canvas`.
  - UGC hablado y audio: `get_transcript`, `rough_cut`, `remove_silence`, `remove_words`, `mask_words`, `denoise_audio` (DeepFilterNet3 ONNX).
  - Gráficos y librería de hooks reutilizables: `compose_component`, `apply_component`, `place_graphics`, `set_texts`, `set_captions`, `set_look`, `set_whiteboard` + `ElementStore` (componentes HTML + GSAP + SVG / Three.js).
  - Human-in-the-loop: `inspect_media`, `inspect_timeline`, `preview`, `undo`, `ask_user`, `set_confirm_list`.

#### Puntos críticos y resultados de prueba práctica
- [x] **Usabilidad móvil de la UI de Pireel (`@pireel/studio-ui`):** **Descartada.** En teléfono se ve en columnas pegadas (es 100% *desktop-first*), nada comparable a una UX móvil real como **Instagram Edits** (preview 9:16 arriba, timeline limpia centrada en playhead, barra inferior de herramientas).
- [x] **Separación Headless verificada en código:**
  - `@pireel/studio-engine` es **100% TypeScript puro sin React ni UI** (modelo de documento, comandos de edición, transcripción/cortes, captions, ensamblaje HTML/GSAP, shaders de transición, contratos de herramientas del agente).
  - Los módulos pesados de runtime en `@pireel/studio-ui/src/` (`person-matte.ts`, `client-export.ts`, `sample-composition.ts`, `dfn3-denoise.ts`, `audio-peaks.ts`) **tampoco dependen de React**.
  - **Conclusión parcial:** Se puede construir una **UI móvil propia (estilo Instagram Edits + flujo de Guión/Escenas)** montada directamente sobre el motor y runtime *headless* de Pireel, descartando su interfaz de escritorio.
- [ ] **Rendimiento y codecs en iPad / iPhone (Safari iOS/iPadOS con HTTPS):**
  - Pendiente validar importación de `.MOV` (HEVC/4K), **WebGPU** (para RVM) y **WebCodecs** (exportación MP4 local) bajo contexto seguro (HTTPS).
- [ ] **Modelos ONNX de RVM y ORT WASM:**
  - Los binarios (`public/models/rvm/` ~15 MB por orientación y `public/ort/` ~27 MB) no vienen en el repo; hay que confirmar cómo servirlos o apuntar `setMatteAssetBase`.

---

## 2. Otras Referencias Evaluadas (Descartadas como base directa, útiles por patrones)
- **`metiutek/editorvideo-ai`:** Timeline JSON + FFmpeg determinístico + 83 tools MCP (buen patrón si en el futuro se requiere render 100% server-side).
- **`ludovic111/kimchi`:** Patrón de inspección visual de frames por el agente para autocorregir composición/tipografía.
- **`MakeMyClip/editor`:** Timeline web + `whisper.cpp` + corte de silencios y *retakes*.
- **`OpenCut-app/OpenCut`:** Clon open-source de CapCut (más pesado para embeber/adaptar).

---

## 3. Transcripción con Timestamps por Palabra (ASR)

> Para 1 creadora UGC (~50–100 videos/mes, ~2–3 horas de audio total), el costo real es **$0 a ~$0.15/mes**.

| Opción | Costo | Timestamps por palabra | Pros / Contras |
| :--- | :--- | :--- | :--- |
| **Groq Whisper (`whisper-large-v3-turbo`)** *(Recomendada nube)* | **Free Tier ($0)** hasta 25 MB/archivo. Pago: **$0.04 / hora de audio**. | Sí (`timestamp_granularities: ["word"]`). | Rapidísima, excelente en español/inglés, 1 llamada HTTP (~15 líneas). Con 3h/mes incluso en pago son ~$0.12/mes. |
| **`faster-whisper` / `whisper.cpp`** *(Recomendada local en Windows)* | **$0 siempre** | Sí (`word_timestamps=True`). | Cero límites de cuota y 100% privado corriendo en su PC Windows (ideal si tiene GPU NVIDIA, también corre en CPU). |
| **Deepgram Nova** | **$200 de crédito gratis** al registrarse. | Sí (muy precisos en habla rápida). | Excelente alternativa si algún día se necesita diarización o precisión extra en español rápido. |

---

## 4. Stack del Agente IA + LLM (Guión, Escenas, Visión y Tool-Calling)

Hay **2 caminos válidos y limpios** (ambos con costo $0 o centavos/mes):

### Camino A: CLI oficial local + MCP (estilo T3 Code / `pireel-agent`) — **$0 extra si ya hay suscripción**
- **Cómo funciona:** Tu backend en el PC local **no extrae ni manipula tokens OAuth**; lanza el **binario oficial sin modificar** de **Codex CLI (`codex app-server` / JSON-RPC)** o **Claude Code CLI** autenticado oficialmente en el PC, conectado a un **servidor MCP local** que expone las ~40 herramientas de `@pireel/studio-engine` + guión/escenas.
- **UX para ella:** En el iPhone/iPad ella **no ve una terminal**; tu frontend envuelve los eventos estructurados del CLI en un chat limpio dentro de la app móvil.
- **Pros:** $0 en costos de API si ya usa ChatGPT Plus / Claude Pro; *tool-calling* de máximo nivel; arquitectura limpia desacoplada por MCP.
- **Contras:** Arranque de turno ligeramente más lento que una API directa; requiere tener la sesión oficial del CLI logueada en el PC Windows.

### Camino B: API oficial directa ultra-barata con Vercel AI SDK (`ai`) — **$0 a ~$1/mes**
- **SDK:** **Vercel AI SDK (`ai`)** — el mismo que ya usa `pireel`, permite cambiar de proveedor en 1 línea.

| Opción | Costo estimado | Visión + Tool-Calling | Cuándo elegirla |
| :--- | :--- | :--- | :--- |
| **Google Gemini API (`Flash` / `Flash-Lite`)** | **$0 en Free Tier** (o ~$0.10–$0.25 / 1M tokens input en pago `Flash-Lite`). | Sí (imágenes, PDFs de briefs, video y tools). | Mejor punto de partida **$0** sin depender de suscripciones. *(Nota: el free tier puede ser usado por Google para mejorar modelos; para briefs confidenciales conviene pago `Flash-Lite`, que igual son centavos).* |
| **DeepSeek V4.1 Flash (`deepseek-flash`)** | **$0.15 / 1M input** off-peak (**$0.003 / 1M** con *context caching*). | Sí (visión + tools). | Producción ultra-barata (~$0.50–$1/mes) con privacidad de API paga y *context caching* para el prompt de herramientas. |

---

## 5. Despliegue y Almacenamiento (Local en PC Windows + Red Local)
- **Equipo anfitrión principal:** **ASUS VivoBook con Windows** (sin GPU dedicada; ocasionalmente acceso a MacBook). Todo instalado en local, accesible desde su **iPhone / iPad** por Wi-Fi local.
- **Costo de infraestructura y almacenamiento:** **$0/mes** — los videos, proyectos y librería de hooks viven directamente en el disco local (SQLite o JSON para metadatos + archivos locales, similar al patrón `local-assets-plugin.ts` de Pireel).
- **Implicación de hardware (VivoBook sin GPU dedicada):**
  - **ASR:** Priorizar **Groq Whisper Free Tier ($0)** sobre Whisper local en CPU (mucho más rápido y no carga la VivoBook).
  - **Recorte en video (RVM):** Como la VivoBook no tiene GPU dedicada, conviene dejar el motor de recorte **enchufable**: en MacBook (Apple Silicon) puede correr local a $0; en la VivoBook puede delegar solo los clips recortados a una API GPU serverless barata (ej. `fal.ai` / Replicate, centavos por clip) para no trabar el portátil.
- **Acceso HTTPS en red local para iPhone/iPad (si hace falta):** gratis con **Tailscale (`tailscale serve`)** o **Caddy** local.

## 6. Publicación Multiplataforma y Analíticas (Fase 2)
- **Realidad técnica:** No existe una librería `npm` mágica que evite la burocracia: Meta (Instagram), TikTok y YouTube exigen registrar y aprobar apps en sus portales de desarrolladores (*App Review* + OAuth).
- **Mejor solución open-source existente:** **`Postiz` (`gitroomhq/postiz-app`)**
  - Soporta Instagram Reels, TikTok, YouTube Shorts (+30 redes), analíticas por canal/post, API pública, CLI y **servidor MCP nativo**.
  - **Contras para MVP:** En *self-hosted* (gratis, AGPL-3.0) requiere Docker (Postgres + Redis + Temporal — pesado para la VivoBook) e igual exige aprobar tus propias credenciales de Meta/TikTok. Alternativas SaaS sin *App Review* (Postiz Cloud / Ayrshare / Upload-Post) cobran suscripción mensual.
- **Decisión:** Dejar para **Fase 2** para no frenar el núcleo de edición y guiones.
