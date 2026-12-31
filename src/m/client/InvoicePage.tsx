/**
 * The client's invoice in the phone look (board C7): the amount big, what it's for, how they'd like to pay and one
 * sticky button. Paying happens on the secure pay page (/pay/<code>), opened in this same window with ?from=app, so
 * it can send them back to /invoices?paid=<number> once PayPal is done. Then this app looks again and plays "Paid.".
 */
import { isNativeApp } from '@/app/push';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { Download, Lock } from 'lucide-react';
import { invoiceItems, isDue, type Invoice } from '@/data/invoices';
import { useTasks } from '@/data/projects';
import { BRANDS, money, type BrandKey } from '@/payments/brands';
import { BackButton, Layer } from '@/m/sheet';

export type Method = 'card' | 'paypal';

/**
 * The pay page on this site, so the iPhone app stays inside the app, with ?from=app for the way back and the
 * chosen method as a hint. Vite's dev server has no /pay/* rewrite (Netlify has), so locally it's pay.html?code=.
 */
export function appPayUrl(code: string, method?: Method) {
  // In the iPhone app, checkout opens in Safari, where PayPal's own windows work; the site's second address
  // (not nuuke.space) is what makes the app hand it to Safari. Its "Back to NUUKE" jumps back with nuuke://.
  const native = isNativeApp();
  const q = new URLSearchParams({ from: native ? 'ios' : 'app' });
  if (method) q.set('method', method);
  if (native) return `${IOS_PAY_ORIGIN}/pay/${encodeURIComponent(code)}?${q}`;
  return import.meta.env.DEV ? `/pay.html?code=${encodeURIComponent(code)}&${q}` : `/pay/${encodeURIComponent(code)}?${q}`;
}
/** The same Netlify site under its own address: the iPhone app opens anything off nuuke.space in Safari. */
const IOS_PAY_ORIGIN = 'https://nuukecrm.netlify.app';

const today = () => format(new Date(), 'yyyy-MM-dd');
export const overdue = (i: Invoice) => isDue(i) && !!i.due_on && i.due_on < today();
const brandName = (b: string) => BRANDS[b as BrandKey]?.name ?? 'NUUKE';
const short = (t: string) => t.split(' · ')[0].trim() || t;
const GRADS = ['linear-gradient(160deg,#ffb36b,#ff5c8a)', 'linear-gradient(160deg,#f7efe4,#ff7aa2)', 'linear-gradient(160deg,#9fd6ff,#3a5bd9)',
  'linear-gradient(160deg,#a8f0d6,#0c5a49)', 'linear-gradient(160deg,#ffd54a,#ff7a45)', 'linear-gradient(160deg,#f3c4ff,#8f3bd6)'];

/** The chip at the top right, in the dark tones the designs use on black. */
function chipOf(i: Invoice) {
  if (overdue(i)) return { label: 'Overdue', bg: '#2a1414', ink: '#ff8a82' };
  if (isDue(i)) return { label: 'Unpaid', bg: '#2a1f08', ink: '#ffc46b' };
  if (i.status === 'pending') return { label: 'Clearing', bg: '#2a1f08', ink: '#ffc46b' };
  if (i.status === 'refunded') return { label: 'Refunded', bg: '#2a1414', ink: '#ff8a82' };
  if (i.status === 'paid') return { label: 'Paid', bg: '#0d2a20', ink: '#34d3a0' };
  return { label: 'Closed', bg: '#1c1c21', ink: '#9a9aa3' };
}

/** "$1,500" big with ".00" smaller and grey; long amounts step down so they never run off a small phone. */
function BigAmount({ text }: { text: string }) {
  const m = /^(.*?)([.,]\d{2})(\D*)$/.exec(text);
  const main = m ? m[1] : text;
  const size = main.length <= 7 ? 64 : main.length <= 9 ? 52 : 44;
  return (
    <h1 className="m-word m-display mx-1 tabular-nums" style={{ fontSize: size, letterSpacing: '-0.055em', lineHeight: 1, animationDelay: '.06s' }}>
      {main}{m && <span className="text-[#6e6e76]" style={{ fontSize: Math.round(size * 0.47) }}>{m[2]}{m[3]}</span>}
    </h1>
  );
}

