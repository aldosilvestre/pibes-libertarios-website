# Pibes Libertarios Salta — sitio web

Landing estática de Pibes Libertarios Salta hecha con [Astro](https://astro.build) y CSS plano, publicada en GitHub Pages.
El diseño de referencia es `design/pibes-en-libertad/04-identidad-salta.html`.

> Rama `feat/3d-site`: versión de ejemplo con 3D real ([three.js](https://threejs.org)): un **vuelo por los cerros de Salta** que acompaña el scroll de toda la página. Ver [3D](#3d).

## Comandos

Requiere Node.js ≥ 22.23.4 (lo que pide Astro 7).

```sh
npm install        # instala dependencias
npm run dev        # servidor de desarrollo en http://localhost:4321
npm run build      # genera el sitio estático en dist/
npm run preview    # sirve dist/ localmente para revisarlo
```

## 3D

**Vuelo por los cerros de Salta.** Detrás de toda la página hay *un solo* canvas fijo (una escena, un contexto WebGL) con un paisaje procedural de cerros salteños al atardecer. El scroll es un vuelo de cámara: cada sección es una parada del recorrido y entre paradas la cámara vuela por un valle entre cerros. El mouse mueve levemente la cámara. El contenido de la página no cambia; las secciones pasan a ser *paneles* (tarjetas de la marca: papel/tinta, borde de 2 px, sombra amarilla) para que el paisaje se vea por detrás y todo el texto siga siendo legible.

| Parada | Sección | Qué se ve | Archivo |
| ------ | ------- | --------- | ------- |
| 1 | Hero | La serpiente Gadsden gigante enroscada en una cumbre (cuerpo tubular sobre una spline, escamas, cabeza, lengua y cascabel; amarillo de la marca) | `hero-scene.ts` |
| 2 | León | El león de la marca tallado en relieve en una pared de roca (heightmap derivado de `src/assets/brand/lion-mask.png`), con sol rasante | `lion-scene.ts` |
| 3 | Comunidad | Fogata con partículas, luz cálida que titila, troncos, piedras y la bandera Gadsden flameando | `community-scene.ts` |
| — | Manifiesto, Quiénes somos, Ideas | Tramos del vuelo (cañón de cerros, sol bajo) | `flight.ts` |

Cómo está armado (`src/scripts/3d/`):

- `runtime.ts` va en el bundle normal y **no importa three**: detecta WebGL, elige el nivel de calidad y recién después del evento `load` (y con el navegador ocioso) hace `import()` de `stage.ts` y `world.ts`. three.js queda en chunks aparte, así no bloquea el primer render.
- `stage.ts` crea el contexto (opaco), el renderer y el canvas, y se ocupa de todo lo común: el loop corre solo con la pestaña visible y mientras el canvas no esté tapado por las secciones opacas del final (`.support`), `ResizeObserver`, `prefers-reduced-motion`, pérdida de contexto WebGL (se registra **antes** de construir la escena y vuelve a la página estática), bloom con MSAA en el nivel alto y `dispose()` de geometrías, materiales y texturas.
- `world.ts` arma la escena (cielo, luz, terreno, paradas, cactus) construyéndola por pasos con pausas para no bloquear el hilo principal. `flight.ts` convierte el scroll en una pose de cámara: cada parada se "sostiene" mientras su sección está en pantalla y entre paradas la cámara sigue una spline con ease; `atmosphere.ts` define la hora del día de cada parada (hora dorada → luz rasante → hora azul).
- `field.ts` (altura del terreno, puro, sin three), `terrain.ts` (malla + shader de roca de Salta), `sky.ts` (cielo físico + crepúsculo + estrellas + nubes), `noise.ts`, `scatter.ts` (cardones y arbustos instanciados) y `gadsden.ts` (la serpiente del sprite, usada en la bandera).
- Todo es procedural: la escena no carga modelos ni texturas (solo `lion-mask.png` y `public/sprites/gadsden.svg`).

Calidad y accesibilidad:

- **Sin WebGL ni JS** se ve la página estática de siempre. El canvas es `aria-hidden` y recién cuando dibujó su primer cuadro la página recibe `.has-3d` (`src/styles/world.css`): fondos transparentes y paneles.
- **Nivel `low`** (puntero táctil, pantalla ≤ 900 px o ≤ 2 GB de RAM): terreno más simple, sin sombras ni bloom, pixel ratio ≤ 1,25, menos partículas, estrellas y vértices, 30 fps. En el nivel `high` el pixel ratio y luego bloom y sombras bajan solos si los cuadros se sostienen lentos.
- **`prefers-reduced-motion`**: no hay vuelo ni animación; la cámara queda *quieta* en cada parada (corta de una a otra) y la fogata es una imagen fija.
- La cámara nunca queda bajo el terreno, el vuelo se pausa con la pestaña oculta y el canvas se adapta al tamaño de la ventana.
- Para depurar, `window.__pl3d.world` expone `renderer` (con `renderer.info`), `tier`, `isLooping()`, `frames()`, `renderNow()` y `handle()` (escena, cámara y `flight.holds`: el intervalo de scroll de cada parada).

Para cambiar el recorrido, editá `ROUTE` y `STOPS` en `flight.ts` (posiciones y qué sección sostiene cada parada) y `ATMOSPHERES` en `atmosphere.ts` (hora del día por parada); la bandera es `public/sprites/gadsden.svg` (símbolo `gadsden`) y su texto está en `createFlagTexture` (`community-scene.ts`).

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
  scripts/frame.ts         loop de animación compartido (scroll, reduced motion)
  scripts/3d/              vuelo 3D: runtime, stage, world, flight y las tres paradas (serpiente, león, fogata)
  styles/                  tokens, fuentes, base, un CSS por sección y world.css (paneles sobre el 3D)
  assets/                  fuentes Montserrat, logo PL y máscara del león
public/
  favicon-48.png, icon-512.png, apple-touch-icon.png (PL logo), sprites/icons.svg, sprites/gadsden.svg
scripts/extract-artboard-assets.mjs   extrae los assets embebidos del artboard
```

Si el artboard cambia, `node scripts/extract-artboard-assets.mjs` vuelve a generar las fuentes, imágenes y sprites.
