# 3D example site for Pibes Libertarios Salta

Example version of the existing Astro landing (branch `feat/astro-site`) that adds real 3D with three.js, on its own branch `feat/3d-site`. Read until `## Log`.

## Specs

- S1: "puedes generarme un sitio de ejemplo usando 3D para pibes libertarios" — the existing landing keeps every section and its content; 3D is added where it serves the brand (yellow Gadsden flag, snake, lion, PL logo) instead of being decoration everywhere.
- S2: "podrias hacerlo en una rama aparte" — all work lives on branch `feat/3d-site` (created from `feat/astro-site`). The deploy workflow and `feat/astro-site` stay untouched; nothing is pushed.
- S3: "modificar todo lo necesario" — dependencies, components, styles, scripts and docs may change as needed.
- S4 (quality floor, decided by parent from the installed 3D skills and the project's prior `prefers-reduced-motion` and mobile requirements): the page still works and reads fully without WebGL or JS (static fallback image/SVG); `prefers-reduced-motion` stops 3D motion (static frame); three.js loads lazily (dynamic import when the section is near the viewport) so the first paint is not blocked; a lower quality tier on phones / coarse pointers (lower DPR, fewer segments, no post-processing); the render loop pauses when offscreen or the tab is hidden; resize handled; no console errors; `npm run build` passes.

## Tasks

- T1 (S1, S3, S4) Add `three` and a small shared 3D runtime (lazy mount, visibility/resize/reduced-motion/quality-tier handling, disposal). Route: worker. Commit: pending.
- T2 (S1, S4) Hero: 3D scene with the Gadsden flag as a waving cloth (vertex-shader wave, texture rasterized from `public/sprites/gadsden.svg` or the brand assets) with pointer parallax and soft lighting, over the existing hero copy; static fallback. Route: worker. Commit: pending.
- T3 (S1, S4) Lion section: an extruded 3D emblem (from the Gadsden snake SVG or the PL logo via SVGLoader + ExtrudeGeometry) that rotates with scroll/pointer; static fallback. Plus subtle CSS 3D tilt on the "Quiénes somos" cards for fine pointers only. Route: worker. Commit: pending.
- T4 (S1-S4) Verify in a real browser (playwright-cli, Chromium) at desktop and phone widths, with and without reduced motion: canvas not blank, no console errors, build passes; update README with the 3D notes. Route: worker + parent check. Commit: pending.

## Log

- L1: "puedes generarme un sitio de ejemplo usando 3D para pibes libertarios, podrias hacerlo en una rama aparte y modificar todo lo necesario"
- L2: Context: the user installed 3D skills gated "EXPLICIT 3D ONLY" (threejs-*, threejs-scene, site-check, shader-art-coding, etc. in ~/.agents/skills) in the same session; this request explicitly asks for 3D, so they apply. The installed `design-taste-frontend` skill limits shader/3D on non-tech sites; the user's explicit request overrides it for this example branch, but keep 3D to a few strong moments.
- L3: Branch `feat/3d-site` created from `feat/astro-site` at 7cfb935. Untracked `design/` and `.playwright/` are pre-existing and must not be committed.
