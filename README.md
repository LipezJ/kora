# Kora

Kora es un editor web para crear videos verticales de UGC desde el móvil. La IA prepara un primer montaje con tus tomas, animaciones y sonido. Tú puedes cambiar el guion, recortar clips, mover capas y revisar el resultado antes de exportar.

## Del brief al video

1. **Brief y guion.** Describe el video y añade tus recursos. Las referencias son opcionales. Kora propone un gancho y organiza el guion en escenas que puedes revisar.
2. **Tomas.** Graba o sube el material de cada escena. Cuando una toma tiene transcripción, las marcas de tiempo ayudan a localizar frases y sincronizar cortes y subtítulos.
3. **Borrador.** Kora ensambla las tomas y pasa el proyecto por cuatro roles de IA. Análisis define el ritmo y la composición a partir del brief y, si hay referencia, inspecciona sus fotogramas. Arte prepara las animaciones. Montaje coloca los clips, el texto y el sonido en la línea de tiempo. QA revisa el video compuesto y devuelve los hallazgos a arte o montaje para su corrección, con un máximo de dos revisiones.
4. **Edición y entrega.** Ajusta encuadres, capas, audio y subtítulos directamente o con el copiloto. Los cambios quedan en el proyecto editable y se pueden deshacer. Cuando esté listo, exporta el MP4.

## Generación y edición

<p>
  <img src="docs/screenshots/mobile-borrador.png" width="185" alt="Pantalla móvil de generación con el avance de los cuatro roles">
  <img src="docs/screenshots/mobile-editor.png" width="185" alt="Editor móvil con el anuncio de SOLA, sus capas y los controles de la línea de tiempo">
  <img src="docs/screenshots/mobile-audio.png" width="185" alt="Panel móvil para ajustar el volumen y los fundidos de una pista de audio">
</p>

Avance del borrador, línea de tiempo del anuncio de SOLA y controles de audio.

## Cómo ven el video los agentes

- **Fotogramas.** `extract_frame_grid` muestra la referencia, un clip o el montaje compuesto. Si una grilla general deja dudas sobre un gesto o un ciclo, el agente pide una ventana más estrecha de fotogramas consecutivos.
- **Movimiento.** `inspect_reference_video` mide cortes y eventos, compara pares exactos de fotogramas a cuadro completo y sigue puntos por objeto. El mapa de cambio muestra dónde hubo actividad. Un eje marcado de base a punta muestra hacia dónde giró el objeto.
- **Arte y revisión.** `render_motion_clip` genera animaciones y devuelve una grilla de previsualización. Montaje las coloca como clips o capas y QA vuelve a inspeccionar el video compuesto para comprobar movimiento, encuadre y legibilidad.

### Ejemplos de análisis

<p>
  <img src="docs/evidence/pares-movimiento.png" width="245" alt="Regiones de movimiento entre pares de fotogramas">
  <img src="docs/evidence/puntos-y-mapa-de-cambio.png" width="245" alt="Seguimiento de puntos y mapa de cambios">
  <img src="docs/evidence/comparacion-de-giro.png" width="245" alt="Comparación de la orientación de las botellas en la referencia y el render">
</p>

Pares de fotogramas, mapa de cambios con seguimiento de puntos y comparación del giro. [Guía de herramientas](docs/herramientas-del-agente.md).

## Cómo está construido

La app React en `apps/web` comparte la línea de tiempo con el servidor Node.js en `apps/server`. El servidor guarda proyectos y medios en disco, ofrece herramientas de edición a Codex mediante MCP y usa FFmpeg para exportar. La sesión de edición y el progreso se actualizan en la interfaz web.

## Arranque local

Con Node.js y pnpm, ejecuta `pnpm install`. Luego inicia `pnpm dev:server` y `pnpm dev:web` en terminales separadas y abre la URL de Vite. Para las funciones de IA, usa la CLI de Codex autenticada en el equipo del servidor. La transcripción con Groq usa `GROQ_API_KEY`.

`pnpm test` ejecuta las pruebas y `pnpm typecheck` comprueba los tipos.
