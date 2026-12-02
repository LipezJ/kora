# Investigación: Entorno UGC Asistido por IA (Human-in-the-Loop)

> Documento vivo para registrar únicamente las definiciones, requisitos y decisiones **aceptadas** durante la fase de investigación.

---

## 1. Problema y Contexto Real
- **Usuaria principal:** Creadora de contenido UGC (actualmente trabajando con **Higgsfield** como creadora, pero la herramienta debe servir para UGC en general).
- **Dispositivos principales:** Edita habitualmente en **iPhone y iPad**.
- **Flujo actual:**
  - Edita en **CapCut** (iOS/iPadOS).
  - Pega el brief de la marca + archivos adjuntos en ChatGPT o Gemini para generar guiones.
- **Dolores principales:**
  1. **Guiones inconsistentes:** Cada chat da un formato distinto y no ofrece una forma visual clara ni *hints* de qué grabar o cómo grabarlo.
  2. **Edición repetitiva y tediosa:** Armar siempre las mismas estructuras de video, cortar tomas, meter recursos repetitivos.
  3. **Ideas, hooks y recursos visuales:** Necesidad de reutilizar y generar hooks/recursos propios sin depender de plantillas genéricas tipo "showcase de software/Remotion".

## 2. Principios Aceptados (Qué SÍ y Qué NO)
- **Entorno abierto y componible (NO plantillas cerradas):** No limitar el sistema a 3 o 5 formatos fijos. El entorno debe exponer **primitivas reales de edición** (pistas, cortes, recortes/máscaras, layouts, texto/gráficos, fondos, transiciones, audio/SFX) para que el agente pueda combinar *cualquier cosa* y el usuario pueda indicarle exactamente qué cambiar y qué conservar.
- **Human-in-the-Loop:** La IA hace el trabajo repetitivo y propone la estructura/edición básica, pero la persona siempre queda en el medio con control total.
- **No generar el video desde cero:** La aplicación **no** busca generar videos con IA (ej. los clips de Higgsfield ya se los entregan a ella). El foco es **editar y ensamblar metraje real + assets de la marca**.
- **Estética UGC real (NO estética SaaS / Remotion genérico):** Se descartan resultados que canten a plantilla genérica de software. El entorno debe ser capaz de producir desde edición orgánica nativa hasta diseño gráfico editorial/pop integrado con el metraje real.
- **Flujo orientado a escenas (inspiración: ElevenCreative Flows):** Idealmente, al generar el guión, la herramienta entrega un flujo visual de escenas/bloques donde ella suelta sus clips (grabaciones propias + assets de marca) y al final obtiene el video ensamblado/editado de forma básica.
- **Velocidad y automatización:** El objetivo central es acelerar la producción de videos UGC de principio a fin.

## 3. Ejemplos de Casos y Referencias (No Limitativos)
Estos casos sirven como **vara de calidad** de lo que el entorno debe poder construir libremente combinando sus primitivas:
- **Formatos UGC / Higgsfield:** *talking heads*, *reviews*, *showcase + review + tutorial real* (split-screens, PiP, *green-screen*, zooms en pantalla).
- **Transiciones y fondos:** pantallas/fondos de transición, placas tipográficas, efectos de cámara y SFX.
- **Composiciones editoriales / pop con profundidad (referencias de Pinterest):**
  - Texto detrás del sujeto + *pills* minimalistas (ej. `@SouMath`).
  - Portada editorial / revista con recortes en capas (ej. `team.`).
  - Poster pop / collage de producto con tipografía display y garabatos SVG (ej. `BEAR MILK`).

## 4. Capacidades Deseadas (Alcance en Evaluación)
- **Módulo de Guión + *Hints*:** Formato consistente a partir del brief + sugerencias concretas de qué grabar en cada escena.
- **Flujo de Escenas / Ensamblaje básico:** Soltar clips en escenas y obtener edición base editable.
- **Recorte de Sujeto en Video (Primitiva Central de Primer Nivel):** Remoción de fondo / segmentación en movimiento (calidad tipo CapCut *Remove BG*) como capacidad base del sistema — indispensable para la mayoría de videos UGC y especialmente para *talking heads* sobre demos/tutoriales de Higgsfield, además de hooks editoriales con texto detrás del sujeto.
- **Librería de Hooks y Recursos UGC:** Hooks ya editados (hechos por ella o generados/adaptados con IA a partir de referencias de Pinterest como las anteriores), basados en composición gráfica + recorte del sujeto.
- **Publicación y Analíticas (a evaluar):** Posibilidad de subir videos a múltiples plataformas desde un solo lugar y consultar estadísticas mediante SDKs/APIs (ej. Meta).

---

## 5. Temas Abiertos en Investigación (Aún sin decidir)
- [ ] **Arquitectura para iPhone / iPad** (Web app responsive + backend de procesamiento vs. app nativa iOS/iPadOS).
- [ ] **Modelo de escena/timeline componible (primitivas)** para que el agente pueda construir y modificar cualquier composición sin quedar encerrado en plantillas.
- [ ] **Motor de edición y composición** (herramientas open-source base como `pireel` vs. motor propio ligero).
- [ ] **Motor de segmentación / recorte en video** (calidad, velocidad y costo para *talking heads* y productos).
- [ ] **Estrategia de publicación y analíticas** (integración directa vs. herramienta existente).
