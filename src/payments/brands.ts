/**
 * The companies an invoice can come from. Shared by the CRM, the client's
 * payment page and the Netlify functions (emails, PayPal), so keep it free of
 * browser- or React-only code.
 */
export type BrandKey = 'nuuke' | 'marketing' | 'storyhouse';
export type Currency = 'USD' | 'GBP';

export interface Brand {
  key: BrandKey;
  name: string;
  /** Short name PayPal prints on the client's card statement after the account's own name (max 22 characters). */
  statement: string;
  site: string;
  payHost: string;
  /** Where invoices and receipts are sent from; replies go to replyTo. */
  sender: string;
  from: string;
  replyTo: string;
  address: string[];
  /** Invoice numbers start with this, e.g. NK-2026-0001 (the database uses the same prefixes). */
  prefix: string;
  /** How the client's page, the receipt and the emails look. */
  look: {
    dark: boolean;
    /** Page background, also the phone's toolbar colour. */
    bg: string;
    /** Logo on the brand's own background, and on white paper (print, light emails). */
    logo: string;
    logoOnPaper: string;
    /** A small word under the logo, for a brand that shares another's logo. */
    tag?: string;
    /** The dot on the brand's filter chip in the CRM. */
    dot: string;
    confetti: string[];
    paypalButton: 'gold' | 'blue' | 'silver' | 'white' | 'black';
  };
}

export const BRANDS: Record<BrandKey, Brand> = {
  nuuke: {
    key: 'nuuke',
    name: 'NUUKE',
    statement: 'NUUKE',
    site: 'nuuke.us',
    payHost: 'pay.nuuke.us',
    sender: 'billing@nuuke.us',
    from: 'NUUKE <billing@nuuke.us>',
    replyTo: 'billing@nuuke.us',
    address: ['100 N Center St', 'Casper, WY 82601', 'United States'],
    prefix: 'NK',
    look: {
      dark: true, bg: '#050506', logo: '/brand/nuuke-white.png', logoOnPaper: '/brand/nuuke-black.png', dot: '#ff2e88',
      confetti: ['#ff2e88', '#8b5cff', '#ffffff', '#34d399'], paypalButton: 'white',
    },
  },
  marketing: {
    key: 'marketing',
    name: 'NUUKE.MARKETING',
    statement: 'NUUKE MKTG',
    site: 'nuuke.marketing',
    payHost: 'pay.nuuke.marketing',
    sender: 'billing@nuuke.marketing',
    from: 'NUUKE.MARKETING <billing@nuuke.marketing>',
    replyTo: 'billing@nuuke.us',
    address: ['100 N Center St', 'Casper, WY 82601', 'United States'],
    prefix: 'NM',
    look: {
      dark: false, bg: '#f3efe8', logo: '/brand/nuuke-black.png', logoOnPaper: '/brand/nuuke-black.png', tag: 'MARKETING', dot: '#d64532',
      confetti: ['#d64532', '#111111', '#efdedb', '#1f7a4a'], paypalButton: 'black',
    },
  },
  storyhouse: {
    key: 'storyhouse',
    name: 'Story&House',
    statement: 'STORYANDHOUSE',
    site: 'storyandhouse.us',
    payHost: 'pay.storyandhouse.us',
    sender: 'billing@storyandhouse.us',
    from: 'Story&House <billing@storyandhouse.us>',
    replyTo: 'billing@storyandhouse.us',
    address: ['100 N Center St', 'Casper, WY 82601', 'United States'],
    prefix: 'SH',
    look: {
      // storyandhouse.us: ink, paper and gold foil.
      dark: true, bg: '#14110e', logo: '/brand/storyhouse-light.png', logoOnPaper: '/brand/storyhouse-dark.png', dot: '#c9a45c',
      confetti: ['#c9a45c', '#f1dda6', '#f3ecdf', '#6b1f1f'], paypalButton: 'gold',
    },
  },
};

export const BRAND_KEYS = Object.keys(BRANDS) as BrandKey[];

/** The brand a pay address belongs to (pay.storyandhouse.us → storyhouse), else NUUKE. */
export function brandForHost(host: string): BrandKey {
  return BRAND_KEYS.find((k) => BRANDS[k].payHost === host || host.endsWith(BRANDS[k].site)) ?? 'nuuke';
}

/**
 * Switch on once pay.nuuke.us, pay.nuuke.marketing and pay.storyandhouse.us point at
 * this site (see the setup guide). Until then links use the CRM's own address; both keep working after.
 */
export const PAY_HOSTS_READY = false;
export const CRM_ORIGIN = 'https://nuuke.space';

export function payUrl(brand: BrandKey, code: string) {
  return PAY_HOSTS_READY ? `https://${BRANDS[brand].payHost}/${code}` : `${CRM_ORIGIN}/pay/${code}`;
}

export const CURRENCY_SYMBOL: Record<Currency, string> = { USD: '$', GBP: '£' };

export function money(currency: Currency | string, amount: number | string | null | undefined) {
  const n = Number(amount ?? 0);
  return new Intl.NumberFormat(currency === 'GBP' ? 'en-GB' : 'en-US', {
    style: 'currency', currency: currency === 'GBP' ? 'GBP' : 'USD', minimumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);
}

export interface PayItem { description: string; quantity: number; unit_price: number }

/** The same sums the database does, for the live preview while typing. */
export function totals(items: PayItem[], discount: number, taxRate: number) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const subtotal = r2(items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unit_price) || 0), 0));
  const disc = r2(Math.min(Math.max(Number(discount) || 0, 0), subtotal));
  const tax = r2(((subtotal - disc) * (Number(taxRate) || 0)) / 100);
  return { subtotal, discount: disc, tax, total: r2(subtotal - disc + tax) };
}

/** What the client's page gets back for a link (see payment_link_public). */
export interface PublicLink {
  code: string;
  brand: BrandKey;
  number: string;
  status: 'open' | 'pending' | 'paid' | 'refunded' | 'closed';
  mode: 'sandbox' | 'live' | null;
  client_name: string;
  client_company: string | null;
  client_email: string | null;
  purpose: string;
  items: PayItem[];
  currency: Currency;
  discount: number;
  tax_label: string;
  tax_rate: number;
  subtotal: number;
  tax_amount: number;
  total: number;
  note: string | null;
  due_on: string | null;
  created_at: string;
  paid_at: string | null;
  paid_amount: number | null;
  payer_name: string | null;
  reference: string | null;
  refunded_amount: number;
  prepared_by: string | null;
}