/** Three dots that pulse in turn: the Pay button while the pay page opens. */
function DotLoader({ label = 'Opening the secure pay page' }: { label?: string }) {
  return (
    <span role="status" aria-label={label} className="flex gap-1.5">
      {[0, 1, 2].map((k) => (
        <motion.span key={k} className="size-[9px] rounded-full bg-current" animate={{ opacity: [0.35, 1, 0.35], scale: [0.8, 1.15, 0.8] }}
          transition={{ duration: 1, repeat: Infinity, ease: 'easeInOut', delay: k * 0.15 }} />
      ))}
    </span>
  );
}

/* ================================================================ the invoice */
export function InvoicePage({ i, client, onBack }: { i: Invoice; client?: string | null; onBack: () => void }) {
  const [method, setMethod] = useState<Method>('card');
  const [busy, setBusy] = useState(false);
  const due = isDue(i);
  const chip = chipOf(i);
  const items = invoiceItems(i);
  const extras = Number(i.discount) > 0 || Number(i.tax_amount) > 0;
  // "Due Sat 2 Jan · from NUUKE for Bloom & Co": each part stays whole, so a small phone breaks the line between them.
  const when = due ? (i.due_on ? `${overdue(i) ? 'Was due' : 'Due'} ${format(parseISO(i.due_on), 'EEE d MMM')}` : 'Due on receipt')
    : i.paid_at ? format(parseISO(i.paid_at), 'd MMM yyyy') : null;
  const parts = [when, `from ${brandName(i.brand)}`, client ? `for ${client}` : null].filter((x): x is string => !!x);

  // Coming back to this page with the browser's back button (Safari keeps the page as it was): the button wakes up.
  useEffect(() => {
    const on = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener('pageshow', on);
    return () => window.removeEventListener('pageshow', on);
  }, []);
  useEffect(() => {
    if (!busy) return;
    const t = window.setTimeout(() => setBusy(false), 12_000);
    return () => window.clearTimeout(t);
  }, [busy]);

  const go = (url: string) => {
    if (busy) return;
    setBusy(true);
    navigator.vibrate?.(8);
    // A beat for the dots, then the pay page takes over this window (in the iPhone app, Safari opens it and
    // this screen stays, so the button comes back for when they return).
    window.setTimeout(() => window.location.assign(url), 350);
    if (isNativeApp()) window.setTimeout(() => setBusy(false), 2500);
  };

  const paypal = method === 'paypal';
  const label = due ? (paypal ? 'Continue to PayPal' : `Pay ${money(i.currency, i.total)}`) : i.status === 'pending' ? 'See payment status' : 'View receipt';
  const kicker = due ? 'Amount due' : chip.label;

  return (
    <div className="mx-auto flex min-h-full max-w-[520px] flex-col">
      <div className="flex-1 px-4" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}>
        <div className="flex items-center gap-2.5">
          <BackButton label="Back" onClick={onBack} />
          <span className="flex-1" />
          <span className="flex h-[30px] items-center rounded-full px-3 text-[12px] font-extrabold" style={{ background: chip.bg, color: chip.ink }}>{chip.label}</span>
        </div>

        <p className="m-word mx-1 mb-1 mt-[26px] font-bold text-[#9a9aa3]">{kicker} · {i.number}</p>
        <BigAmount text={money(i.currency, i.total)} />
        <p className="m-word mx-1 mb-5 mt-2 text-[14px] text-[#9a9aa3] [overflow-wrap:anywhere]" style={{ animationDelay: '.12s' }}>
          {parts.map((t, k) => <span key={k}>{k === 0 ? '' : k === 1 && when ? ' · ' : ' '}{t.length <= 30 ? t.replace(/ /g, '\u00a0') : t}</span>)}
        </p>

        <div className="m-rise overflow-hidden rounded-[26px] bg-white text-[#0b0b10]" style={{ animationDelay: '.1s' }}>
          {i.purpose && items.length > 0 && <p className="px-4 pt-3.5 text-[13px] font-bold text-[#6e6e76]">{i.purpose}</p>}
          {(items.length ? items : [{ description: i.purpose || 'Invoice', quantity: 1, unit_price: Number(i.subtotal) || Number(i.total) }]).map((x, k) => (
            <div key={k} className="flex items-center gap-3 border-b border-[#f0f0f3] px-4 py-3.5">
              <span aria-hidden className="size-10 flex-none rounded-xl" style={{ background: GRADS[k % GRADS.length] }} />
              <span className="min-w-0 flex-1">
                <span className="block font-extrabold leading-snug">{x.description}</span>
                {Number(x.quantity) !== 1 && <span className="block text-[13px] text-[#6e6e76]">{Number(x.quantity)} × {money(i.currency, x.unit_price)}</span>}
              </span>
              <span className="shrink-0 font-extrabold tabular-nums">{money(i.currency, Number(x.quantity) * Number(x.unit_price))}</span>
            </div>
          ))}
          {extras && (
            <div className="border-b border-[#f0f0f3] px-4 py-2.5 text-[14px] text-[#6e6e76]">
              <Line label="Subtotal" value={money(i.currency, i.subtotal)} />
              {Number(i.discount) > 0 && <Line label="Discount" value={`−${money(i.currency, i.discount)}`} />}
              {Number(i.tax_amount) > 0 && <Line label={`${i.tax_label} (${Number(i.tax_rate)}%)`} value={money(i.currency, i.tax_amount)} />}
            </div>
          )}
          <div className="flex justify-between gap-3 px-4 py-3.5 text-[17px] font-black"><span>Total</span><span className="tabular-nums">{money(i.currency, i.total)}</span></div>
          {Number(i.refunded_amount) > 0 && <div className="-mt-2 flex justify-between gap-3 px-4 pb-3.5 text-[14px] text-[#6e6e76]"><span>Refunded</span><span className="tabular-nums">{money(i.currency, i.refunded_amount)}</span></div>}
        </div>

        {due && (
          <>
            <h2 className="mx-1 mb-2.5 mt-[22px] font-sans text-[17px] font-extrabold" style={{ letterSpacing: 0 }}>Pay with</h2>
            <div role="radiogroup" aria-label="Pay with" className="flex flex-col gap-2">
              <MethodCard on={method === 'card'} onPick={() => !busy && setMethod('card')} delay={0.14}
                logo={<span className="grid h-8 w-[46px] place-items-center rounded-lg bg-[#0b0b10] text-[11px] font-black tracking-[0.02em] text-white">CARD</span>}
                title="Debit or credit card" sub="Visa, Mastercard, Amex" />
              <MethodCard on={paypal} onPick={() => !busy && setMethod('paypal')} delay={0.19}
                logo={<span className="grid h-8 w-[46px] place-items-center rounded-lg bg-[#ffc439] text-[11px] font-black tracking-[0.02em] text-[#003087]">PayPal</span>}
                title="PayPal" sub="You'll finish on PayPal" />
            </div>
            <p className="mx-1 mt-3 flex items-center gap-2 text-[13px] text-[#6e6e76]">
              <Lock className="size-3.5 shrink-0" strokeWidth={2.2} />Payments are handled securely by PayPal. We never see your card.
            </p>
          </>
        )}
      </div>

      <div className="sticky bottom-0 px-4 pt-3.5" style={{ paddingBottom: 'max(20px, calc(env(safe-area-inset-bottom) + 8px))', background: 'linear-gradient(transparent, #000 30%)' }}>
        <button type="button" aria-busy={busy} onClick={() => go(appPayUrl(i.code, due ? method : undefined))}
          className={clsx('m-press flex h-[60px] w-full items-center justify-center gap-2 rounded-[30px] text-[17px] font-extrabold transition-colors duration-300',
            due && paypal ? 'bg-[#ffc439] text-[#003087]' : due ? 'bg-white text-[#0b0b10]' : 'bg-[#1c1c21] text-white')}>
          {busy ? <DotLoader /> : <>{!due && <Download className="size-[18px]" strokeWidth={2.4} />}{label}</>}
        </button>
      </div>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3 py-0.5"><span>{label}</span><span className="tabular-nums">{value}</span></div>;
}

