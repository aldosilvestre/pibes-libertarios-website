/** Primary donation link (big button). */
export const cafecito = {
  label: 'Invitanos un cafecito',
  href: 'https://cafecito.app/pibeslibertariossla',
};

/** Mercado Pago fixed-amount links (chips). */
export interface MercadoPagoLink {
  /** Amount in ARS, shown as `$<amount>`. */
  amount: number;
  href: string;
}

export const mercadoPago: MercadoPagoLink[] = [
  { amount: 100, href: 'https://mpago.la/2WhHkGQ' },
  { amount: 300, href: 'https://mpago.la/19DPcik' },
  { amount: 500, href: 'https://mpago.la/2suDxjg' },
];
