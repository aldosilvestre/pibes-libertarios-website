# Implement artboard 04 as the real site (Astro, GitHub Pages)

Build the Pibes Libertarios Salta landing from `design/pibes-en-libertad/04-identidad-salta.html` (visual spec) as an Astro static site published on GitHub Pages. Branch `feat/astro-site`. Read until `## Log`.

## Specs

- S1: "Implement the design artboard design/pibes-en-libertad/04-identidad-salta.html"
- S2: "Implement it in the project's real stack. Use the artboard as the visual spec: map its parts to the project's existing components and styles, and do not copy the artboard HTML verbatim." The repository had no stack; stack chosen: Astro + plain CSS (L3).
- S3: "sera publicado con github pages." + "En todo caso desplegare otra rama con este nuevo diseño" — user chose "Rama del repo actual, Astro compilado": the Astro site is deployed as branch `feat/astro-site` of `aldosilvestre/pibes-libertarios-website` via a GitHub Actions workflow that triggers only on that branch (base path `/pibes-libertarios-website/`). Static output; base path configurable.
- S4: Keep every section and behavior of the artboard: header with menu (desktop + mobile), hero, marquee, "Batalla cultural" word reveal, "Quiénes somos" flip cards (marked example members, from L2 session), "Ideas" pinned carousel, lion section, community (3 featured channels, "Más canales", socials with icons), support (Cafecito primary + Mercado Pago chips), footer, favicon, `prefers-reduced-motion` and hover-only-on-fine-pointer behavior, responsive at 900/720/560 px. Real links exactly as in the artboard.
- S5: "Report progress with the gentle_design tool: action "handoff", target "pibes-en-libertad/04-identidad-salta.html", status "in_progress" when you start; status "implemented" when it is done, with previewUrl set to the running app's loopback URL".
- S6: "si necesitas cargar algo puedes agregar un splash screen." Optional brand splash (PL logo on black/yellow) shown only while critical assets (fonts, hero art) load; must not block when already cached, must respect `prefers-reduced-motion`, and must be removed from the DOM/accessibility tree once done.

## Tasks

- T1 (S1-S4, S6) Scaffold Astro static site, extract embedded assets (fonts, PL logo, lion mask, Gadsden snake, icons) from the artboard into files, global tokens/styles, section components, data files (channels, socials, members, posts, support), scroll/flip scripts. Route: gentle-ai-worker. Risk: item 5 (new npm dependencies). Verified: gentle-ai-verify pass S1-S4,S6. Commit: aac4106 ✓
- T2 (S3) GitHub Actions workflow deploying `dist/` to GitHub Pages, triggered only by `feat/astro-site` (not pushed). Route: inline. Risk: item 5 (CI/deploy). Verified: gentle-ai-verify pass (trigger, permissions, subpath build); not yet run on GitHub. Commit: 40f6b3f ✓
- T3 (S4-S5) Visual verification vs artboard with playwright (1440/390), build check, canvas handoff "implemented". Route: inline. Evidence: worker parity checks + verify parity pass; preview http://127.0.0.1:4321/. Commit: (this doc) ✓

## Log

- L1: "Implement the design artboard design/pibes-en-libertad/04-identidad-salta.html … Implement it in the project's real stack. Use the artboard as the visual spec: map its parts to the project's existing components and styles, and do not copy the artboard HTML verbatim. Report progress with the gentle_design tool … This handoff itself commits nothing."
- L2: Prior session decisions baked into the artboard: skills audit fixes 1-10 applied; "Quiénes somos" with marked example members, flip cards, after "Batalla cultural".
- L3: Repo had no stack (no commits, no package.json). Asked stack; user answered: "sera publicado con github pages." Parent chose Astro static (recommended option, GitHub Pages compatible).
- L4: "si necesitas cargar algo puedes agregar un splash screen."
- L5: "este sitio se mostrara como alternativa al que esta en el repositorio que esta en la carpeta ~/Documents/git/pibes-libertarios-website 

En todo caso desplegare otra rama con este nuevo diseño"
- L6: Existing repo inspected (read-only, authorized): vanilla static site, Pages "Deploy from a branch" main /(root), members.js are placeholders, has a splash. User chose: "Rama del repo actual, Astro compilado".
- L7: No splash added (assets ~340 KB, fonts preloaded); consistent with S6. Native RDD assess unassessable (root commit + untracked design/); independent verify covered Risk item 5.