function MethodCard({ on, onPick, logo, title, sub, delay }: { on: boolean; onPick: () => void; logo: ReactNode; title: string; sub: string; delay: number }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onPick}
      className={clsx('m-press m-rise flex items-center gap-3.5 rounded-[22px] bg-[#121215] p-4 text-left transition-shadow duration-[250ms]', on && 'shadow-[0_0_0_2px_#7c5cff]')}
      style={{ animationDelay: `${delay}s`, '--press': 0.97 } as React.CSSProperties}>
      <span className="flex-none">{logo}</span>
      <span className="min-w-0 flex-1"><span className="block font-extrabold">{title}</span><span className="block text-[13px] text-[#9a9aa3]">{sub}</span></span>
      <span aria-hidden className={clsx('grid size-6 flex-none place-items-center rounded-full border-2 transition-colors duration-200', on ? 'border-iris' : 'border-[#3a3a42]')}>
        <span className="size-3 rounded-full bg-iris transition-transform duration-300 [transition-timing-function:cubic-bezier(.34,1.56,.64,1)]" style={{ transform: `scale(${on ? 1 : 0})` }} />
      </span>
    </button>
  );
}

/* ============================================================ coming back paid */
const SEEN = 'nuuke-paid-seen:';

/**
 * /invoices?paid=<number or id>: where the pay page sends the client after PayPal. Looks at their invoices again
 * (a few times if the payment hasn't shown yet), then plays "Paid.". Once seen, coming back again (say from the
 * receipt) opens the invoice instead of replaying it.
 */
