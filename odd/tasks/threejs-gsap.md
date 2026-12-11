# three.js + GSAP improvement for Pibes Libertarios Salta

Improves the existing 3D site on branch `feat/3d-site` (scroll-driven camera flight over Salta, see `odd/tasks/3d-example-site.md`) by adding GSAP and pushing the three.js scene further. Read until `## Log`.

## Specs

- S1: "necesito que realices la mejora del sitio usando treejs y tambien gsap" — add `gsap` as a dependency and use it together with the existing three.js scene. Work stays on `feat/3d-site` (user chose "Seguir en feat/3d-site": "Commits encima del vuelo por Salta actual."). Nothing is pushed; untracked `design/` and `.playwright/` are never committed.
- S2: GSAP — "Animar el vuelo 3D con ScrollTrigger": "Reemplazar el mapeo scroll→cámara hecho a mano (flight.ts) por timelines de GSAP ScrollTrigger: más suave, con pin y scrub."
- S3: GSAP — "Entradas del texto y las secciones": "Títulos con split por palabra o letra, reveals escalonados de las cards, los posts y el manifiesto, en lugar de los reveals CSS actuales."
- S4: GSAP — "Microinteracciones": "Botones magnéticos, hover de las cards, marquee y header animado al scrollear."
- S5: GSAP — "Intro de carga cinematográfica": "Secuencia de entrada al abrir la página: logo, cámara que baja a la serpiente y aparición del hero."
- S6: three.js — "Pulir visual y rendimiento": "Mejor iluminación y materiales, transiciones entre paradas y un FPS más estable en celulares."
- S7: three.js — "Más momentos 3D": "Sumar paradas o elementos (por ejemplo el logo PL en 3D o partículas en Manifiesto y Posts)."
- S8: three.js — "La serpiente reacciona": "Que la serpiente y el león reaccionen al mouse y al scroll (la cabeza sigue al cursor, se enrosca, etc.)."
- S9 (quality floor, carried from `odd/tasks/3d-example-site.md` S4/S6 by the parent): the page still works and reads fully without WebGL or JS (no content stuck hidden: every GSAP "from" state is applied by JS only, never by CSS that JS must undo; `@media (scripting: none)` keeps everything visible); `prefers-reduced-motion` = no intro sequence, no split/stagger motion, no magnetic/scroll motion, static camera per stop (use `gsap.matchMedia()`); three.js stays lazy (loaded after load + idle) and GSAP must not block first paint; phone tier stays simplified; the loop pauses when the tab is hidden; no console errors; WCAG AA text contrast on panels; `npm run build` passes. One shared GSAP entry (`src/scripts/motion/gsap.ts`) registers plugins once; the existing `src/scripts/frame.ts` loop may be removed only when nothing uses it.

## Tasks

- T1 (S1, S9) Add `gsap@^3.15.1`; shared `src/scripts/motion/gsap.ts` (registers ScrollTrigger + SplitText once, exports `gsap`, `ScrollTrigger`, `SplitText`, `motionOK` media-query helper). Route: parent inline. Commit: see Log.
- T2 (S3, S4, S9) DOM motion: SplitText title entrances and staggered reveals for manifesto, team cards, posts, lion copy, community channels (replacing the IntersectionObserver/CSS reveals); magnetic buttons, card hover, GSAP marquee with scroll-velocity skew, header hide/show + shrink on scroll; scroll progress via ScrollTrigger. Excludes the hero (owned by T3). Route: worker A. Commit: pending.
- T3 (S2, S5, S6-perf, S9) Flight on ScrollTrigger + intro: scroll→camera driven by a scrubbed GSAP ScrollTrigger (smooth scrub, stops as labels/holds, reduced motion = cut to nearest stop); cinematic load intro (PL logo, camera descending onto the serpent, staggered hero copy) with a DOM-only version when WebGL is unavailable and a skip on reduced motion; phone FPS stability (adaptive DPR/tier in `stage.ts`). Route: worker B. Commit: pending.
- T4 (S6-visual, S7, S8, S9) Scene content: better lighting/materials (serpent scales, rock, terrain, fire), richer stop transitions in scene content, new 3D moments at the manifesto and posts stops (3D PL logo / particles), serpent head tracks the pointer and coils/tightens with scroll velocity, lion relief reacts to pointer (light sweep) and scroll. Route: worker C. Commit: pending.
- T5 (S1-S9) Integration and verification in Chromium via playwright-cli at 1440x900 and 390x844, with/without reduced motion, no-WebGL, no-JS; build; README update. Route: parent + independent verify (Risk item 5: new dependency). Commit: pending.

## Log

- L1: "necesito que realices la mejora del sitio usando treejs y tambien gsap"
- L2: User answers to the scope questions: GSAP = all four options (ScrollTrigger flight, text/section entrances, microinteractions, cinematic intro); three.js = "Pulir visual y rendimiento", "Más momentos 3D", "La serpiente reacciona"; branch = "Seguir en feat/3d-site".
- L3: GSAP 3.15.1 license is "Standard 'no charge' license" (npm view), all plugins included in the npm package; satisfies the no-additional-charges rule.
