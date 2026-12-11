# Pibes Libertarios Salta — sitio web

Landing estática de Pibes Libertarios Salta hecha con [Astro](https://astro.build) y CSS plano, publicada en GitHub Pages.
El diseño de referencia es `design/pibes-en-libertad/04-identidad-salta.html`.

> Rama `feat/3d-site`: versión de ejemplo con 3D real ([three.js](https://threejs.org)): un **recorrido por Salta** (Plaza 9 de Julio, valles, quebrada y fogón) que acompaña el scroll de toda la página, animado con [GSAP](https://gsap.com). Ver [3D](#3d).

## Comandos

Requiere Node.js ≥ 22.23.4 (lo que pide Astro 7).

```sh
npm install        # instala dependencias
npm run dev        # servidor de desarrollo en http://localhost:8787 (y en la red local: http://<IP-de-esta-PC>:8787)
npm run build      # genera el sitio estático en dist/
npm run preview    # sirve dist/ en http://localhost:8787 (también en la red local)
```

El servidor de desarrollo y el de preview escuchan en toda la red local (`server.host: true` en `astro.config.mjs`) y no tienen autenticación: usalos en redes de confianza. Para que solo escuchen en esta PC, quitá `host: true` o corré `npm run dev -- --host 127.0.0.1`.

## 3D

**Recorrido por Salta.** Detrás de toda la página hay *un solo* canvas fijo (una escena, un contexto WebGL). El scroll es un vuelo de cámara continuo, con velocidad pareja y sin fundidos, que pasa por cuatro lugares: **Ciudad de Salta → Valles → Quebrada → El fogón**. El terreno cambia de un lugar a otro bajo la cámara; un cartel chico (`PlaceLabels.astro`, decorativo, `aria-hidden`) entra con un barrido al cruzar cada lugar. Las secciones pasan a ser *paneles* para que el paisaje se vea detrás y el texto siga legible.

| Parada | Sección | Lugar y qué se ve | Archivos |
| ------ | ------- | ----------------- | -------- |
| 0 | Hero | Plaza 9 de Julio: 5 capas pintadas (cielo y San Bernardo, Catedral, Cabildo, fachadas, monumento a Arenales y palmeras) en planos a distinta profundidad, y la serpiente Gadsden 3D enroscada en un pedestal. Cabeza que sigue al cursor, enroscado según la velocidad del scroll | `city.ts`, `hero-scene.ts`, `src/assets/city/` |
| 1-2 | Manifiesto, Quiénes somos | Valles: campos, viñedos, acequias, álamos, río; emblema PL 3D con partículas doradas | `valley.ts`, `moments/logo.ts` |
| 3-4 | Ideas, León | Quebrada: estratos rojos inclinados, torres erosionadas; constelación del logo PL en el cielo; el león rugiendo tallado en arenisca, con luz rasante que sigue al cursor | `quebrada.ts`, `moments/constellation.ts`, `lion-relief.ts`, `lion-scene.ts` |
| 5 | Comunidad | El fogón: fogata con partículas, troncos con brasas, piedras y la bandera Gadsden | `community-scene.ts` |

Movimiento (GSAP 3, licencia "no charge"; todo pasa por `src/scripts/motion/gsap.ts`, que registra ScrollTrigger y SplitText una sola vez):

- `flight.ts`: una línea de tiempo pausada (tiempo = píxeles de scroll, una etiqueta por parada) que un ScrollTrigger arrastra con `scrub`. Lugares y atmósfera (`atmosphere.ts`) se mezclan de forma continua.
- `motion/intro.ts` + telón en `BaseLayout.astro`: intro con el logo PL, el texto del hero entra con un barrido (visible en ≤ 1,2 s) y, cuando monta el 3D, la cámara baja hasta la serpiente. Cualquier tecla, toque o scroll la saltea.
- `motion/dom/`: títulos partidos por palabra (SplitText), entradas escalonadas con barridos (sin opacidad), botones magnéticos (`data-magnetic`), marquee según la velocidad del scroll, header que se achica y se esconde al bajar, barra de progreso.
- `motion/places.ts`: los carteles de lugar.

Cómo está armado (`src/scripts/3d/`):

- `runtime.ts` va en el bundle normal y **no importa three**: detecta WebGL, elige el nivel, espera la intro, el evento `load` y el navegador ocioso, y recién ahí hace `import()` de `stage.ts` y `world.ts`.
- `stage.ts`: renderer, loop sobre el ticker de GSAP (solo con la pestaña visible), pérdida de contexto (vuelve a la página estática), `dispose()`, y una escalera de calidad según el tiempo medido de cada cuadro: en escritorio baja pixel ratio → bloom → sombras → 30 fps; en celular pixel ratio ≤ 1,25 → 0,7 → dibujar solo cuando algo se mueve.
- `world.ts` arma la escena por pasos; `field.ts` (altura y zonas, sin three), `terrain.ts` (malla y shader de roca por zona), `sky.ts`, `scatter.ts` (cardones y arbustos), `moments/` (entrada del puntero/inclinación/scroll, emblema, constelación).
- Texturas generadas por código, salvo `lion-mask.png`, `pl-logo.png` y las capas de la plaza (imágenes generadas con IA, en `src/assets/city/`).

Calidad y accesibilidad:

- **Sin WebGL o sin JS**: el hero muestra la misma plaza armada con CSS (imágenes optimizadas por Astro) y el resto es la página estática; todo el contenido queda visible (los estados ocultos los pone solo JS).
- **`prefers-reduced-motion`**: sin intro, sin palabras partidas, sin parallax ni efectos magnéticos; la cámara queda quieta en cada parada y corta de una a otra.
- Para depurar, `window.__pl3d.world` expone `renderer`, `tier`, `quality()`, `setStep()`, `renderNow()` y `handle()`.

Para cambiar el recorrido, editá `ROUTE` y `STOPS` en `flight.ts`, las zonas en `field.ts` y `ATMOSPHERES` en `atmosphere.ts`.

## GitHub Pages

La URL del sitio y la ruta base se leen de variables de entorno en `astro.config.mjs`:

| Variable    | Para qué                                   | Ejemplo                                      |
| ----------- | ------------------------------------------ | -------------------------------------------- |
| `SITE_URL`  | Origen público (URL canónica)              | `https://<usuario>.github.io`                |
| `BASE_PATH` | Ruta donde vive el sitio (por defecto `/`) | `/<repo>/` (sitio de proyecto) o `/` (dominio propio) |

```sh
SITE_URL=https://<usuario>.github.io BASE_PATH=/<repo>/ npm run build
```

Todas las URLs internas (fuentes, imágenes, íconos, favicon) respetan `BASE_PATH`.

## Dónde editar el contenido

Los textos repetibles y los links están en `src/data/`:

| Archivo                   | Contenido                                                   |
| ------------------------- | ----------------------------------------------------------- |
| `src/data/members.ts`     | **Integrantes de "Quiénes somos" (hoy son de EJEMPLO)**     |
| `src/data/community.ts`   | Canales destacados, "Más canales" y redes sociales          |
| `src/data/support.ts`     | Cafecito y links de Mercado Pago                            |
| `src/data/posts.ts`       | Tarjetas del carrusel "Ideas"                               |
| `src/data/marquee.ts`     | Frases de la cinta amarilla                                 |
| `src/data/navigation.ts`  | Menú principal                                              |

### Reemplazar los integrantes de ejemplo

Los integrantes actuales son marcadores de posición. En `src/data/members.ts`, para cada persona que aceptó aparecer:

1. Cambiá `name`, `initials`, `role` y `quote`.
2. Opcional: poné su foto en `public/team/` y agregá `photo: 'team/archivo.jpg'`.
3. Cambiá `example: true` por `example: false`.

Mientras quede algún integrante con `example: true`, la sección muestra la nota "Integrantes de ejemplo…" y cada tarjeta lleva la etiqueta "Ejemplo".

## Estructura

```
src/
  pages/index.astro        página (arma las secciones en orden)
  layouts/BaseLayout.astro <head>, fuentes, favicon, barra de progreso
  components/              una sección por componente (Header, Hero, Marquee, Manifesto,
                           Team, Posts, Lion, Community, Support, Footer) + Icon, PostArt
  scripts/motion/          GSAP: entrada única (gsap.ts), intro, carteles de lugar y dom/ (reveals, marquee, header, puntero)
  scripts/3d/              recorrido 3D: runtime, stage, world, flight, ciudad, valles, quebrada, serpiente, león, fogata y moments/
  styles/                  tokens, fuentes, base, un CSS por sección y world.css (paneles sobre el 3D)
  assets/                  fuentes Montserrat, logo PL y máscara del león
public/
  favicon-48.png, icon-512.png, apple-touch-icon.png (PL logo), sprites/icons.svg, sprites/gadsden.svg
scripts/extract-artboard-assets.mjs   extrae los assets embebidos del artboard
```

Si el artboard cambia, `node scripts/extract-artboard-assets.mjs` vuelve a generar las fuentes, imágenes y sprites.
