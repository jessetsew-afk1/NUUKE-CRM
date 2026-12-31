/**
 * A payment link being made: its fields, the checks it must pass, and the call that makes it.
 * Shared by the classic "New payment link" sheet and the phone (Midnight) keypad, so both make
 * exactly the same link.
 */
import { rpc } from '@/lib/supabase';
import type { PaymentLink } from '@/data/payments';
import { totals, type BrandKey, type Currency, type PayItem } from './brands';

export interface Draft {
  brand: BrandKey;
  currency: Currency;
  client_name: string;
  client_email: string;
  client_company: string;
  purpose: string;
  items: { description: string; quantity: string; unit_price: string }[];
  discount: string;
  tax_label: string;
  tax_rate: string;
  due_on: string;
  note: string;
  project_id: string;
}

export const newDraft = (): Draft => ({
  brand: 'nuuke', currency: 'USD', client_name: '', client_email: '', client_company: '', purpose: '',
  items: [{ description: '', quantity: '1', unit_price: '' }], discount: '', tax_label: 'Tax', tax_rate: '', due_on: '', note: '', project_id: '',
});

export const draftFrom = (l: PaymentLink): Draft => ({
  brand: l.brand as BrandKey, currency: l.currency as Currency, client_name: l.client_name, client_email: l.client_email ?? '',
  client_company: l.client_company ?? '', purpose: l.purpose,
  items: (l.items as unknown as PayItem[]).map((i) => ({ description: i.description, quantity: String(i.quantity), unit_price: String(i.unit_price) })),
  discount: Number(l.discount) ? String(l.discount) : '', tax_label: l.tax_label, tax_rate: Number(l.tax_rate) ? String(l.tax_rate) : '',
  due_on: '', note: l.note ?? '', project_id: l.project_id ? String(l.project_id) : '',
});

export const itemsOf = (d: Draft): PayItem[] =>
  d.items.map((i) => ({ description: i.description.trim(), quantity: Math.max(0, Math.floor(Number(i.quantity) || 0)), unit_price: Math.round((Number(i.unit_price) || 0) * 100) / 100 }));

export const draftTotals = (d: Draft) => totals(itemsOf(d), Number(d.discount) || 0, Number(d.tax_rate) || 0);

/** Switching currency swaps the default tax name (Tax ↔ VAT), the way the form always has. */
export const withCurrency = (d: Draft, v: Currency): Draft =>
  ({ ...d, currency: v, tax_label: d.tax_label === 'Tax' && v === 'GBP' ? 'VAT' : d.tax_label === 'VAT' && v === 'USD' ? 'Tax' : d.tax_label });

/** What's stopping the link being made, in words, or null when it's ready. */
export function draftProblem(d: Draft): string | null {
  const t = draftTotals(d);
  return !d.client_name.trim() ? 'Type the client\'s name'
    : !d.purpose.trim() ? 'Say what the payment is for'
      : d.items.some((i) => !i.description.trim()) ? 'Every line needs a description'
        : itemsOf(d).some((i) => i.quantity < 1) ? 'Quantities are whole numbers from 1'
          : t.total <= 0 ? 'The total must be more than zero'
            : (Number(d.discount) || 0) > t.subtotal ? 'The discount is more than the lines add up to'
              : d.client_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.client_email.trim()) ? 'Check the client\'s email' : null;
}

/** Makes the link (the database numbers it and works out the totals again). */
export function createPaymentLink(d: Draft) {
  return rpc<PaymentLink>('create_payment_link', {
    p: {
      brand: d.brand, currency: d.currency, client_name: d.client_name, client_email: d.client_email, client_company: d.client_company,
      purpose: d.purpose, items: itemsOf(d), discount: Number(d.discount) || 0, tax_label: d.tax_label, tax_rate: Number(d.tax_rate) || 0,
      due_on: d.due_on || null, note: d.note, project_id: d.project_id || null,
    } as never,
  });
}
