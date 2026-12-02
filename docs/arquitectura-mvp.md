# Fase 3: Arquitectura y Plan del MVP

> Diseño pragmático para una herramienta UGC asistida por IA (*Human-in-the-Loop*), pensada para usarse desde **iPhone / iPad** en red local contra un **PC Windows (ASUS VivoBook)** o **MacBook**, a costo **$0–$2/mes**.

---

## 1. Arquitectura General

```mermaid
flowchart TB
    subgraph Device["iPhone / iPad (Cliente Web - Red Local)"]
        UI["Frontend Mobile-First (React + Tailwind v4)<br/>Ver detalle de pantallas en ui-ux.md"]
    end

    subgraph PC["PC Local (ASUS VivoBook Windows / MacBook)"]
        API["Backend Local (Node.js + Hono / WebSocket)"]
        Engine["@pireel/studio-engine (Headless TS)<br/>EditorDocumentV2 + Comandos + Undo/Redo"]
        MCP["Servidor MCP Local<br/>(~40 tools de edición + guión/escenas/hooks)"]
        Disk["Disco Local ($0)<br/>projects/*.json · media/ · hooks/"]
        Render["Exportador MP4 en PC<br/>(Runtime Pireel en Chromium / FFmpeg)"]

        subgraph Agent["Agente IA (Enchufable)"]
            CLI["Modo A: CLI Oficial Local<br/>(codex app-server / claude CLI)"]
            SDK["Modo B: Vercel AI SDK<br/>(Gemini Flash Free / DeepSeek Flash)"]
        end

        subgraph MediaServices["Servicios Media (Enchufables)"]
            ASR["ASR Word Timestamps<br/>(Groq Whisper Free Tier)"]
            RVM["Video Matting / Cutout<br/>(Local en Mac / API GPU en VivoBook)"]
        end
    end

    Device <-->|"Wi-Fi Local (HTTP + WS)"| API
    API <--> Engine
    API <--> Disk
    API --> ASR & RVM & Render
    API <--> Agent
    Agent <-->|"MCP (JSON-RPC)"| MCP
    MCP <--> Engine
```

---

## 2. Estructura Propuesta del Repositorio

> El diseño de pantallas y experiencia de usuario se documenta aparte en [ui-ux.md](file:///Users/lipez/.t3/scratch/2026-12-01-mi-novia-hace-contenido-ugc-7066fe81/ui-ux.md).

```text
ugc-studio/
├── apps/
│   ├── web/                  # React + Vite + Tailwind v4 (Cliente mobile-first)
│   │   ├── src/
│   │   │   ├── screens/      # Vistas definidas en ui-ux.md
│   │   │   ├── timeline/     # Timeline táctil + waveform + pistas
│   │   │   ├── preview/      # Canvas 9:16 ligero conectado al documento
│   │   │   └── chat/         # Cliente WS del stream del agente
│   └── server/               # Node.js + TypeScript (corre en VivoBook Windows / Mac)
│       ├── src/
│       │   ├── routes/       # Upload media, proyectos, transcripción, export
│       │   ├── mcp/          # Servidor MCP local (expone tools de studio-engine + UGC)
│       │   ├── agent/        # Adaptador enchufable (codex app-server / claude / AI SDK)
│       │   ├── providers/    # Groq Whisper ASR, RVM (local/API), Render MP4
│       │   └── storage/      # Persistencia en disco local (JSON + carpetas de media)
└── packages/
    ├── pireel-engine/        # @pireel/studio-engine + módulos headless (sin React)
    └── shared/               # Tipos compartidos (Brief, Script, Scene, eventos WS)
```

---

## 3. Plan de Implementación (Backend y Contratos Primero)

> Todos los contratos exactos que rigen cada paso están en [especificacion-contratos.md](file:///Users/lipez/.t3/scratch/2026-12-01-mi-novia-hace-contenido-ugc-7066fe81/especificacion-contratos.md).

| Paso | Qué se construye | Resultado verificable |
| :--- | :--- | :--- |
| **Paso 1: Monorepo + Contratos (`packages/shared`)** | Scaffold del repo, integración de `@pireel/studio-engine` headless y esquemas TypeScript + Zod de todos los contratos. | Tipos y validadores compilando y testeados. |
| **Paso 2: Backend Core (`apps/server`)** | Storage atómico en disco (`data/`), upload multipart + `ffprobe` thumbnails + extracción de PDF, ASR (**Groq Whisper**), CRUD de proyectos/escenas/librería (con buscador y facetas) y WebSocket. | Todos los endpoints REST + WS probados con tests de integración (sin UI). |
| **Paso 3: Motor + Servidor MCP + `codex app-server`** | Implementación de las 19 tools MCP, adaptador de `codex app-server`, ensamblado de `EditorDocumentV2` desde escenas, undo por turno y emisión de `CopilotChangeCard`. | Flujo completo *Brief → Guión → Escenas → Borrador → Ajuste IA → Undo* funcionando end-to-end vía tests/CLI. |
| **Paso 4: Exportador MP4 + Recorte (RVM) + Denoise** | Render MP4 (1080p/2K/4K) en el PC, provider enchufable de RVM (local Mac / API GPU VivoBook) y limpieza de voz. | Exportación de un video real 9:16 con recorte y texto detrás del sujeto. |
| **Paso 5: UI Mobile-First (`apps/web`)** | Interfaz móvil limpia (corrigiendo espaciados y ergonomía sobre la base del PDF de Claude Design) conectada a la API y motor ya probados. | App usable en iPhone/iPad por Wi-Fi local contra la VivoBook. |

---

## 4. Decisiones Cerradas para Arrancar
- **Nombre y ubicación del repo:** **`kora`** → `~/Documents/projects/karen/kora`.
- **Agente inicial:** `codex app-server` (binario oficial local conectado al servidor MCP `kora-mcp`).
