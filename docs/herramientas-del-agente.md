# Herramientas del agente

Los agentes de Kora usan herramientas MCP para inspeccionar el material, editar el documento y revisar lo que verá la persona al reproducirlo. Las imágenes de esta guía son salidas de la inspección de una referencia de producto y de una prueba de animación de SOLA.

## Inspeccionar una referencia

| Herramienta | Qué devuelve y cuándo usarla |
| --- | --- |
| `extract_frame_grid` | Una grilla de la referencia, de un clip original o generado, o de la línea de tiempo compuesta. Empieza con una vista general. Si quedan dudas sobre un contacto, un giro o un ciclo, examina fotogramas nativos consecutivos y registra qué decisión buscas resolver. |
| `inspect_reference_video` en modos `frame` y `clip_range` | Un fotograma puntual o una grilla de un tramo. Sirve para ver composición, textura y tipografía, o para localizar un cambio que pasó entre muestras. |
| `inspect_reference_video` en modos `measure` y `observe` | Datos sobre cortes, eventos, color y ocupación visual, según el modo. Una pausa larga se puede marcar para revisión. El agente decide si esa pausa aporta lectura o si el tramo necesita otro acento. |
| `inspect_reference_video` en modo `motion` | Pares de fotogramas a cuadro completo, mapa de cambios acumulados o seguimiento de puntos por regiones. Las regiones se pueden anclar con un eje de base a punta para comparar orientación. |

### Comparar pares y detectar movimiento pequeño

![Grilla de pares 9–10, 13–14, 25–26 y 26–27 de la referencia](evidence/pares-movimiento.png)

Cada celda compara un par y conserva el encuadre completo. Los recuadros agrupan cambios locales. En el primer par se ven señales pequeñas en ambas botellas interiores mientras la exterior se separa. Los pares consecutivos sirven para localizar el inicio de un impulso. Los pares con el mismo primer fotograma sirven para seguir cuánto cambió una pose desde el inicio.

```text
inspect_reference_video(attachmentId="FbUp_o8Q", mode="motion",
  framePairs=[[9,10],[13,14],[25,26],[26,27]])
```

### Leer trayectorias y mapas de cambio

![Seguimiento por regiones a la izquierda y mapa de cambios a la derecha](evidence/puntos-y-mapa-de-cambio.png)

Los puntos y sus vectores muestran en qué dirección se desplazaron detalles de cada región. El mapa acumulado ayuda a encontrar cambios pequeños en etiquetas y bordes aunque otro objeto domine el cuadro. Un cambio de color por sí solo no establece una trayectoria ni un pivote. Ante evidencia ambigua, conviene revisar los fotogramas y seguir cada objeto por separado.

### Ver el giro de forma explícita

![Comparación de la referencia y de un render con ejes de base a tapa antes y después del giro](evidence/comparacion-de-giro.png)

La flecha amarilla une base y tapa. La línea blanca indica la vertical. En esta prueba, la referencia gira −8,3° y el render −7,1° en dos ventanas distintas. Coincide el sentido del giro. La figura por sí sola no verifica el ritmo ni el movimiento de las otras botellas. Los valores de giro también se pueden consultar en el JSON cuando el seguimiento logra estimarlos.

## Llevar la evidencia al montaje

| Tarea | Herramientas del agente |
| --- | --- |
| Trabajar con lo que ya está grabado | `get_scene_transcripts` localiza frases y sus tiempos. `split_or_trim_clip`, `remove_words` y `remove_silences` ajustan los cortes. |
| Crear una capa animada | `generate_visual_asset` prepara ilustraciones cuando hacen falta. `render_motion_clip` usa recursos del proyecto y devuelve un MP4 o un WebM con transparencia, más su grilla de preview. |
| Editar las capas | `apply_scene_layout` y `set_clip_framing_or_zoom` ajustan composición y encuadre. También hay herramientas de recorte de fondo, subtítulos, overlays, transiciones y audio. Un overlay puede declarar una ranura editable si el diseño pide que la persona elija una foto o un video. |
| Comprobar qué verá la audiencia | `get_timeline_state` consulta pistas y tiempos. `extract_frame_grid(source="timeline")` inspecciona el compuesto para detectar un texto tapado, una capa que oculta la toma o un empalme tardío. Las llamadas y la evidencia que registra el flujo quedan en la auditoría del borrador. |

Por ejemplo, ante un relevo dudoso en una referencia, el analista puede pedir `extract_frame_grid(source="reference", attachmentId="FbUp_o8Q", startFrame=7, frameCount=9, reason="Localizar el contacto y el primer retroceso de los apoyos")`. Arte usa esas poses para construir el gesto. QA inspecciona el tramo correspondiente del montaje y devuelve las correcciones al rol responsable.

El [catálogo MCP](../apps/server/src/mcp/tool-catalog.ts) enumera las herramientas y define sus parámetros, incluidas las de guion, búsqueda de recursos y deshacer.
