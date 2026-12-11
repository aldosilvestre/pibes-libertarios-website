/**
 * "Quiénes somos" — flip cards.
 *
 * ⚠️ EJEMPLO / PLACEHOLDER: every member below is an EXAMPLE, not a real person.
 * Replace name, initials, role and quote with real people who agreed to appear,
 * optionally add `photo` (a file under `public/`, e.g. `team/juan.jpg`) and set
 * `example: false`. While any member has `example: true` the section keeps the
 * "Integrantes de ejemplo…" note and each card shows the "Ejemplo" flag.
 */
export interface Member {
  name: string;
  /** Shown in the photo placeholder when there is no photo. */
  initials: string;
  role: string;
  /** Short quote shown on the back of the card (include the typographic quotes). */
  quote: string;
  /** Optional photo path relative to `public/`. */
  photo?: string;
  /** `true` while this is an example placeholder. */
  example: boolean;
}

export const members: Member[] = [
  {
    name: 'Maximiliano Casasola',
    initials: 'MC',
    role: 'Coordinación',
    quote: '“Empezamos discutiendo en un aula. Hoy somos cientos en Salta.”',
    example: false,
  },
  {
    name: 'Matias Martinez',
    initials: 'MM',
    role: 'Contenido y redes',
    quote: '“Si una idea no entra en un video de un minuto, la explicamos mejor.”',
    example: true,
  },
  {
    name: 'Valentina Fuentes',
    initials: 'VF',
    role: 'Contenido y redes',
    quote: '“Leé a los clásicos antes de que te los expliquen otros.”',
    example: true,
  },
  {
    name: 'Aldo Silvestre',
    initials: 'AS',
    role: 'Monje negro',
    quote: '“Discutir ideas no es pelear: es la mejor forma de aprender.”',
    example: true,
  },
  {
    name: 'Nombre Apellido',
    initials: 'NA',
    role: 'Diseño',
    quote: '“La libertad también se comunica con buen diseño.”',
    example: true,
  },
  {
    name: 'Nombre Apellido',
    initials: 'NA',
    role: 'Streams',
    quote: '“Los jueves en Discord charlamos de todo, sin filtro.”',
    example: true,
  },
];
