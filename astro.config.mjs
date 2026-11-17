// @ts-check
import { defineConfig } from 'astro/config';

// GitHub Pages:
// - project site  → SITE_URL=https://<user>.github.io  BASE_PATH=/<repo>/
// - custom domain → SITE_URL=https://example.org       BASE_PATH=/ (default)
const site = process.env.SITE_URL || undefined;
const base = process.env.BASE_PATH || '/';

export default defineConfig({
  output: 'static',
  site,
  base,
});