export function PaidReturn({ k, list, refetch, fetching }: { k: string | null; list: Invoice[] | undefined; refetch: () => Promise<unknown>; fetching: boolean }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // The pay page adds test=1 after a PayPal test (sandbox) payment: those never show in the client's invoices.
  const test = params.get('test') === '1';
  const [looks, setLooks] = useState(0);
  const again = useRef(refetch);
  again.current = refetch;
  const i = k ? list?.find((x) => String(x.id) === k || x.number === k) : undefined;
  const status = i?.status;
  const replay = useRef<boolean | null>(null);
  if (k && replay.current === null) {
    try { replay.current = !!sessionStorage.getItem(SEEN + k); } catch { replay.current = false; }
  }
  if (!k) replay.current = null;

  // Look fresh on arrival, then every 2.5 s (up to 6 more times) while it still reads as unpaid.
  useEffect(() => {
    if (!k) { setLooks(0); return; }
    if (looks > 0 && (status !== 'open' || looks > 6)) return;
    const t = window.setTimeout(() => { void again.current().finally(() => setLooks((n) => n + 1)); }, looks === 0 ? 0 : 2500);
    return () => window.clearTimeout(t);
  }, [k, looks, status]);

  // Already celebrated, refunded, or not one of theirs: show the invoice (or the list) instead.
  const settled = looks > 0 && !fetching;
  useEffect(() => {
    if (!k || !settled) return;
    if (!i) { if (!test) setParams({}, { replace: true }); }
    else if (status === 'refunded' || status === 'closed' || (status === 'paid' && replay.current)) setParams({ invoice: String(i.id) }, { replace: true });
  }, [k, settled, i, status, setParams, test]);

  const view = !k ? 'checking' : !i ? (settled && test ? 'test' : 'checking')
    : status === 'paid' && !replay.current ? 'paid'
      : status === 'pending' ? 'pending'
        : status === 'open' && looks > 6 ? 'missing' : 'checking';
  useEffect(() => {
    if (view === 'paid' && k) { try { sessionStorage.setItem(SEEN + k, '1'); } catch { /* private mode */ } }
  }, [view, k]);

  // While the layer fades out, it keeps showing what it showed.
  const shown = useRef<ReactNode>(null);
  const content = !k ? shown.current : view === 'test' ? (
    <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-5" style={{ paddingTop: 'calc(env(safe-area-inset-top) + min(84px, 10dvh))', paddingBottom: 'max(20px, calc(env(safe-area-inset-bottom) + 12px))' }}>
      <h1 className="m-word m-display" style={{ fontSize: 52, letterSpacing: '-0.05em', lineHeight: 1 }}>Test payment done.</h1>
      <p className="m-word mt-3 text-[16px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.08s' }}>
        This was PayPal's test mode, so no real money moved. Test payments don't show in your invoices, so {k} won't appear here.
      </p>
      <div className="min-h-6 flex-1" />
      <button type="button" onClick={() => navigate('/', { replace: true })} className="m-press h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Back to overview</button>
    </div>
  ) : view === 'paid' && i ? <PaidMoment i={i} />
        : view === 'pending' && i ? <Notice i={i} tone="#ffc46b" title="Almost there." body="PayPal is still clearing your payment. We'll let you know the moment it's through." />
          : view === 'missing' && i ? <Notice i={i} tone="#9a9aa3" title="Not paid yet." body={`We haven't seen a payment for ${i.number}. If you just paid, it can take a minute to show.`} again={() => setLooks(1)} />
            : (
              <div className="grid min-h-full place-items-center px-6 text-center">
                <div className="flex flex-col items-center gap-4 text-[#9a9aa3]"><DotLoader label="Checking your payment" /><span className="text-[15px] font-semibold">Checking your payment…</span></div>
              </div>
            );
  if (k) shown.current = content;
  return <Layer open={!!k} label={view === 'paid' ? 'Paid' : 'Your payment'} z={76}>{content}</Layer>;
}

