# Pibes Libertarios Salta — sitio web

Landing estática de Pibes Libertarios Salta hecha con [Astro](https://astro.build) y CSS plano, publicada en GitHub Pages.
El diseño de referencia es `design/pibes-en-libertad/04-identidad-salta.html`.

## Comandos

Requiere Node.js ≥ 22.23.4 (lo que pide Astro 7).

```sh
npm install        # instala dependencias
npm run dev        # servidor de desarrollo en http://localhost:4321
npm run build      # genera el sitio estático en dist/
npm run preview    # sirve dist/ localmente para revisarlo
```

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
  styles/                  tokens, fuentes, base y un CSS por sección
  assets/                  fuentes Montserrat, logo PL y máscara del león
public/
  favicon.svg, sprites/icons.svg, sprites/gadsden.svg
scripts/extract-artboard-assets.mjs   extrae los assets embebidos del artboard
```

Si el artboard cambia, `node scripts/extract-artboard-assets.mjs` vuelve a generar las fuentes, imágenes y sprites.
