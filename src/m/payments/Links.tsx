/**
 * Payments in the phone look (Midnight): the staff side of the client's invoices. A big title with what's waiting,
 * what's overdue and what came in this month, capsules for the classic page's views (plus "Keep or close?", the
 * menu badge's links), the links as cards, overdue first, and a white sheet per link with everything the classic
 * link sheet does. It reads the same list (usePaymentLinks, so the same people see the same links) and every change
 * goes through src/payments/links.tsx, the same calls the classic page makes. "New" opens the keypad (NewLink.tsx).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import clsx from 'clsx';
import {
  AlertTriangle, ArrowUpRight, Check, ChevronRight, CopyPlus, Link2, Mail, PenLine, Plus, RotateCcw, Search, Share, SlidersHorizontal, X,
} from 'lucide-react';
import { useAuth } from '@/app/auth';
import { usePeople, useSettings } from '@/data/common';
import { needsDecision, type PaymentLink, type PaymentLinkRow, type PaymentSetup } from '@/data/payments';
import { copyText } from '@/lib/clipboard';
import { dateTime, day, firstName, usd } from '@/lib/format';
import { BRAND_KEYS, BRANDS, money, payUrl, type BrandKey, type PayItem } from '@/payments/brands';
import {
  BrandTile, closeLink, commissionAmount, emailInvoice, emailReceipt, keepLink, linkMatches, linkNumbers, saveCommission, saveWords, sumBy,
  useLinkActions, wordsOf, type StatusFilter,
} from '@/payments/links';
import { DateField, Picker, Skeleton } from '@/ui/kit';
import { useConfirm } from '@/ui/confirm';
import { useToast } from '@/ui/toast';
import { SectionTitle, FADE_X } from '@/m/ui';
import { MSwitch, PaperSheet } from '@/m/sheet';
import { PaperArea, PaperButton, PaperChips, PaperField, PaperLabel } from '@/m/paper';

type View = StatusFilter | 'decide';
type Tint = readonly [bg: string, ink: string];

const todayISO = () => format(new Date(), 'yyyy-MM-dd');
/** Still open and its due date has gone by (a payment that's clearing is already paid). */
const isOverdue = (l: PaymentLink, today: string) => l.status === 'open' && !!l.due_on && l.due_on < today;
/** "Mon 4 Jan", with the year when it isn't this one. */
const when = (d: string) => {
  const x = parseISO(d);
  return format(x, x.getFullYear() === new Date().getFullYear() ? 'EEE d MMM' : 'EEE d MMM yyyy');
};
const daysSince = (d: string) => Math.floor((Date.now() - new Date(d).getTime()) / 864e5);

/** The status pill, in the soft tints the designs use on black (dark) and on a white card (light). */
function statusOf(l: PaymentLink, today: string): { label: string; dark: Tint; light: Tint } {
  if (isOverdue(l, today)) return { label: 'Overdue', dark: ['#2a1414', '#ff8a82'], light: ['#ffe1de', '#c4271b'] };
  switch (l.status) {
    case 'open': return { label: 'Unpaid', dark: ['#2a1f08', '#ffc46b'], light: ['#fff1d6', '#8a5200'] };
    case 'pending': return { label: 'Clearing', dark: ['#2a1f08', '#ffc46b'], light: ['#fff1d6', '#8a5200'] };
    case 'paid': return { label: 'Paid', dark: ['#0d2a20', '#34d3a0'], light: ['#dcf6ec', '#11785a'] };
    case 'refunded': return { label: 'Refunded', dark: ['#2a1414', '#ff8a82'], light: ['#ffe1de', '#c4271b'] };
    default: return { label: 'Closed', dark: ['#1c1c21', '#9a9aa3'], light: ['#f2f2f5', '#6e6e76'] };
  }
}
/** The extra flags a link can carry, as on the classic rows: a PayPal test, an open dispute, waiting on "keep or close?". */
function flagsOf(l: PaymentLink): { label: string; dark: Tint; light: Tint }[] {
  const out: { label: string; dark: Tint; light: Tint }[] = [];
  if (l.mode === 'sandbox') out.push({ label: 'Test', dark: ['#26262b', '#c9c9d1'], light: ['#f2f2f5', '#45454d'] });
  if (l.disputed) out.push({ label: 'Dispute', dark: ['#2a1414', '#ff8a82'], light: ['#ffe1de', '#c4271b'] });
  if (needsDecision(l)) out.push({ label: 'Keep?', dark: ['#1f1840', '#b9a8ff'], light: ['#efeaff', '#4b2fd6'] });
  return out;
}
function Pill({ label, tint, className }: { label: string; tint: Tint; className?: string }) {
  return <span className={clsx('inline-flex h-[22px] shrink-0 items-center whitespace-nowrap rounded-full px-2 text-[11px] font-extrabold', className)} style={{ background: tint[0], color: tint[1] }}>{label}</span>;
}

