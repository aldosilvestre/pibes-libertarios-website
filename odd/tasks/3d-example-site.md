# 3D example site for Pibes Libertarios Salta

Example version of the existing Astro landing (branch `feat/astro-site`) that adds real 3D with three.js, on its own branch `feat/3d-site`. Read until `## Log`.

## Specs

- S1: "puedes generarme un sitio de ejemplo usando 3D para pibes libertarios" — the existing landing keeps every section and its content; 3D is added where it serves the brand (yellow Gadsden flag, snake, lion, PL logo) instead of being decoration everywhere.
- S2: "podrias hacerlo en una rama aparte" — all work lives on branch `feat/3d-site` (created from `feat/astro-site`). The deploy workflow and `feat/astro-site` stay untouched; nothing is pushed.
- S3: "modificar todo lo necesario" — dependencies, components, styles, scripts and docs may change as needed.
- S4 (quality floor, decided by parent from the installed 3D skills and the project's prior `prefers-reduced-motion` and mobile requirements): the page still works and reads fully without WebGL or JS (static fallback image/SVG); `prefers-reduced-motion` stops 3D motion (static frame); three.js loads lazily (dynamic import when the section is near the viewport) so the first paint is not blocked; a lower quality tier on phones / coarse pointers (lower DPR, fewer segments, no post-processing); the render loop pauses when offscreen or the tab is hidden; resize handled; no console errors; `npm run build` passes.

## Tasks

- T1 (S1, S3, S4) Add `three` and a small shared 3D runtime (lazy mount, visibility/resize/reduced-motion/quality-tier handling, disposal). Route: worker. Commit: e395cc8. Done.
- T2 (S1, S4) Hero: 3D scene with the Gadsden flag as a waving cloth (vertex-shader wave, texture rasterized from `public/sprites/gadsden.svg` or the brand assets) with pointer parallax and soft lighting, over the existing hero copy; static fallback. Route: worker. Commit: e395cc8. Done.
- T3 (S1, S4) Lion section: an extruded 3D emblem (from the Gadsden snake SVG or the PL logo via SVGLoader + ExtrudeGeometry) that rotates with scroll/pointer; static fallback. Plus subtle CSS 3D tilt on the "Quiénes somos" cards for fine pointers only. Route: worker. Commit: 122e522. Done.
- T4 (S1-S4) Verify in a real browser (playwright-cli, Chromium) at desktop and phone widths, with and without reduced motion: canvas not blank, no console errors, build passes; update README with the 3D notes. Route: worker + parent check. Commit: 122e522. Done.

## Log

- L1: "puedes generarme un sitio de ejemplo usando 3D para pibes libertarios, podrias hacerlo en una rama aparte y modificar todo lo necesario"
- L2: Context: the user installed 3D skills gated "EXPLICIT 3D ONLY" (threejs-*, threejs-scene, site-check, shader-art-coding, etc. in ~/.agents/skills) in the same session; this request explicitly asks for 3D, so they apply. The installed `design-taste-frontend` skill limits shader/3D on non-tech sites; the user's explicit request overrides it for this example branch, but keep 3D to a few strong moments.
- L3: Branch `feat/3d-site` created from `feat/astro-site` at 7cfb935. Untracked `design/` and `.playwright/` are pre-existing and must not be committed.
- L4: T1 done (worker, uncommitted). `three@0.187.0` added. Runtime in `src/scripts/3d/`: `runtime.ts` (no three import: WebGL probe, tier pick, mounts near the viewport after load + idle via dynamic import) and `stage.ts` (renderer/canvas, loop only while on screen and tab visible, ResizeObserver, reduced motion = one static frame, context loss → static fallback, dispose of geometries/materials/textures). Covers S4.
- L5: T2 done. Hero panel: waving Gadsden flag cloth (`hero-scene.ts`: vertex-shader wave patched into MeshLambertMaterial, canvas texture from `public/sprites/gadsden.svg` + "NO ME PISES", hemisphere/key/rim lights, pointer + scroll parallax); the PL logo moves below it as a badge; the original art is the fallback. Covers S1, S4.
- L6: T3 done. Lion section: Gadsden snake extruded with SVGLoader + ExtrudeGeometry over a dim lion silhouette, turns with pinned scroll progress, pointer and idle sway (`lion-scene.ts`); CSS pointer tilt (5°) on "Quiénes somos" cards for fine pointers + no reduced motion (hover flip now keyed on the `li` so the tilt cannot flicker it). Covers S1, S4.
- L7: T4 verification (Chromium via playwright-cli on SwiftShader, so no frame-time claims; Safari/WebKit and a real phone GPU not checked). `npm run build` passes. 1440x900 and 390x844 (DPR 2, touch → tier `low`): both canvases non-blank (screenshot diff with canvas hidden 29-35 % of pixels, triangles hero/lion: 1.4k / 18k on tier low vs 7.7k / 73k on tier high, 3 draw calls each), animating, hero loop stops when scrolled away and lion loop stops when scrolled back, resize keeps the canvas matched, 0 console errors/warnings. Reduced motion: no loop (frame counter constant), static pose, no card tilt. WebGL disabled and JS disabled: no canvas, no three chunks requested, original art shown. Forced context loss → static fallback restored. three chunks requested after the load event (≈650 ms vs load 637 ms); the lion chunk only when the section nears the viewport. Screenshots: `/tmp/3d-site-shots/final/`. README documents the 3D setup.
- L8: Parent check: `npm run build` exit 0; reviewed screenshots 01/03/04/06 (hero flag desktop+phone, lion emblem); white area in lion shot 03 is the pre-existing scroll reveal (04 shows final state). Commits e395cc8 (runtime+hero, adds dependency three@^0.187.0) and 122e522 (lion+tilt+README).
