# Generalidades de UI / UX (Brief para Diseño)

> Documento de lineamientos generales para diseñar la interfaz en **Claude Design**, partiendo de la referencia de **Instagram Edits**. Detalle técnico aparte en [arquitectura-mvp.md](file:///Users/lipez/.t3/scratch/2026-12-01-mi-novia-hace-contenido-ugc-7066fe81/arquitectura-mvp.md).

---

## 1. Usuaria y Dispositivos
- **Perfil:** Creadora de contenido UGC en general, con foco actual fuerte en **workflows creativos y herramientas digitales (como Higgsfield)**: *talking heads*, reviews, mostrar historias/clips ya entregados y walkthroughs/tutoriales reales de ella mostrando cómo se hace (además de poder cubrir UGC tradicional de productos cuando haga falta).
- **Dispositivos principales:** **iPhone** (uso principal) y **iPad** (uso frecuente).
- **Objetivo UX:** Reducir la fricción entre recibir un brief + clips/assets ya entregados, grabar sus *talking heads* y walkthroughs reales, ensamblar un borrador base y hacer retoques rápidos con IA sin sentirse en un editor de escritorio pesado.

---

## 2. Principios Generales de Diseño
- **Mobile-first nativo (base de referencia: Instagram Edits):**
  - Sensación limpia, moderna y táctil; cero paneles de escritorio en columnas apretadas.
  - Prioridad visual absoluta al **canvas 9:16** y a acciones rápidas con el pulgar.
- **Complejidad progresiva (*Human-in-the-Loop*):**
  - El flujo normal debe resolverse en pocos pasos simples (guión → escenas → borrador).
  - La timeline y los controles finos existen para dar control total cuando quiera retocar, sin abrumar desde el inicio.
- **IA integrada, no intrusiva:**
  - La IA actúa como copiloto editable (muestra lo que cambió, permite pedir ajustes en lenguaje natural y deshacer en un toque).

---

## 3. Flujos / Módulos que Debe Cubrir el Diseño
1. **Brief → Guión con *Hints*:**
   - Entrada: pegar brief + adjuntar archivos/referencias de marca.
   - Salida: guión consistente y visualmente claro, con *hints* concretos de qué grabar y cómo grabarlo en cada escena.
2. **Flujo de Escenas *(referencia conceptual: ElevenCreative Flows)*:**
   - Vista por bloques/escenas del guión donde ella combina **clips ya entregados por la marca/Higgsfield** (historias, showcases, resultados) con **grabaciones reales de ella** (*talking head* reaccionando/haciendo review, o walkthrough mostrando cómo se hace), marcando necesidades clave de cada escena (ej. recorte de persona sobre el clip/tutorial o uso de un hook) para generar el borrador base.
3. **Editor Móvil *(referencia visual: Instagram Edits)*:**
   - Preview vertical 9:16, edición multipista táctil limpia, acciones rápidas (cortes, audio, texto, subtítulos, overlays, recorte de sujeto) e interacción con el agente IA sobre el mismo proyecto.
4. **Librería de Hooks y Recursos:**
   - Acceso rápido a hooks reutilizables (propios o generados/adaptados con IA a partir de referencias visuales), fondos de transición y SFX, organizables por marca o estilo.

---

## 4. Restricciones Clave para el Diseño
- Debe sentirse cómodo tanto en pantalla pequeña (**iPhone en vertical**) como aprovechar mejor el espacio en **iPad**.
- Todo cambio de la IA debe poder revisarse y revertirse fácilmente (*undo* visible y accesible).
- Evitar estética genérica de "herramienta SaaS/dashboard"; debe sentirse como una **app creativa moderna de edición móvil**.