/* ===================================================================== the list */
export function MidnightPayments({ links, setup, admin, current, open, onNew, onDuplicate }: {
  links: UseQueryResult<PaymentLinkRow[]>;
  setup: UseQueryResult<PaymentSetup>;
  admin: boolean;
  current: PaymentLinkRow | null;
  open: (id: number | null) => void;
  onNew: () => void;
  onDuplicate: (l: PaymentLink) => void;
}) {
  const { profile } = useAuth();
  const me = profile?.id;
  const rows = links.data ?? [];
  const [view, setView] = useState<View>('all');
  const [who, setWho] = useState<'all' | 'mine'>('all');
  const [brand, setBrand] = useState<'all' | BrandKey>('all');
  const [q, setQ] = useState('');
  const [filtering, setFiltering] = useState(false);
  const today = todayISO();

  const { waiting, paidMonth, decide } = linkNumbers(rows, admin, me);
  const overdueAll = waiting.filter((l) => isOverdue(l, today));
  const decideIds = useMemo(() => new Set(decide.map((l) => l.id)), [decide]);
  const filtered = who !== 'all' || brand !== 'all';
  const shown = useMemo(() => rows.filter((r) => linkMatches(r, { status: view === 'decide' ? 'all' : view, who, brand, q }, me) && (view !== 'decide' || decideIds.has(r.id))),
    [rows, view, who, brand, q, me, decideIds]);
  const countOf = (v: StatusFilter) => rows.filter((r) => linkMatches(r, { status: v, who, brand, q: '' }, me)).length;

  // Overdue first (longest overdue at the top), then the rest still open by due date, then paid newest first, then closed.
  const groups = useMemo(() => {
    const due = (a: PaymentLink, b: PaymentLink) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999') || b.created_at.localeCompare(a.created_at);
    const late = shown.filter((l) => isOverdue(l, today)).sort(due);
    const open = shown.filter((l) => (l.status === 'open' || l.status === 'pending') && !isOverdue(l, today)).sort(due);
    const paid = shown.filter((l) => l.status === 'paid' || l.status === 'refunded').sort((a, b) => (b.paid_at ?? b.created_at).localeCompare(a.paid_at ?? a.created_at));
    const closed = shown.filter((l) => l.status === 'closed').sort((a, b) => (b.closed_at ?? b.updated_at).localeCompare(a.closed_at ?? a.updated_at));
    return [
      { key: 'late', title: 'Overdue', rows: late, right: late.length ? sumBy(late, (r) => Number(r.total)) : '' },
      { key: 'open', title: late.length ? 'Still open' : 'Open', rows: open, right: open.length ? sumBy(open, (r) => Number(r.total)) : '' },
      { key: 'paid', title: 'Paid', rows: paid, right: '' },
      { key: 'closed', title: 'Closed', rows: closed, right: '' },
    ].filter((g) => g.rows.length);
  }, [shown, today]);

  const views: { v: View; label: string; n?: number; alert?: number }[] = [
    { v: 'all', label: 'All' },
    { v: 'open', label: 'Open', n: countOf('open') },
    ...(decide.length || view === 'decide' ? [{ v: 'decide' as const, label: 'Keep or close?', alert: decide.length }] : []),
    { v: 'paid', label: 'Paid', n: countOf('paid') },
    { v: 'closed', label: 'Closed', n: countOf('closed') },
  ];

  // One sentence: each part stays whole, so a small phone breaks the line between them.
  const sub = links.isLoading ? '\u00a0' : links.isError && !rows.length ? 'Couldn\u2019t load just now' : !rows.length ? 'No payment links yet' : (
    <>
      {[`${sumBy(waiting, (r) => Number(r.total))} waiting`, `${overdueAll.length} overdue`, `${sumBy(paidMonth, (r) => Number(r.total) - Number(r.refunded_amount))} paid this month`]
        .map((t, k) => (
          <span key={k}>{k ? ' · ' : ''}<span className={clsx(k === 1 && overdueAll.length > 0 && 'text-[#ff8a82]')}>{t.replace(/ /g, '\u00a0')}</span></span>
        ))}
    </>
  );
  let k = 0;
  const emailReady = !!setup.data?.email;

  return (
    <div className="mx-auto max-w-[640px] pb-6">
      {/* The title with "New" beside it, and the summary under both, so it has the whole width. */}
      <div className="mb-3 mt-1 px-1">
        <div className="flex items-center justify-between gap-3">
          <h1 className="m-display text-[42px] sm:text-[44px]">Payments</h1>
          <button type="button" onClick={onNew} aria-label="New payment link"
            className="m-press flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-white pl-3.5 pr-[18px] text-[15px] font-extrabold text-[#0b0b10]">
            <Plus className="size-[18px]" strokeWidth={2.8} />New
          </button>
        </div>
        <p className="mt-1.5 text-[14px] font-semibold leading-snug text-[#9a9aa3]">{sub}</p>
      </div>

      <SetupNotice admin={admin} setup={setup.data} failed={setup.isError} />

      {/* The views and the search only once there's a list to look through. */}
      {(links.isLoading || rows.length > 0) && (
        <>
          <div role="tablist" aria-label="Show" className={clsx('no-scrollbar relative -mx-4 -my-1 flex gap-1.5 overflow-x-auto py-1 pl-4 pr-6 sm:mx-0 sm:pl-0 sm:pr-0', FADE_X)}>
            {views.map((o) => {
              const on = o.v === view;
              return (
                <button key={o.v} type="button" role="tab" aria-selected={on} onClick={() => setView(o.v)}
                  className={clsx("m-press relative flex h-[38px] flex-none items-center gap-1.5 rounded-full px-3.5 text-[14px] font-bold after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-['']",
                    on ? 'bg-white text-[#0b0b10]' : 'bg-[#121215] text-white')}>
                  {o.label}
                  {o.n != null && !links.isLoading && <span className="text-[12px] opacity-60">{o.n}</span>}
                  {!!o.alert && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#ff453a] px-[5px] text-[11px] font-extrabold text-white">{o.alert}</span>}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-[#121215] pl-4 pr-1.5 focus-within:ring-2 focus-within:ring-iris">
              <Search className="size-[18px] shrink-0 text-[#9a9aa3]" strokeWidth={2.2} aria-hidden />
              <span className="sr-only">Search payment links</span>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client, invoice or what it's for" enterKeyHint="search"
                autoComplete="off" autoCorrect="off" spellCheck={false}
                className="h-full min-w-0 flex-1 bg-transparent text-[16px] font-semibold text-white outline-none placeholder:font-medium placeholder:text-[#8a8a93] [&::-webkit-search-cancel-button]:hidden" />
              {q && (
                <button type="button" aria-label="Clear search" onClick={() => setQ('')} className="m-press grid size-8 shrink-0 place-items-center rounded-full bg-[#2a2a30]">
                  <X className="size-3.5" strokeWidth={3} />
                </button>
              )}
            </label>
            <span className="relative">
              <button type="button" aria-label="Filter by company or person" title="Filter" onClick={() => setFiltering(true)} aria-haspopup="dialog"
                className="m-press grid size-11 shrink-0 place-items-center rounded-full bg-[#121215]"><SlidersHorizontal className="size-[18px]" strokeWidth={2.2} /></button>
              {filtered && <span aria-hidden className="pointer-events-none absolute right-0.5 top-0.5 size-2.5 rounded-full bg-iris ring-2 ring-black" />}
            </span>
          </div>
        </>
      )}

      {links.isLoading ? (
        <div className="mt-4 grid gap-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[78px] rounded-[22px]" />)}</div>
      ) : links.isError ? (
        <Notice icon={<AlertTriangle className="size-[18px] text-[#ff9f0a]" />} title="Your payment links didn't load" body={(links.error as Error)?.message || 'Check the connection and try again.'}
          action={{ label: links.isFetching ? 'Trying\u2026' : 'Try again', onClick: () => void links.refetch() }} />
      ) : !rows.length ? (
        <Notice icon={<Link2 className="size-[18px]" />} title="No payment links yet" body="Make your first link: pick the company, type the amount and who's paying."
          action={{ label: 'New payment link', onClick: onNew }} />
      ) : !shown.length ? (
        view === 'decide' && !q && !filtered
          ? <Notice icon={<Check className="size-[18px] text-mint" />} title="Nothing to decide" body="Every link is paid, kept open or closed." action={{ label: 'Show all', onClick: () => setView('all') }} />
          : <Notice icon={<Search className="size-[18px]" />} title="Nothing matches" body="Try another view, filter or search."
            action={q || filtered ? { label: 'Clear search and filters', onClick: () => { setQ(''); setWho('all'); setBrand('all'); } } : undefined} />
      ) : view === 'decide' ? (
        <>
          <p className="mx-1 mb-2.5 mt-4 text-[14px] text-[#9a9aa3]">Unpaid for 10 days or more. Keep each one open, or close it so it can&rsquo;t be paid.</p>
          <div className="grid gap-2">{shown.map((l) => <DecideCard key={l.id} link={l} k={k++} onOpen={() => open(l.id)} />)}</div>
        </>
      ) : (
        groups.map((g) => (
          <section key={g.key} aria-label={g.title}>
            <SectionTitle right={g.right}>{g.title}<span className="ml-1.5 text-[13px] font-bold text-[#6e6e76]">{g.rows.length}</span></SectionTitle>
            <div className="grid gap-2">{g.rows.map((l) => <Row key={l.id} link={l} k={k++} admin={admin} today={today} onOpen={() => open(l.id)} />)}</div>
          </section>
        ))
      )}

      {!links.isLoading && rows.length > 0 && (
        <div className="mt-6 flex items-center gap-3 rounded-[22px] bg-[#121215] px-4 py-3.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#1f1840] text-[#b9a8ff]"><Check className="size-[18px]" strokeWidth={2.6} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-bold text-[#9a9aa3]">{admin ? 'Counted for commission' : 'My paid links'}</span>
            <span className="block text-[12px] text-[#6e6e76]">{admin ? 'Paid this month, in USD before tax' : 'All time, real payments only'}</span>
          </span>
          <span className="m-display tabular shrink-0 text-[24px] tracking-[-0.035em]">
            {admin ? usd(paidMonth.filter((r) => r.deal_id).reduce((s, r) => s + commissionAmount(r), 0)) : rows.filter((r) => r.status === 'paid' && r.mode !== 'sandbox').length}
          </span>
        </div>
      )}

      <FilterSheet open={filtering} onClose={() => setFiltering(false)} admin={admin} who={who} setWho={setWho} brand={brand} setBrand={setBrand}
        count={rows.filter((r) => linkMatches(r, { status: view === 'decide' ? 'all' : view, who, brand, q }, me) && (view !== 'decide' || decideIds.has(r.id))).length} />
      <LinkSheet link={current} admin={admin} emailReady={emailReady} onClose={() => open(null)} onDuplicate={onDuplicate} />
    </div>
  );
}

/** What PayPal's set-up means for the links, as the classic page's banners say it. */
function SetupNotice({ admin, setup, failed }: { admin: boolean; setup?: PaymentSetup; failed: boolean }) {
  const notes: { warn?: boolean; title: string; body: string }[] = [];
  if (failed) notes.push({ warn: true, title: 'The payment server didn\u2019t answer.', body: 'Links can still be made; check again in a minute.' });
  else if (setup) {
    const keys = setup.mode === 'live' ? setup.live : setup.sandbox;
    if (!keys) notes.push({ warn: true, title: 'PayPal isn\u2019t connected yet.', body: `You can make and share links now; clients will be able to pay as soon as ${admin ? 'the PayPal keys are added in Netlify (see the setup guide)' : 'an admin connects PayPal'}.` });
    else {
      if (setup.mode !== 'live') notes.push({ title: 'Test mode.', body: 'Payments use PayPal\u2019s sandbox, so no real money moves and nothing counts for commission.' });
      if (admin && !setup.email) notes.push({ title: 'Email isn\u2019t set up.', body: 'Emailing invoices and receipts from billing@ needs the email key in Netlify. Until then, copy the link and send it yourself.' });
    }
  }
  if (!notes.length) return null;
  return (
    <div className="mb-3 grid gap-2">
      {notes.map((n) => (
        <div key={n.title} role="status" className="flex items-start gap-3 rounded-[20px] bg-[#121215] px-4 py-3 text-[13px] leading-snug text-[#c9c9d1]">
          <AlertTriangle className={clsx('mt-px size-4 shrink-0', n.warn ? 'text-[#ff9f0a]' : 'text-[#9a9aa3]')} strokeWidth={2.4} />
          <p><b className="font-bold text-white">{n.title}</b> {n.body}</p>
        </div>
      ))}
    </div>
  );
}

function Notice({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="m-rise mt-4 rounded-[22px] bg-[#121215] p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#1c1c21]">{icon}</span>
        <span className="min-w-0"><span className="block font-extrabold">{title}</span><span className="block text-[13px] text-[#9a9aa3]">{body}</span></span>
      </div>
      {action && <button type="button" onClick={action.onClick} className="m-press mt-3.5 h-11 rounded-full bg-white px-5 text-[15px] font-extrabold text-[#0b0b10]">{action.label}</button>}
    </div>
  );
}

/** One link: overdue ones are white (they need someone now), the rest raised black. */
function Row({ link: l, k, admin, today, onOpen }: { link: PaymentLinkRow; k: number; admin: boolean; today: string; onOpen: () => void }) {
  const late = isOverdue(l, today);
  const s = statusOf(l, today);
  const flags = flagsOf(l);
  const date = l.status === 'paid' || l.status === 'refunded' ? (l.paid_at ? `Paid ${when(l.paid_at)}` : 'Paid')
    : l.status === 'closed' ? `Closed ${when(l.closed_at ?? l.updated_at)}`
      : l.due_on ? `${late ? 'Was due' : 'Due'} ${when(l.due_on)}` : `Made ${when(l.created_at)}`;
  const grey = late ? 'text-[#6e6e76]' : 'text-[#9a9aa3]';
  return (
    <button type="button" onClick={onOpen} style={{ animationDelay: `${0.04 * Math.min(k, 10)}s` }}
      className={clsx('m-rise m-press flex w-full items-center gap-3 rounded-[22px] py-3.5 pl-3.5 pr-4 text-left [--press:0.98]', late ? 'bg-white text-[#0b0b10]' : 'bg-[#121215]')}>
      <BrandTile brand={l.brand} className="size-[42px] rounded-[14px] text-[14px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-extrabold leading-snug">{l.client_name}</span>
        <span className={clsx('block truncate text-[13px] leading-snug', grey)}>{l.number} · {l.purpose}</span>
        <span className={clsx('block truncate text-[13px] leading-snug', late ? 'font-bold text-[#c4271b]' : grey)}>
          {date}{admin && l.maker ? ` · ${firstName(l.maker.full_name)}` : ''}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className="font-extrabold tabular-nums">{money(l.currency, l.total)}</span>
        <span className="flex gap-1">
          {flags.slice(0, 1).map((f) => <Pill key={f.label} label={f.label} tint={late ? f.light : f.dark} />)}
          <Pill label={s.label} tint={late ? s.light : s.dark} />
        </span>
      </span>
    </button>
  );
}

/** A link waiting on "keep or close?": the classic page's row with its two buttons, as a white card. */
function DecideCard({ link: l, k, onOpen }: { link: PaymentLinkRow; k: number; onOpen: () => void }) {
  const { busy, run } = useLinkActions();
  const confirm = useConfirm();
  const close = async () => {
    if (!await confirm({ title: `Close ${l.number}?`, body: `${l.client_name} won\u2019t be able to pay it. You can reopen it later.`, confirm: 'Close link', danger: true })) return;
    await run('close', () => closeLink(l.id), 'Link closed');
  };
  return (
    <div className="m-rise rounded-[24px] bg-white p-3.5 text-[#0b0b10]" style={{ animationDelay: `${0.04 * Math.min(k, 10)}s` }}>
      <button type="button" onClick={onOpen} className="m-press flex w-full items-center gap-3 text-left [--press:0.98]">
        <BrandTile brand={l.brand} className="size-[42px] rounded-[14px] text-[14px]" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-extrabold leading-snug">{l.client_name}</span>
          <span className="line-clamp-2 block text-[13px] leading-snug text-[#6e6e76]">{l.number} · unpaid for {daysSince(l.created_at)}&nbsp;days</span>
        </span>
        <span className="shrink-0 font-extrabold tabular-nums">{money(l.currency, l.total)}</span>
      </button>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" disabled={!!busy} onClick={() => void run('keep', () => keepLink(l.id), 'Kept open. We\'ll ask again in 10 days.')}
          className="m-press h-11 rounded-full bg-[#0b0b10] text-[15px] font-bold text-white disabled:opacity-50">{busy === 'keep' ? 'Keeping\u2026' : 'Keep open'}</button>
        <button type="button" disabled={!!busy} onClick={() => void close()}
          className="m-press h-11 rounded-full bg-[#f2f2f5] text-[15px] font-bold disabled:opacity-50">{busy === 'close' ? 'Closing\u2026' : 'Close it'}</button>
      </div>
    </div>
  );
}

/** Whose links and which company: the classic page's "Everyone / Mine" (admins) and brand chips. */
function FilterSheet({ open, onClose, admin, who, setWho, brand, setBrand, count }: {
  open: boolean; onClose: () => void; admin: boolean; who: 'all' | 'mine'; setWho: (v: 'all' | 'mine') => void;
  brand: 'all' | BrandKey; setBrand: (v: 'all' | BrandKey) => void; count: number;
}) {
  const on = who !== 'all' || brand !== 'all';
  return (
    <PaperSheet open={open} onClose={onClose} label="Filter payment links"
      footer={(
        <div className="flex gap-2">
          {on && <button type="button" onClick={() => { setWho('all'); setBrand('all'); }} className="m-press h-14 shrink-0 rounded-[28px] bg-[#f2f2f5] px-5 text-[15px] font-bold">Clear</button>}
          <PaperButton onClick={onClose}>{count ? `Show ${count} link${count === 1 ? '' : 's'}` : 'Nothing matches'}</PaperButton>
        </div>
      )}>
      <h2 className="m-display text-[28px] tracking-[-0.035em]">Filter</h2>
      <p className="mt-1 text-[14px] text-[#6e6e76]">{admin ? 'Whose links, and which company they\u2019re from.' : 'Which company the links are from.'}</p>
      {admin && (
        <>
          <PaperLabel>Whose links</PaperLabel>
          <PaperChips label="Whose links" options={[{ v: 'all', label: 'Everyone' }, { v: 'mine', label: 'Mine' }]} isOn={(v) => who === v} onToggle={(v) => setWho(v as 'all' | 'mine')} />
        </>
      )}
      <PaperLabel>Company</PaperLabel>
      <PaperChips<'all' | BrandKey> label="Company" options={[{ v: 'all', label: 'All' }, ...BRAND_KEYS.map((b) => ({ v: b, label: BRANDS[b].name }))]}
        isOn={(v) => brand === v} onToggle={setBrand} />
    </PaperSheet>
  );
}

/* ================================================================ one link, white sheet */
type Sub = 'email' | 'edit' | null;

function LinkSheet({ link, admin, emailReady, onClose, onDuplicate }: {
  link: PaymentLinkRow | null; admin: boolean; emailReady: boolean; onClose: () => void; onDuplicate: (l: PaymentLink) => void;
}) {
  const [sub, setSub] = useState<Sub>(null);
  // Closes the sheet and anything open over it; Escape and a tap outside only close the top one.
  const closeAll = () => { setSub(null); onClose(); };
  return (
    <>
      <PaperSheet open={!!link} onClose={sub ? () => {} : closeAll} label={link ? `Payment link ${link.number}` : 'Payment link'}>
        {link && <LinkDetail key={link.id} link={link} admin={admin} emailReady={emailReady} onSub={setSub} onDuplicate={() => { setSub(null); onDuplicate(link); }} />}
      </PaperSheet>
      {link && <EmailSheet key={`mail-${link.id}`} open={sub === 'email'} link={link} emailReady={emailReady} onClose={() => setSub(null)} />}
      {link && <EditSheet key={`edit-${link.id}`} open={sub === 'edit'} link={link} onClose={() => setSub(null)} />}
    </>
  );
}

/** "$1,500" big with ".00" smaller and grey; long amounts step down so they fit a small phone. */
function BigAmount({ text }: { text: string }) {
  const m = /^(.*?)([.,]\d{2})(\D*)$/.exec(text);
  const main = m ? m[1] : text;
  const size = main.length <= 7 ? 56 : main.length <= 9 ? 48 : 40;
  return (
    <h2 className="m-display mt-1.5 tabular-nums" style={{ fontSize: size, letterSpacing: '-0.055em', lineHeight: 1 }}>
      {main}{m && <span className="text-[#9a9aa3]" style={{ fontSize: Math.round(size * 0.47) }}>{m[2]}{m[3]}</span>}
    </h2>
  );
}

function LinkDetail({ link, admin, emailReady, onSub, onDuplicate }: {
  link: PaymentLinkRow; admin: boolean; emailReady: boolean; onSub: (s: Sub) => void; onDuplicate: () => void;
}) {
  const { profile } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { busy, run } = useLinkActions();
  const [copied, setCopied] = useState(false);
  const today = todayISO();
  const mine = link.created_by === profile?.id;
  const canAct = mine || admin;
  const s = statusOf(link, today);
  const flags = flagsOf(link);
  const brand = BRANDS[link.brand as BrandKey] ?? BRANDS.nuuke;
  const url = payUrl(link.brand as BrandKey, link.code);
  const items = (link.items as unknown as PayItem[] | null) ?? [];
  const late = isOverdue(link, today);
  const open = link.status === 'open';
  const paid = link.status === 'paid';

  const copy = async () => {
    try {
      await copyText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      toast({ title: 'Link copied', tone: 'success', duration: 1800 });
    } catch {
      toast({ title: 'Copy it from the box', tone: 'info' });
    }
  };
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: `${brand.name} · ${link.number}`, text: link.purpose, url }); return; }
      catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    await copy();
  };
  const close = async (ok: string) => {
    if (!await confirm({ title: `Close ${link.number}?`, body: `${link.client_name} won\u2019t be able to pay it. You can reopen it later.`, confirm: 'Close link', danger: true })) return;
    await run('close', () => closeLink(link.id), ok);
  };

  const dates = [
    link.due_on && (open || link.status === 'pending') ? `${late ? 'Was due' : 'Due'} ${when(link.due_on)}` : null,
    link.paid_at ? `Paid ${when(link.paid_at)}` : null,
    link.closed_at && link.status === 'closed' ? `Closed ${when(link.closed_at)}` : null,
    `Made ${when(link.created_at)}${link.maker ? ` by ${link.maker.full_name}` : ''}`,
  ].filter((x): x is string => !!x);

  const actions: { key: string; icon: ReactNode; label: string; sub?: string; onClick?: () => void; href?: string; danger?: boolean; disabled?: boolean; busy?: boolean }[] = [
    { key: 'share', icon: <Share className="size-[18px]" />, label: 'Share with the client', onClick: () => void share() },
    { key: 'open', icon: <ArrowUpRight className="size-[18px]" />, label: 'Open as the client sees it', href: url },
    ...(open ? [{ key: 'email', icon: <Mail className="size-[18px]" />, label: link.emailed_at ? 'Email it again' : 'Email the invoice',
      sub: link.emailed_at ? `Last emailed ${dateTime(link.emailed_at)}` : `From ${brand.sender}`, onClick: () => onSub('email') }] : []),
    ...(paid && canAct ? [{ key: 'receipt', icon: <Mail className="size-[18px]" />, label: 'Email the receipt', disabled: !emailReady, busy: busy === 'receipt',
      sub: emailReady ? `From ${brand.sender}` : 'Switches on once email is set up', onClick: () => void run('receipt', () => emailReceipt(link.id), 'Receipt sent') }] : []),
    ...(open && canAct ? [{ key: 'edit', icon: <PenLine className="size-[18px]" />, label: 'Fix the client\u2019s details or note', onClick: () => onSub('edit') }] : []),
    ...(canAct ? [{ key: 'dup', icon: <CopyPlus className="size-[18px]" />, label: 'Duplicate', sub: 'A new link with the same lines', onClick: onDuplicate }] : []),
    ...(link.status === 'closed' && canAct ? [{ key: 'reopen', icon: <RotateCcw className="size-[18px]" />, label: 'Reopen', sub: 'The client can pay it again', busy: busy === 'keep',
      onClick: () => void run('keep', () => keepLink(link.id), 'Link reopened') }] : []),
    ...(open && canAct ? [{ key: 'close', icon: <X className="size-[18px]" />, label: 'Close link', sub: 'The client can no longer pay it', danger: true, busy: busy === 'close',
      onClick: () => void close('Link closed: the client can no longer pay it') }] : []),
  ];

  return (
    <div className="pb-1 pt-1">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[13px] font-bold text-[#6e6e76]">{brand.name} · {link.number}</p>
        {flags.map((f) => <Pill key={f.label} label={f.label} tint={f.light} />)}
        <Pill label={s.label} tint={s.light} />
      </div>
      <BigAmount text={money(link.currency, link.total)} />
      <p className="mt-1.5 text-[16px] font-bold leading-snug">{link.purpose}</p>
      <p className="mt-0.5 text-[14px] leading-snug text-[#45454d]">
        For {link.client_name}{link.client_company ? ` · ${link.client_company}` : ''}
        {link.client_email && <span className="block truncate text-[#6e6e76]">{link.client_email}</span>}
      </p>
      <p className={clsx('mt-1.5 text-[13px] font-semibold', late ? 'text-[#c4271b]' : 'text-[#6e6e76]')}>{dates.join(' · ')}</p>

      {needsDecision(link) && canAct && (
        <div className="mt-4 rounded-[20px] bg-[#fff4e0] p-3.5 text-[#5c3a00]">
          <p className="flex items-center gap-2 text-[14px] font-bold"><AlertTriangle className="size-4 shrink-0 text-[#b86e00]" strokeWidth={2.4} />Still unpaid. Keep it open, or close it?</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" disabled={!!busy} onClick={() => void run('keep', () => keepLink(link.id), 'Kept open')}
              className="m-press h-11 rounded-full bg-[#0b0b10] text-[15px] font-bold text-white disabled:opacity-50">{busy === 'keep' ? 'Keeping\u2026' : 'Keep open'}</button>
            <button type="button" disabled={!!busy} onClick={() => void close('Link closed')}
              className="m-press h-11 rounded-full bg-white text-[15px] font-bold text-[#0b0b10] disabled:opacity-50">{busy === 'close' ? 'Closing\u2026' : 'Close it'}</button>
          </div>
        </div>
      )}

      <div className="mt-4 flex items-center gap-2 rounded-[20px] bg-[#f4f4f7] py-2 pl-4 pr-2">
        <span className="min-w-0 flex-1 select-all truncate text-[14px] font-bold">{url.replace(/^https?:\/\//, '')}</span>
        <button type="button" onClick={() => void copy()} className="m-press h-10 shrink-0 rounded-full bg-[#0b0b10] px-4 text-[14px] font-bold text-white">{copied ? 'Copied' : 'Copy'}</button>
      </div>

      <ul className="mt-2 overflow-hidden rounded-[20px] bg-[#f4f4f7]">
        {actions.map((a, i) => {
          const inner = (
            <>
              <span className={clsx('grid size-9 shrink-0 place-items-center rounded-full bg-white', a.danger ? 'text-[#d92d20]' : 'text-[#0b0b10]')}>{a.icon}</span>
              <span className="min-w-0 flex-1">
                <span className={clsx('block text-[15px] font-bold', a.danger && 'text-[#d92d20]')}>{a.busy ? 'Working\u2026' : a.label}</span>
                {a.sub && <span className="block truncate text-[12px] text-[#6e6e76]">{a.sub}</span>}
              </span>
              {a.href ? <ArrowUpRight className="size-4 shrink-0 text-[#9a9aa3]" /> : <ChevronRight className="size-4 shrink-0 text-[#9a9aa3]" />}
            </>
          );
          const cls = 'm-press flex min-h-[56px] w-full items-center gap-3 px-3.5 py-2 text-left [--press:0.98] disabled:opacity-45';
          return (
            <li key={a.key} className={clsx(i > 0 && 'border-t border-[#e4e4ea]')}>
              {a.href
                ? <a href={a.href} target="_blank" rel="noreferrer" className={cls}>{inner}</a>
                : <button type="button" onClick={a.onClick} disabled={a.disabled || !!busy} className={cls}>{inner}</button>}
            </li>
          );
        })}
      </ul>

      <PaperLabel>What it&rsquo;s for</PaperLabel>
      <div className="rounded-[20px] bg-[#f4f4f7] p-4">
        {items.map((x, i) => (
          <div key={i} className="flex items-baseline justify-between gap-3 py-1 text-[14px]">
            <span className="min-w-0">{x.description}{Number(x.quantity) !== 1 && <span className="text-[#6e6e76]"> × {x.quantity}</span>}</span>
            <span className="shrink-0 tabular-nums">{money(link.currency, Number(x.quantity) * Number(x.unit_price))}</span>
          </div>
        ))}
        <div className="mt-2 border-t border-[#e4e4ea] pt-2 text-[14px] text-[#6e6e76]">
          <Line label="Subtotal" value={money(link.currency, link.subtotal)} />
          {Number(link.discount) > 0 && <Line label="Discount" value={`−${money(link.currency, link.discount)}`} />}
          {Number(link.tax_amount) > 0 && <Line label={`${link.tax_label} (${Number(link.tax_rate)}%)`} value={money(link.currency, link.tax_amount)} />}
          <div className="flex justify-between gap-3 py-0.5 text-[17px] font-extrabold text-[#0b0b10]"><span>Client pays</span><span className="tabular-nums">{money(link.currency, link.total)}</span></div>
          {Number(link.refunded_amount) > 0 && <Line label="Refunded" value={money(link.currency, link.refunded_amount)} />}
        </div>
        {link.note && <p className="mt-2 border-t border-[#e4e4ea] pt-2 text-[13px] text-[#45454d]"><b className="font-bold">Note to the client:</b> {link.note}</p>}
      </div>

      <PaperLabel>History</PaperLabel>
      <ol className="grid gap-2.5 rounded-[20px] bg-[#f4f4f7] p-4 text-[14px] leading-snug">
        <Step on>Made by {link.maker?.full_name ?? 'someone who has left'} · {dateTime(link.created_at)}</Step>
        {link.emailed_at && <Step on>Emailed to the client · {dateTime(link.emailed_at)}</Step>}
        {link.asked_at && <Step on warn>Asked &ldquo;keep or close?&rdquo; · {dateTime(link.asked_at)}</Step>}
        {link.kept_at && <Step on>Kept open · {dateTime(link.kept_at)}</Step>}
        {link.closed_at && <Step on>Closed · {dateTime(link.closed_at)}</Step>}
        {link.status === 'pending' && <Step on warn>Paid; PayPal is still clearing it</Step>}
        {link.paid_at && (
          <Step on good>
            Paid {money(link.currency, link.paid_amount ?? link.total)}{link.payer_name ? ` by ${link.payer_name}` : ''} · {dateTime(link.paid_at)}
            {admin && link.paypal_fee != null && <span className="text-[#6e6e76]"> · PayPal fee {money(link.currency, link.paypal_fee)}, you get {money(link.currency, link.net_amount)}</span>}
          </Step>
        )}
        {link.paypal_capture_id && (
          <Step on>
            PayPal reference <span className="break-all font-mono text-[13px]">{link.paypal_capture_id}</span>
            <button type="button" className="ml-2 font-bold text-[#4b2fd6]"
              onClick={() => { void copyText(link.paypal_capture_id!).then(() => toast({ title: 'Copied', tone: 'success' })); }}>Copy</button>
          </Step>
        )}
        {(link.refunds as { amount: number; at: string; reason?: string }[] | null)?.map((r, i) => (
          <Step key={i} on bad>Refunded {money(link.currency, r.amount)} · {dateTime(r.at)}{r.reason ? ` · ${r.reason}` : ''}</Step>
        ))}
        {open && <Step>Next &ldquo;keep or close?&rdquo; check {day(link.next_check_at)}</Step>}
      </ol>

      <Commission key={`comm-${link.id}`} link={link} admin={admin} />
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3 py-0.5"><span>{label}</span><span className="tabular-nums">{value}</span></div>;
}

function Step({ children, on, good, warn, bad }: { children: ReactNode; on?: boolean; good?: boolean; warn?: boolean; bad?: boolean }) {
  return (
    <li className="flex gap-3">
      <span className={clsx('mt-[7px] size-2 shrink-0 rounded-full', good ? 'bg-[#1a8f66]' : bad ? 'bg-[#d92d20]' : warn ? 'bg-[#b86e00]' : on ? 'bg-iris' : 'bg-[#c9c9d1]')} />
      <span className={clsx('min-w-0', !on && 'text-[#6e6e76]')}>{children}</span>
    </li>
  );
}

/** Who the link counts for. Admins set it here, as on the classic page, with the same call. */
function Commission({ link, admin }: { link: PaymentLinkRow; admin: boolean }) {
  const people = usePeople();
  const settings = useSettings();
  const { busy, run } = useLinkActions();
  const fx = link.currency === 'GBP' ? Number(link.commission_fx ?? settings.data?.gbp_to_usd ?? 1.27) : 1;
  const auto = Math.round((Number(link.subtotal) - Number(link.discount)) * fx * 100) / 100;
  const [counts, setCounts] = useState(link.counts_for_commission);
  const [owner, setOwner] = useState(link.commission_owner ?? '');
  const [amount, setAmount] = useState(link.commission_usd != null ? String(link.commission_usd) : '');
  const amountNow = link.commission_usd != null ? Number(link.commission_usd) : auto;
  const changed = counts !== link.counts_for_commission || owner !== (link.commission_owner ?? '') || amount !== (link.commission_usd != null ? String(link.commission_usd) : '');

  const summary = link.mode === 'sandbox'
    ? 'Test payment: never counts for commission.'
    : !link.counts_for_commission || !link.commission_owner
      ? 'Doesn\'t count for commission.'
      : `${link.status === 'paid' ? 'Counts' : 'Will count'} for ${link.owner?.full_name ?? 'them'} as ${usd(amountNow)}${link.currency === 'GBP' ? ` (at $${fx} per £1)` : ''}, before tax.`;

  return (
    <>
      <PaperLabel right={link.deal_id ? <span className="rounded-full bg-[#dcf6ec] px-2 py-0.5 text-[11px] font-extrabold text-[#11785a]">Won deal #{link.deal_id}</span> : undefined}>Commission</PaperLabel>
      <p className="rounded-[20px] bg-[#f4f4f7] p-4 text-[14px] leading-snug">{summary}</p>
      {admin && link.mode !== 'sandbox' && (
        <div className="mt-2 grid gap-2">
          <MSwitch paper on={counts} onChange={setCounts} label="Counts for commission" />
          {counts && (
            <>
              <Picker
                label="Credit goes to"
                value={owner || null}
                onChange={setOwner}
                placeholder="Choose someone"
                options={(people.data ?? []).filter((p) => p.role !== 'client' && p.is_active).map((p) => ({ value: p.id, label: p.full_name, hint: p.role }))}
              />
              <PaperField label="Amount (USD)" hint={`automatic: ${usd(auto)}`} inputMode="decimal" placeholder={String(auto)} value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
            </>
          )}
          <button type="button" disabled={!changed || (counts && !owner) || !!busy}
            onClick={() => void run('comm', () => saveCommission(link, counts, owner, amount), 'Commission updated')}
            className="m-press mt-1 h-12 rounded-full bg-[#0b0b10] text-[15px] font-bold text-white disabled:bg-[#e4e4ea] disabled:text-[#9a9aa3]">
            {busy === 'comm' ? 'Saving\u2026' : 'Save commission'}
          </button>
        </div>
      )}
    </>
  );
}

/** Email the invoice from the company's address: the classic share box's "Send", on its own white sheet. */
function EmailSheet({ open, link, emailReady, onClose }: { open: boolean; link: PaymentLink; emailReady: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const brand = BRANDS[link.brand as BrandKey] ?? BRANDS.nuuke;
  const [to, setTo] = useState(link.client_email ?? '');
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    try {
      const out = await emailInvoice(link.id, to);
      toast({ title: `Invoice emailed to ${out.to}`, body: `Sent from ${out.from}`, tone: 'success' });
      onClose();
      await qc.invalidateQueries({ queryKey: ['payment-links'] });
    } catch (e) {
      toast({ title: 'Email not sent', body: (e as Error).message, tone: 'danger' });
    } finally {
      setSending(false);
    }
  };
  return (
    <PaperSheet open={open} onClose={onClose} label="Email the invoice" z={86}
      footer={<PaperButton disabled={!emailReady || !to.trim() || sending} onClick={() => void send()}>{sending ? 'Sending\u2026' : link.emailed_at ? 'Send again' : 'Send'}</PaperButton>}>
      <h2 className="m-display text-[28px] tracking-[-0.035em]">Email the invoice</h2>
      <p className="mb-3 mt-1 text-[14px] text-[#6e6e76]">It goes from {brand.sender}, with the link to pay {link.number}.</p>
      <PaperField label="To" type="email" inputMode="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@company.com" autoComplete="off" />
      {!emailReady && <p className="mt-2.5 text-[13px] text-[#6e6e76]">Sending from our address switches on once email is set up. For now, copy the link.</p>}
      {link.emailed_at && <p className="mt-2.5 text-[13px] text-[#6e6e76]">Last emailed {dateTime(link.emailed_at)}.</p>}
    </PaperSheet>
  );
}

/** Fix the words on an open link (the amounts stay): the classic sheet's form, with the same save. */
function EditSheet({ open, link, onClose }: { open: boolean; link: PaymentLink; onClose: () => void }) {
  const { busy, run } = useLinkActions();
  const [f, setF] = useState(() => wordsOf(link));
  // Each time it opens it starts from the link as it is now, as the classic form does.
  useEffect(() => { if (open) setF(wordsOf(link)); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <PaperSheet open={open} onClose={onClose} label="Fix the details" z={86}
      footer={<PaperButton disabled={!!busy} onClick={() => void run('save', async () => { await saveWords(link.id, f); onClose(); }, 'Saved')}>{busy === 'save' ? 'Saving\u2026' : 'Save'}</PaperButton>}>
      <h2 className="m-display text-[28px] tracking-[-0.035em]">Fix the details</h2>
      <p className="mb-3 mt-1 text-[14px] text-[#6e6e76]">The amounts stay as they are. To change them, close this link and duplicate it.</p>
      <div className="grid gap-2">
        <PaperField label="Client name" value={f.client_name} onChange={set('client_name')} autoComplete="off" />
        <PaperField label="Client email" type="email" inputMode="email" value={f.client_email} onChange={set('client_email')} autoComplete="off" />
        <PaperField label="Client's business" value={f.client_company} onChange={set('client_company')} autoComplete="off" />
        <DateField variant="paper" clearable label="Due date" hint="optional" value={f.due_on} onChange={set('due_on')} />
        <PaperField label="What it's for" value={f.purpose} onChange={set('purpose')} maxLength={200} />
        <PaperArea label="Note to the client" rows={2} value={f.note} onChange={set('note')} />
      </div>
    </PaperSheet>
  );
}
