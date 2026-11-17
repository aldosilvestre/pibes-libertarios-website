/**
 * Prefixes a path inside `public/` with the configured base path, so the same
 * build works on a GitHub Pages project site (`/<repo>/`) and on a custom domain (`/`).
 */
export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
  return base + path.replace(/^\//, '');
}
