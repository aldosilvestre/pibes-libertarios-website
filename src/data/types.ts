/** Symbols available in `public/sprites/icons.svg` (id = `i-<name>`). */
export type IconName =
  | 'whatsapp'
  | 'telegram'
  | 'discord'
  | 'facebook'
  | 'instagram'
  | 'tiktok'
  | 'x'
  | 'youtube'
  | 'twitch'
  | 'book';

export interface NavLink {
  label: string;
  /** In-page anchor, e.g. `#comunidad`. */
  href: `#${string}`;
}