/** "Paid.": the mint circle with its ring and drawn check, then the three steps light up one by one. */
function PaidMoment({ i }: { i: Invoice }) {
  const navigate = useNavigate();
  const tasks = useTasks(i.project_id ?? undefined);
  const [step, setStep] = useState(1);
  useEffect(() => {
    if (step >= 3) return;
    const t = window.setTimeout(() => setStep((s) => s + 1), 900);
    return () => window.clearTimeout(t);
  }, [step]);

  const at = i.paid_at ? parseISO(i.paid_at) : new Date();
  const ago = Date.now() - at.getTime();
  const nextUp = (tasks.data ?? []).filter((t) => t.client_visible && t.status !== 'done' && t.due_on && t.due_on >= today())
    .sort((a, b) => a.due_on!.localeCompare(b.due_on!))[0];
  const steps = [
    { t: 'Payment received', s: `${ago < 3 * 60_000 ? 'Just now' : format(at, 'd MMM, h:mm a')} · ${money(i.currency, i.paid_amount ?? i.total)}` },
    { t: 'Team notified', s: 'The team has been told' },
    { t: 'Work continues', s: nextUp ? `${short(nextUp.title)} is due ${format(parseISO(nextUp.due_on!), 'd MMM')}` : i.project_name ? `${i.project_name} carries on` : 'Your project carries on' },
  ];

  return (
    <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-5" style={{ paddingTop: 'calc(env(safe-area-inset-top) + min(84px, 10dvh))', paddingBottom: 'max(20px, calc(env(safe-area-inset-bottom) + 12px))' }}>
      <motion.div className="relative grid size-[84px] flex-none place-items-center rounded-full bg-mint"
        initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 420, damping: 17 }}>
        <motion.span aria-hidden className="absolute inset-0 rounded-full"
          initial={{ boxShadow: '0 0 0 0px rgba(52,211,160,0.6)' }} animate={{ boxShadow: '0 0 0 40px rgba(52,211,160,0)' }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }} />
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6, delay: 0.25, ease: [0.4, 0, 0.2, 1] }} />
        </svg>
      </motion.div>
      <h1 className="m-word m-display mt-[26px]" style={{ fontSize: 60, letterSpacing: '-0.055em', lineHeight: 1, animationDelay: '.1s' }}>Paid.</h1>
      <p className="m-word mt-1 text-[16px] text-[#9a9aa3]" style={{ animationDelay: '.16s' }}>PayPal · {format(at, 'd MMM yyyy')} · {i.number}</p>

      <ol className="mt-[26px]" aria-label="What happens now">
        {steps.map((t, k) => {
          const done = step > k;
          return (
            <li key={t.t} className="m-rise flex gap-3.5" style={{ animationDelay: `${0.22 + k * 0.08}s` }}>
              <div className="flex w-[26px] flex-none flex-col items-center">
                <span className={clsx('grid size-[26px] place-items-center rounded-full transition-colors duration-[400ms]', done ? 'bg-mint' : 'border-[2.5px] border-[#3a3a42]')}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden
                    className={clsx('transition-opacity duration-300', done ? 'opacity-100' : 'opacity-0')}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                </span>
                {k < steps.length - 1 && <span className={clsx('min-h-[22px] w-[3px] flex-1 rounded-full transition-colors duration-[400ms]', step > k + 1 ? 'bg-mint' : 'bg-[#26262b]')} />}
              </div>
              <div className="min-w-0 pb-4">
                <div className={clsx('text-[16px] font-extrabold transition-colors duration-300', done ? 'text-white' : 'text-[#9a9aa3]')}>{t.t}</div>
                <div className="mt-0.5 text-[13px] text-[#9a9aa3]">{t.s}</div>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="min-h-6 flex-1" />
      <button type="button" onClick={() => window.location.assign(appPayUrl(i.code))}
        className="m-press flex h-[54px] w-full items-center justify-center gap-2 rounded-[27px] bg-[#1c1c21] text-[16px] font-bold text-white">
        <Download className="size-[18px]" strokeWidth={2.4} />Download receipt
      </button>
      <button type="button" onClick={() => navigate(i.project_id ? `/projects/${i.project_id}` : '/', { replace: true })}
        className="m-press mt-2 h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Back to overview</button>
    </div>
  );
}

/** Not paid (yet): clearing, or no payment seen. */
function Notice({ i, tone, title, body, again }: { i: Invoice; tone: string; title: string; body: string; again?: () => void }) {
  const navigate = useNavigate();
  const [, setParams] = useSearchParams();
  return (
    <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-5" style={{ paddingTop: 'calc(env(safe-area-inset-top) + min(84px, 10dvh))', paddingBottom: 'max(20px, calc(env(safe-area-inset-bottom) + 12px))' }}>
      <span className="m-pop grid size-[84px] place-items-center rounded-full border-[3px]" style={{ borderColor: tone, color: tone }}>
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
      </span>
      <h1 className="m-word m-display mt-[26px]" style={{ fontSize: 52, letterSpacing: '-0.05em', lineHeight: 1, animationDelay: '.1s' }}>{title}</h1>
      <p className="m-word mt-2 text-[16px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.16s' }}>{body}</p>
      <div className="min-h-6 flex-1" />
      {again ? (
        <button type="button" onClick={again} className="m-press h-[54px] w-full rounded-[27px] bg-[#1c1c21] text-[16px] font-bold text-white">Check again</button>
      ) : (
        <button type="button" onClick={() => window.location.assign(appPayUrl(i.code))} className="m-press h-[54px] w-full rounded-[27px] bg-[#1c1c21] text-[16px] font-bold text-white">See payment status</button>
      )}
      <button type="button" onClick={() => (again ? setParams({ invoice: String(i.id) }, { replace: true }) : navigate(i.project_id ? `/projects/${i.project_id}` : '/', { replace: true }))}
        className="m-press mt-2 h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">{again ? 'Back to the invoice' : 'Back to overview'}</button>
    </div>
  );
}
