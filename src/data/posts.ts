/** Background art of each carousel card. */
export type PostArt = 'gadsden' | 'star' | 'lion' | 'peso' | 'mountains';

export interface Post {
  /** Highlighted (yellow) lead, e.g. "Batalla cultural:". */
  lead: string;
  text: string;
  art: PostArt;
}

/** "Ideas que se comparten" pinned carousel. Numbering (01 / 05…) is derived from the order. */
export const posts: Post[] = [
  {
    lead: 'Batalla cultural:',
    text: 'la idea que hoy es minoría mañana puede ser sentido común.',
    art: 'gadsden',
  },
  {
    lead: 'Menos Marx, más Mises:',
    text: 'leé a los clásicos antes de que te los expliquen otros.',
    art: 'star',
  },
  {
    lead: 'Libertad individual:',
    text: 'tu vida, tus decisiones, tu responsabilidad.',
    art: 'lion',
  },
  {
    lead: 'Propiedad privada:',
    text: 'lo que ganás con tu trabajo es tuyo, no del Estado.',
    art: 'peso',
  },
  {
    lead: 'Desde Salta:',
    text: 'las ideas de la libertad también se defienden en el norte.',
    art: 'mountains',
  },
];
