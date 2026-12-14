# Page load time

Branch `perf/load-time` (from `feat/3d-site` at 6140db2). Makes the page usable fast on phone and desktop and removes main-thread jank, without changing the look. Read until `## Log`.

## Specs

- S1: "podemos mejorar los tiempos de carga de la pagina? tarda demasiado" — on phone and desktop the load curtain lasts too long, the first content is slow to show, and scroll/animations stutter. Reduce all three, measured on the production build.
- S2 (curtain, option chosen: "1. Cortina que no espere al 3D" + "Estado de carga solo en la imagen del hero"): the load curtain no longer waits for the 3D world. It leaves as soon as the static page (hero copy, fonts) is ready, in about 1–2 s. Hero copy and buttons are readable and usable at once; the hero picture area shows the existing loading state (PL logo + real progress) until the world mounts, then the existing wipe brings the 3D in. No painted plaza before the 3D when WebGL is available (keeps `odd/tasks/mobile-polish.md` S1).
- S3 ("2. Construir el 3D por etapas"): build first what the hero needs (sky, terrain, city, serpent/plaza and the programs they use), mount and draw it; build the far stops (logo, valley, quebrada, lion, camp, scatter, posts moment…) afterwards in idle time, each ready before its scroll hold is reached (build it at once if the reader gets there first). Heavy CPU work (lion relief, occlusion grids, canvas textures) must not block the main thread in long tasks: move it to a Web Worker or split it with yields. No visual change.
- S4 ("3. Arranque antes y más liviano"): Montserrat Bold served as woff2 (no TTF preload); the world build no longer waits for the `load` event plus idle; `modulepreload` (or equivalent) for the three/stage/world chunks once the build is about to start; the city layers reuse the hero's already-downloaded resized images instead of downloading full-resolution copies (desktop downloaded 2.3 MB of images). No visual change beyond imperceptibly softer city layers.
- S5 ("4. Menos costo por frame"): lower the per-frame cost on the high tier (MSAA, shadow map size/updates, DPR) where it is not visible, pause rendering when neither scroll nor camera nor animation changes the frame, cache scroll measurements (`stage.onScroll`, `motion/places.ts`) instead of `getBoundingClientRect` per event/frame, load SplitText only where used. Slight aliasing acceptable.
- S6 (floor, carried from `odd/tasks/mobile-polish.md` S3 and `odd/tasks/threejs-gsap.md`): no opacity fades (moves/wipes only), reduced motion static, no-JS and no-WebGL readable (painted plaza there), 0 console errors, three.js lazy, `npm run build` passes, phone layout from mobile-polish S2 does not regress, desktop look does not regress.

## Tasks

- T1 (S1, S2, S4 fonts/start/modulepreload/city images, S6) Curtain and startup: intro.ts, BaseLayout, loading.ts, runtime.ts, fonts, hero loading state, city.ts image reuse. Route: worker A (main tree). Commit: pending.
- T2 (S1, S3, S5, S6) Staged 3D build, main-thread work off long tasks, per-frame and scroll costs. Route: worker B (worktree `.worktrees/frame`, branch `perf/load-time-3d`). Commit: pending.
- T3 (S1–S6) Independent verification after merge: production build, before/after measurements with `/tmp/plperf/measure.mjs`. Route: gentle-ai-verify. Commit: n/a.

## Log

- L1: "podemos mejorar los tiempos de carga de la pagina? tarda demasiado"
- L2: User answers: slowness seen "en el sitio del celular y desktop"; what feels slow: "La cortina de carga dura mucho", "Tarda en verse el primer contenido", "Scroll/animaciones trabadas"; scope: "Medí primero y después decidimos".
- L3: Baseline, live site https://aldosilvestre.github.io/pibes-libertarios-website/ (headless Chromium, SwiftShader WebGL, cache off; `/tmp/plperf/measure.mjs`): desktop 1440x900 FCP 0.95 s, `.has-3d` 9.2 s, long tasks 6.1 s total (21, longest 1.86 s), 2.3 MB images, 267 KB JS, 122 KB fonts; phone 390x844 (150 ms / 1.6 Mbps, 4x CPU) FCP 1.18 s, curtain gone 15.5 s, `.has-3d` 16.7 s, long tasks 7.4 s (31, longest 1.18 s), 1.3 MB images. Curtain detection on desktop failed (script artifact, reads 0).
- L4: Code map (explorer): curtain lifts only on world phase `ready` (stage.ts:256-284: factory → composer → compile → first frame) or the 10 s `CURTAIN_CAP` (intro.ts:30-32,175-190); build starts after `load` + `requestIdleCallback` (runtime.ts:52-58); world steps yield with setTimeout(0) between steps but lion relief (lion-relief.ts sculptLion, gridOcclusion ≈8.4M samples) and terrain gridOcclusion (terrain.ts:451) are single blocks; city.ts loads full-resolution layers on the high tier and initTexture's them; high tier DPR 1.5, 4x MSAA HalfFloat, UnrealBloom, 2048² shadows redrawn every frame; stage.onScroll and places.ts call getBoundingClientRect per event/frame; gsap.ts imports SplitText eagerly.
- L5: User picked all four improvements: "1. Cortina que no espere al 3D, 2. Construir el 3D por etapas, 3. Arranque antes y más liviano, 4. Menos costo por frame". Conflict with mobile-polish S1 (no plaza before 3D) and S3 (no fades) raised; user chose "Estado de carga solo en la imagen del hero" (recorded in S2).
