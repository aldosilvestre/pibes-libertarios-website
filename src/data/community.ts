import type { IconName } from './types';

/** Featured channels (big cards in "Sumate a la comunidad"). */
export interface Channel {
  name: string;
  description: string;
  href: string;
  icon: IconName;
  /** Call to action, including the arrow. */
  cta: string;
}

export const channels: Channel[] = [
  {
    name: 'WhatsApp Salta',
    description: 'El grupo principal: debate y difusión en Salta.',
    href: 'https://chat.whatsapp.com/DmBYzPDkv5aKu1SwllAmXx',
    icon: 'whatsapp',
    cta: 'Unirme →',
  },
  {
    name: 'Telegram',
    description: 'Canal público con todo lo que publicamos.',
    href: 'https://t.me/pibeslibertariossalta',
    icon: 'telegram',
    cta: 'Unirme →',
  },
  {
    name: 'Discord',
    description: 'Charlas, debates y streams en vivo.',
    href: 'https://discord.gg/WtPuW4FWmM',
    icon: 'discord',
    cta: 'Entrar →',
  },
];

/** Secondary channels ("Más canales" list). */
export interface MoreChannel {
  name: string;
  description: string;
  href: string;
  icon: IconName;
}

export const moreChannels: MoreChannel[] = [
  {
    name: 'WhatsApp Salta 2',
    description: 'Segundo grupo de difusión',
    href: 'https://chat.whatsapp.com/GjXrup3jiyv6uTA8rkXSYj',
    icon: 'whatsapp',
  },
  {
    name: 'Pibes Libertarios Arg',
    description: 'Grupo nacional',
    href: 'https://chat.whatsapp.com/Ie51y0pzSbd7yrxuvK0aYg',
    icon: 'whatsapp',
  },
  {
    name: 'Grupo de Facebook',
    description: 'La comunidad de siempre',
    href: 'https://www.facebook.com/groups/pibes.libertarios.salta',
    icon: 'facebook',
  },
  {
    name: 'Biblioteca',
    description: 'Libros y material',
    href: 'https://drive.google.com/folderview?id=1tsHUSqT3rF3O-Opmy3LOxoSv6sCxPtJj',
    icon: 'book',
  },
];

/** Social profiles (pill links). */
export interface Social {
  label: string;
  href: string;
  icon: IconName;
  /** Optional small tag after the label, e.g. "nueva". */
  badge?: string;
}

export const socials: Social[] = [
  { label: '@salta.pibeslibertarios', href: 'https://instagram.com/salta.pibeslibertarios', icon: 'instagram' },
  { label: '@pibes.libertarios.salta', href: 'https://tiktok.com/@pibes.libertarios.salta', icon: 'tiktok' },
  {
    label: '@pibes.libertarios.salta2',
    href: 'https://www.tiktok.com/@pibes.libertarios.salta2',
    icon: 'tiktok',
    badge: 'nueva',
  },
  { label: '@PibLibSalta', href: 'https://x.com/PibLibSalta', icon: 'x' },
  { label: 'YouTube', href: 'https://www.youtube.com/channel/UCfD2R3DWhIXBH9ElsHcNIMQ', icon: 'youtube' },
  { label: 'Twitch', href: 'https://www.twitch.tv/pibeslibertariossalta', icon: 'twitch' },
  { label: 'Facebook', href: 'https://www.facebook.com/pibes.libertarios.salta', icon: 'facebook' },
];
