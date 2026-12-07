# Kora — Project Rules

## UI & CSS Overflow / Clipping Rule (Mandatory)
- **Never clip borders, selection rings, focus rings, or shadows inside `overflow-x-auto` / `overflow-hidden` containers.**
- Remember: setting `overflow-x: auto` in CSS implicitly computes `overflow-y: hidden`. Any child with `ring-2`, `ring-offset-*`, `shadow-*`, or `scale-*` will be clipped flat on top/bottom/left unless the scroll container has breathing gutter.
- **Required pattern for horizontal scroll rails:** always pair negative margin with matching padding (e.g. `-mx-1.5 -my-1.5 p-1.5` for cards with `ring-2 ring-offset-2`, or `-mx-1.5 -my-1 px-1.5 py-1` for chips) so visual alignment stays flush with the column while rings and borders never clip.
- For individual rounded cards that clip inner media (`overflow-hidden`), put selection rings/borders on the outer element (never inside a tighter clipped wrapper).

## Frontend Stack & Craft
- **Primitives:** `@base-ui/react` (including native `@base-ui/react/drawer`) + `@ui-sdk/react` (`Menu` / `MenuContextTrigger`, `Listbox`, `FileInput`, `SegmentedControl`, `timeline`, `resizable`, `gesture`, `shortcuts`).
- **Icons:** 100% `@phosphor-icons/react` (`weight="bold"` globally via `IconContext.Provider`; `weight="fill"` for active bottom tabs and `Sparkle`). Never introduce `lucide-react`.
- **No em-dashes or Unicode symbols in UI:** Never use em-dashes (`—`), Unicode arrows (`→`, `←`, `↔`), or Unicode symbols (`✦`, `✕`, `✓`, `↶`, `↻`) in rendered UI text. Always use real `@phosphor-icons/react` icons instead.
- **Mobile-first interactions:** Long-press (`MenuContextTrigger`) instead of desktop 3-dot buttons; explicit GPU transitions (`transform, opacity`, never `transition-all`); `16px` inputs; `active:scale-[0.97]`.
- **Form & Flow Max-Width:** Single-column forms and wizard flows (`Brief`, `Guión`, `Tomas`, `BrandForm`, their headers and bottom docks) must constrain their inner content to `mx-auto w-full max-w-3xl` so they stay crisp and consistent on iPad and desktop web (while full-width galleries/grids like `Proyectos`, `Librería`, `Marcas` remain fluid).
- **Tests:** Always place tests in `src/tests/` of each package/app.

## Regression tests

- Test observable behavior that users or other code rely on. A regression test should fail when the bug returns and pass when the behavior works. Prefer checking the produced result through the relevant entry point, such as decoded video frames, timeline timing, or stored project state.
- A prompt string check verifies wording, and a mock verifies the behavior exercised by that mock. Use real execution evidence to verify agent tool use, visual fidelity, or audio quality. Passing tests and code coverage alone do not demonstrate those outcomes.

## Drafts and library reuse

- Regenerating a draft starts from the current brief, scenes, takes, and project attachments. Start the agents with a fresh timeline and keep the previous edit available through Undo.
- Library elements, backgrounds, and sounds require explicit creator approval before reuse. Pending items stay available for preview and review in the Library. New drafts may use source audio or silence if there is no suitable approved sound.

- Draft production validates frame-backed motion requirements before rendering. Visual QA reviews the composed timeline at most twice, and routes findings from either review to repair. Deliver the draft after the final repairs without a third QA review. Flag remaining quality concerns in the delivery notes.
