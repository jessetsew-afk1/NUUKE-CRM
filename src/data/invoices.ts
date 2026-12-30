/**
 * A client's own invoices, from my_invoices(): only what's printed on the invoice, never the
 * maker, commission or PayPal fees. Paying happens on the public pay page (/pay/<code>).
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/app/auth';
import { rpc } from '@/lib/supabase';
import type { Database } from '@/lib/database.types';
import type { PayItem } from '@/payments/brands';

export type Invoice = Database['public']['Functions']['my_invoices']['Returns'][number];

/** Waiting to be paid (PayPal "pending" is still clearing, so it isn't). */
export const isDue = (i: Pick<Invoice, 'status'>) => i.status === 'open';

export const invoiceItems = (i: Pick<Invoice, 'items'>): PayItem[] =>
  Array.isArray(i.items) ? (i.items as unknown as PayItem[]).filter((x) => x && typeof x.description === 'string') : [];

export function useMyInvoices(enabled = true) {
  const { session, profile } = useAuth();
  return useQuery({
    queryKey: ['my-invoices', session?.user.id],
    enabled: enabled && !!session && profile?.role === 'client',
    queryFn: () => rpc<Invoice[]>('my_invoices'),
    staleTime: 60_000,
  });
}
