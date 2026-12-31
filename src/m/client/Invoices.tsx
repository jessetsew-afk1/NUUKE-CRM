/**
 * The client's invoices: what's due first, then what's paid. In the phone look an invoice opens full screen
 * (?invoice=<id>, board C7) and paying comes back to ?paid=<number> for the "Paid." moment. The classic look
 * keeps the white sheet with its lines and totals, and "Pay" goes to the secure PayPal page for it.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import clsx from 'clsx';
import { ArrowUpRight, Receipt } from 'lucide-react';
import { invoiceItems, isDue, useMyInvoices, type Invoice } from '@/data/invoices';
import { BRANDS, money, payUrl, type BrandKey } from '@/payments/brands';
import { Skeleton } from '@/ui/kit';
import { BigTitle, SectionTitle } from '@/m/ui';
import { BackButton, Layer, PaperSheet } from '@/m/sheet';
import { useLook } from '@/m/look';
import { useProjects } from '@/data/projects';
import { InvoicePage, PaidReturn } from './InvoicePage';

const day = (d: string) => format(parseISO(d), 'EEE d MMM yyyy');
const brandName = (b: string) => BRANDS[b as BrandKey]?.name ?? 'NUUKE';
const overdue = (i: Invoice) => isDue(i) && !!i.due_on && i.due_on < format(new Date(), 'yyyy-MM-dd');

function statusOf(i: Invoice): { label: string; bg: string; ink: string } {
  if (overdue(i)) return { label: 'Overdue', bg: '#ffe1de', ink: '#c4271b' };
  if (isDue(i)) return { label: 'To pay', bg: '#efeaff', ink: '#4b2fd6' };
  if (i.status === 'pending') return { label: 'Clearing', bg: '#3a2a0a', ink: '#ffcf6b' };
  if (i.status === 'refunded') return { label: 'Refunded', bg: '#2a1414', ink: '#ff8a82' };
  return { label: 'Paid', bg: '#0d2a20', ink: '#34d3a0' };
}

export default function ClientInvoices() {
  const navigate = useNavigate();
  const invoices = useMyInvoices();
  const { midnight } = useLook();
  const [params, setParams] = useSearchParams();
  const projects = useProjects();
  const [open, setOpen] = useState<Invoice | null>(null);
  const all = invoices.data ?? [];
  // The phone look: one invoice full screen, or the way back from paying.
  const pageId = midnight ? params.get('invoice') : null;
  const paidKey = midnight ? params.get('paid') : null;
  const page = pageId ? all.find((i) => String(i.id) === pageId || i.number === pageId) : undefined;
  const lastPage = useRef<Invoice | undefined>(undefined);
  if (page) lastPage.current = page;
  const clientOf = (i: Invoice) => projects.data?.find((p) => p.id === i.project_id)?.client_name ?? null;
  const openRow = (i: Invoice) => (midnight ? setParams({ invoice: String(i.id) }) : setOpen(i));
  const closePage = () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : setParams({}, { replace: true }));
  // Paid while it was open (it came back from the pay page another way): play the moment.
  const seen = useRef<{ id: number; status: string } | null>(null);
  useEffect(() => {
    if (!page) { seen.current = null; return; }
    if (seen.current?.id === page.id && seen.current.status === 'open' && page.status === 'paid') setParams({ paid: page.number }, { replace: true });
    seen.current = { id: page.id, status: page.status };
  }, [page, setParams]);
  // The classic look has no full-screen invoice: a link to one (?invoice=, or ?paid= on the way back from paying,
  // e.g. the iPhone app's nuuke://invoices/open/… and …/paid/…) opens its sheet instead.
  const linked = midnight ? null : params.get('invoice') ?? params.get('paid');
  useEffect(() => {
    if (!linked || !invoices.data) return;
    const i = invoices.data.find((x) => String(x.id) === linked || x.number === linked);
    if (i) setOpen(i);
    setParams({}, { replace: true });
  }, [linked, invoices.data, setParams]);
  // The sheet follows the list, so a payment that lands while it's open shows.
  const sheet = open ? all.find((x) => x.id === open.id) ?? open : null;
  const due = all.filter(isDue);
  const done = all.filter((i) => !isDue(i));
  const dueTotal = due.length && due.every((i) => i.currency === due[0].currency) ? money(due[0].currency, due.reduce((s, i) => s + Number(i.total), 0)) : null;
  const back = () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/'));

  return (
    <div className="mx-auto max-w-[640px] pb-6">
      <BackButton label="Home" onClick={back} />
      <BigTitle className="mt-5" sub={invoices.isLoading ? ' ' : due.length ? `${due.length} to pay${dueTotal ? ` · ${dueTotal}` : ''}` : all.length ? 'All paid. Thank you!' : undefined}>Invoices</BigTitle>

      {invoices.isLoading ? (
        <div className="grid gap-2"><Skeleton className="h-[76px] rounded-[22px]" /><Skeleton className="h-[76px] rounded-[22px]" /></div>
      ) : invoices.isError ? (
        <div className="mx-1">
          <p className="text-2 text-[15px]">Your invoices didn't load.</p>
          <button type="button" onClick={() => void invoices.refetch()} className="m-press mt-3 h-11 rounded-full bg-white px-5 text-[15px] font-extrabold text-[#0b0b10]">Try again</button>
        </div>
      ) : !all.length ? (
        <div className="m-rise flex items-center gap-3 rounded-[22px] bg-[var(--glass)] p-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--fill)]"><Receipt className="size-[18px]" /></span>
          <span><span className="block font-extrabold">No invoices yet</span><span className="text-2 block text-[13px]">When we send you one, it shows up here.</span></span>
        </div>
      ) : (
        <>
          {due.length > 0 && <SectionTitle>To pay</SectionTitle>}
          <div className="grid gap-2">{due.map((i, k) => <Row key={i.id} i={i} k={k} onOpen={() => openRow(i)} />)}</div>
          {done.length > 0 && <SectionTitle>Paid</SectionTitle>}
          <div className="grid gap-2">{done.map((i, k) => <Row key={i.id} i={i} k={k} onOpen={() => openRow(i)} />)}</div>
        </>
      )}

      <PaperSheet open={!!open} onClose={() => setOpen(null)} label="Invoice">
        {sheet && <Detail i={sheet} />}
      </PaperSheet>
      {midnight && (
        <>
          <Layer open={!!page && !paidKey} onClose={closePage} label={`Invoice ${lastPage.current?.number ?? ''}`}>
            {lastPage.current && <InvoicePage i={lastPage.current} client={clientOf(lastPage.current)} onBack={closePage} />}
          </Layer>
          <PaidReturn k={paidKey} list={invoices.data} refetch={invoices.refetch} fetching={invoices.isFetching} />
        </>
      )}
    </div>
  );
}

function Row({ i, k, onOpen }: { i: Invoice; k: number; onOpen: () => void }) {
  const s = statusOf(i);
  const due = isDue(i);
  const when = due ? (i.due_on ? `Due ${format(parseISO(i.due_on), 'EEE d MMM')}` : 'Due now') : i.paid_at ? `Paid ${format(parseISO(i.paid_at), 'd MMM yyyy')}` : '';
  return (
    <button type="button" onClick={onOpen} style={{ animationDelay: `${0.04 * k}s` }}
      className={clsx('m-rise m-press flex w-full items-center gap-3 rounded-[22px] py-3.5 pl-4 pr-3.5 text-left', due ? 'bg-white text-[#0b0b10]' : 'bg-[var(--glass)]')}>
      <span className={clsx('grid size-10 shrink-0 place-items-center rounded-full', due ? 'bg-[#efeaff] text-[#4b2fd6]' : 'bg-[var(--fill)]')}><Receipt className="size-[18px]" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-extrabold">{i.purpose || i.project_name || 'Invoice'}</span>
        <span className={clsx('block truncate text-[13px]', due ? 'text-[#6e6e76]' : 'text-2')}>{[i.number, when].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block font-extrabold tabular-nums">{money(i.currency, i.total)}</span>
        <span className="mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-extrabold" style={{ background: s.bg, color: s.ink }}>{s.label}</span>
      </span>
    </button>
  );
}

/** "$1,250.00" with the cents greyed, as on the designs' invoice. */
function Amount({ text }: { text: string }) {
  const m = /^(.*?)([.,]\d{2})(\D*)$/.exec(text);
  if (!m) return <>{text}</>;
  return <>{m[1]}<span className="text-[#6e6e76]">{m[2]}</span>{m[3]}</>;
}

