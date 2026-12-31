/**
 * What both looks of the Payments page share about the links already made: the filters, the sums, the brand
 * tiles and every change a link can take (keep, close, email, fix the words, commission). The classic page
 * (src/pages/payments/PaymentsPage.tsx) and the phone look's list (src/m/payments/Links.tsx) both call these,
 * so a tap on either sends exactly the same request.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { needsDecision, paymentsFn, type PaymentLink, type PaymentLinkRow } from '@/data/payments';
import { rpc } from '@/lib/supabase';
import { useToast } from '@/ui/toast';
import { money, type BrandKey } from './brands';

/* ----------------------------------------------------------------- views */
export type StatusFilter = 'all' | 'open' | 'paid' | 'closed';
export interface LinkFilter { status: StatusFilter; who: 'all' | 'mine'; brand: 'all' | BrandKey; q: string }

/** The page's list filter: the status tab, mine or everyone's, the company and the search box. */
export function linkMatches(r: PaymentLinkRow, f: LinkFilter, me: string | undefined) {
  const term = f.q.trim().toLowerCase();
  return (f.status === 'all' || (f.status === 'open' ? ['open', 'pending'].includes(r.status) : f.status === 'paid' ? ['paid', 'refunded'].includes(r.status) : r.status === 'closed'))
    && (f.who === 'all' || r.created_by === me)
    && (f.brand === 'all' || r.brand === f.brand)
    && (!term || [r.number, r.client_name, r.client_company, r.client_email, r.purpose, r.maker?.full_name].some((v) => v?.toLowerCase().includes(term)));
}

/* ------------------------------------------------------------------ sums */
export const sumBy = (rows: PaymentLink[], pick: (l: PaymentLink) => number) => {
  const by: Record<string, number> = {};
  for (const r of rows) by[r.currency] = (by[r.currency] ?? 0) + pick(r);
  const parts = Object.entries(by).filter(([, v]) => v > 0).map(([c, v]) => money(c, v));
  return parts.length ? parts.join(' · ') : money('USD', 0);
};

/** What a paid link counts for, in USD: the amount set by an admin, or before-tax × the rate used. */
export const commissionAmount = (l: PaymentLink) =>
  l.commission_usd != null ? Number(l.commission_usd) : Math.round((Number(l.subtotal) - Number(l.discount)) * Number(l.commission_fx ?? 1) * 100) / 100;

/** The page's numbers: waiting to be paid, paid this month (real money only) and the links to keep or close. */
export function linkNumbers(rows: PaymentLinkRow[], admin: boolean, me: string | undefined) {
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
  const live = rows.filter((r) => r.mode !== 'sandbox');
  const waiting = rows.filter((r) => r.status === 'open' || r.status === 'pending');
  const paidMonth = live.filter((r) => r.status === 'paid' && (r.paid_at ?? '') >= monthStart);
  const decide = rows.filter((r) => needsDecision(r) && (admin || r.created_by === me));
  return { live, waiting, paidMonth, decide };
}

/* --------------------------------------------------------------- changes */
export const keepLink = (id: number) => rpc('keep_payment_link', { p_id: id });
export const closeLink = (id: number) => rpc('close_payment_link', { p_id: id });
export const emailInvoice = (id: number, to: string) => paymentsFn<{ to: string; from: string }>({ action: 'email_invoice', id, to });
export const emailReceipt = (id: number) => paymentsFn({ action: 'email_receipt', id });

/** The words on an open link that can still be fixed (the amounts can't). */
export const wordsOf = (link: PaymentLink) => ({
  client_name: link.client_name, client_email: link.client_email ?? '', client_company: link.client_company ?? '',
  purpose: link.purpose, note: link.note ?? '', due_on: link.due_on ?? '',
});
export type LinkWords = ReturnType<typeof wordsOf>;
export const saveWords = (id: number, f: LinkWords) => rpc('update_payment_link', { p_id: id, p: f as never });

/** Who a link counts towards for commission, and how much (empty amount: the automatic one). */
export const saveCommission = (link: PaymentLink, counts: boolean, owner: string, amount: string) =>
  rpc('set_payment_commission', { p_id: link.id, p_counts: counts, p_owner: (counts ? owner : link.commission_owner) as string, p_amount_usd: amount === '' ? (null as unknown as number) : Number(amount) });

/** Runs one change with its busy state, a toast when it works or fails, and a fresh list after. */
export function useLinkActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast({ title: ok, tone: 'success' });
      await qc.invalidateQueries({ queryKey: ['payment-links'] });
    } catch (e) {
      toast({ title: 'That didn\'t work', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

/* ------------------------------------------------------------ brand tile */
/** How each brand's tile and picker card look in the CRM. */
export const TILE: Record<BrandKey, { colors: string; ring: string; style?: CSSProperties; card: CSSProperties; mark: ReactNode }> = {
  nuuke: {
    colors: 'bg-[#050506] text-white', ring: 'ring-1 ring-white/10',
    style: { backgroundImage: 'radial-gradient(circle at 20% 10%, rgba(255,46,136,.55), transparent 60%), radial-gradient(circle at 90% 90%, rgba(139,92,255,.6), transparent 60%)' },
    card: { backgroundImage: 'radial-gradient(circle at 0% 0%, rgba(255,46,136,.35), transparent 55%), radial-gradient(circle at 100% 100%, rgba(139,92,255,.45), transparent 55%)' },
    mark: 'N',
  },
  marketing: {
    colors: 'bg-[#f3efe8] text-[#111]', ring: 'ring-1 ring-black/10',
    card: { backgroundImage: 'radial-gradient(circle at 100% 0%, #efdedb, transparent 60%)' },
    mark: <span style={{ fontFamily: 'Georgia, serif', fontStyle: 'italic' }}>M</span>,
  },
  storyhouse: {
    colors: 'bg-[#14110e] text-[#c9a45c]', ring: 'ring-1 ring-[#c9a45c]/30',
    style: { backgroundImage: 'radial-gradient(circle at 80% 0%, rgba(201,164,92,.28), transparent 60%)' },
    card: { backgroundImage: 'radial-gradient(circle at 100% 0%, rgba(201,164,92,.35), transparent 55%), radial-gradient(circle at 0% 100%, rgba(107,31,31,.55), transparent 60%)' },
    mark: <span style={{ fontFamily: "'Cormorant Garamond', Georgia, serif", fontStyle: 'italic', fontWeight: 500, fontSize: '1.45em', lineHeight: 1 }}>&amp;</span>,
  },
};

export function BrandTile({ brand, className }: { brand: string; className?: string }) {
  const t = TILE[(brand in TILE ? brand : 'nuuke') as BrandKey];
  return (
    <span className={clsx('grid size-10 shrink-0 place-items-center rounded-[13px] text-[13px] font-black', t.colors, t.ring, className)} style={t.style}>
      {t.mark}
    </span>
  );
}
