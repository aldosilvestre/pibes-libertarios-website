# Pibes Libertarios Salta — sitio web

Landing estática de Pibes Libertarios Salta hecha con [Astro](https://astro.build) y CSS plano, publicada en GitHub Pages.
El diseño de referencia es `design/pibes-en-libertad/04-identidad-salta.html`.

> Rama `feat/3d-site`: versión de ejemplo con 3D real ([three.js](https://threejs.org)) en el hero y en la sección del león. Ver [3D](#3d).

## Comandos

Requiere Node.js ≥ 22.23.4 (lo que pide Astro 7).

```sh
npm install        # instala dependencias
npm run dev        # servidor de desarrollo en http://localhost:4321
npm run build      # genera el sitio estático en dist/
npm run preview    # sirve dist/ localmente para revisarlo
```

## 3D

Dos escenas de three.js, sobre el mismo sitio y sin cambiar el contenido:

| Dónde | Qué | Archivo |
| ----- | --- | ------- |
| Hero (panel negro) | Bandera Gadsden amarilla flameando (onda en el vertex shader, textura rasterizada desde `public/sprites/gadsden.svg` + "NO ME PISES"), luz suave, parallax con puntero y scroll | `src/scripts/3d/hero-scene.ts` |
| Sección del león | Emblema extruido de la serpiente (`SVGLoader` + `ExtrudeGeometry`) sobre la silueta del león; gira con el scroll y el puntero | `src/scripts/3d/lion-scene.ts` |
| "Quiénes somos" | Inclinación 3D sutil de las tarjetas hacia el puntero (CSS, solo punteros finos) | `Team.astro`, `team.css` |

Cómo está armado (`src/scripts/3d/`):

- `runtime.ts` va en el bundle normal y **no importa three**: detecta WebGL, elige el nivel de calidad y recién cuando la sección está cerca del viewport (y el navegador está ocioso) hace `import()` de `stage.ts` y de la escena. three.js queda en chunks aparte, así no bloquea el primer render.
- `stage.ts` crea el renderer y el canvas dentro del contenedor y se ocupa de todo lo común: el loop corre solo mientras el contenedor está en pantalla y la pestaña visible, `ResizeObserver`, `prefers-reduced-motion` (un solo cuadro estático), pérdida de contexto WebGL (vuelve al arte estático) y `dispose()` de geometrías, materiales y texturas.
- `gadsden.ts` extrae la serpiente del sprite compartido, para que hero y león usen el mismo dibujo.

Calidad y accesibilidad:

- **Sin WebGL ni JS** se ve el arte estático de siempre (logo, estrella y serpiente en el hero; el león CSS en la sección). El canvas es `aria-hidden` y solo se muestra (`.is-3d`) cuando ya dibujó el primer cuadro.
- **Nivel `low`** (puntero táctil, pantalla ≤ 900 px o ≤ 2 GB de RAM): pixel ratio ≤ 1,25, sin antialiasing, menos segmentos, textura más chica, 30 fps, sin seguimiento del puntero. No hay post-procesado en ningún nivel. En el nivel `high` el pixel ratio baja solo (hasta 1) si los cuadros se sostienen lentos.
- **`prefers-reduced-motion`**: sin movimiento ni parallax, una pose estática; las tarjetas no se inclinan.
- Para depurar, `window.__pl3d.hero` / `window.__pl3d.lion` exponen `renderer` (con `renderer.info`), `tier` e `isLooping()`.

Para cambiar la bandera o el emblema, editá `public/sprites/gadsden.svg` (símbolo `gadsden`); el texto de la bandera está en `createFlagTexture` (`hero-scene.ts`).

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
  scripts/3d/              runtime + stage de three.js y las escenas del hero y del león
  styles/                  tokens, fuentes, base y un CSS por sección
  assets/                  fuentes Montserrat, logo PL y máscara del león
public/
  favicon.svg, sprites/icons.svg, sprites/gadsden.svg
scripts/extract-artboard-assets.mjs   extrae los assets embebidos del artboard
```

Si el artboard cambia, `node scripts/extract-artboard-assets.mjs` vuelve a generar las fuentes, imágenes y sprites.