function Detail({ i }: { i: Invoice }) {
  const items = invoiceItems(i);
  const due = isDue(i);
  const s = statusOf(i);
  const line = (label: string, value: string, strong = false) => (
    <div className={clsx('flex items-baseline justify-between gap-3 py-1', strong ? 'text-[17px] font-extrabold' : 'text-[14px] text-[#6e6e76]')}>
      <span>{label}</span><span className="tabular-nums">{value}</span>
    </div>
  );
  return (
    <div className="pt-1">
      <p className="text-[13px] font-bold text-[#6e6e76]">{brandName(i.brand)} · {i.number}</p>
      <h2 className="m-display tabular mt-1.5 text-[56px] leading-[0.95] tracking-[-0.055em]"><Amount text={money(i.currency, i.total)} /></h2>
      <p className="mt-1 text-[15px] font-semibold">{i.purpose}</p>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-[#6e6e76]">
        <span className="rounded-full px-2 py-0.5 text-[11px] font-extrabold" style={{ background: s.bg, color: s.ink }}>{s.label}</span>
        {due && i.due_on && <span>Due {day(i.due_on)}</span>}
        {!due && i.paid_at && <span>Paid {day(i.paid_at)}</span>}
        {i.project_name && <span>· {i.project_name}</span>}
      </p>

      {items.length > 0 && (
        <div className="mt-4 rounded-[20px] bg-[#f4f4f7] p-4">
          {items.map((x, k) => (
            <div key={k} className="flex items-baseline justify-between gap-3 py-1.5 text-[14px]">
              <span className="min-w-0">{x.description}{Number(x.quantity) !== 1 && <span className="text-[#6e6e76]"> × {x.quantity}</span>}</span>
              <span className="shrink-0 tabular-nums">{money(i.currency, Number(x.quantity) * Number(x.unit_price))}</span>
            </div>
          ))}
          <div className="mt-2 border-t border-[#e4e4ea] pt-2">
            {line('Subtotal', money(i.currency, i.subtotal))}
            {Number(i.discount) > 0 && line('Discount', `−${money(i.currency, i.discount)}`)}
            {Number(i.tax_amount) > 0 && line(`${i.tax_label} (${Number(i.tax_rate)}%)`, money(i.currency, i.tax_amount))}
            {line('Total', money(i.currency, i.total), true)}
            {Number(i.refunded_amount) > 0 && line('Refunded', money(i.currency, i.refunded_amount))}
          </div>
        </div>
      )}

      <a href={payUrl(i.brand as BrandKey, i.code)} target="_blank" rel="noopener noreferrer"
        className={clsx('m-press mt-4 flex h-[54px] w-full items-center justify-center gap-2 rounded-full text-[16px] font-extrabold',
          due ? 'bg-[#0b0b10] text-white' : 'bg-[#f2f2f5] text-[#0b0b10]')}>
        {due ? `Pay ${money(i.currency, i.total)}` : i.status === 'pending' ? 'See payment status' : 'View receipt'} <ArrowUpRight className="size-[18px]" strokeWidth={2.6} />
      </a>
      {due && <p className="mt-2.5 text-center text-[12px] text-[#6e6e76]">Secure checkout with PayPal or card.</p>}
    </div>
  );
}
