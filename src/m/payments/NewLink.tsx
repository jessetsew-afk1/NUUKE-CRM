/**
 * Midnight "New payment link" (the "Pay" board): a full-screen keypad. Pick the company, type the amount,
 * say who's paying, then hold to make the link. Several lines, tax, a due date and a note are under "Details".
 * It edits the same Draft as the classic sheet and makes the link with the same checks and the same call.
 */
import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Check, ChevronRight, Delete, Plus, Trash2, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useProjects } from '@/data/projects';
import { paymentsFn, type PaymentLink } from '@/data/payments';
import { BRANDS, CURRENCY_SYMBOL, money, payUrl, type BrandKey, type Currency } from '@/payments/brands';
import { createPaymentLink, draftProblem, draftTotals, newDraft, withCurrency, type Draft } from '@/payments/draft';
import { copyText } from '@/lib/clipboard';
import { dateTime } from '@/lib/format';
import { DateField, Picker } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { HoldButton, Initial } from '@/m/ui';
import { Burst, Layer, PaperSheet, RoundButton } from '@/m/sheet';
import { PaperArea, PaperButton, PaperChips, PaperField, PaperLabel } from '@/m/paper';

/** The capsules' names, as on the board (the invoice itself still prints each company's full name). */
const CAPSULES: [BrandKey, string][] = [['nuuke', 'NUUKE'], ['marketing', 'NUUKE Marketing'], ['storyhouse', 'Story&House']];
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'del'] as const;
/** Up to $999,999 on the keypad; bigger or odd amounts go in Details. */
const MAX_DIGITS = 6;

/** "1500.5" → "1,500.5": what was typed, with thousands commas, keeping a decimal part as typed. */
function typedAmount(v: string) {
  if (!v) return '0';
  const [i, dec] = v.split('.');
  const whole = Number(i || '0').toLocaleString('en-US');
  return dec !== undefined ? `${whole}.${dec}` : whole;
}
/** $1,500 for a round amount, $1,500.50 otherwise. */
function short(currency: string, n: number) {
  return new Intl.NumberFormat(currency === 'GBP' ? 'en-GB' : 'en-US', {
    style: 'currency', currency: currency === 'GBP' ? 'GBP' : 'USD', minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2,
  }).format(n);
}

export function MidnightNewLink({ draft, setDraft, emailReady, links, onCreated }: {
  draft: Draft | null; setDraft: (d: Draft | null) => void; emailReady: boolean; links: PaymentLink[]; onCreated: (id: number) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const projects = useProjects(!!draft);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<PaymentLink | null>(null);
  const [sheet, setSheet] = useState<'client' | 'details' | null>(null);
  const d = draft ?? newDraft();
  const t = draftTotals(d);
  const problem = draftProblem(d);
  // One line of quantity 1 is what the keypad types into; anything more is edited in Details.
  const simple = d.items.length === 1 && d.items[0].quantity.trim() === '1';
  const typed = simple ? d.items[0].unit_price : '';
  const sym = CURRENCY_SYMBOL[d.currency];
  const shown = simple ? `${sym}${typedAmount(typed)}` : short(d.currency, t.subtotal);
  const some = simple ? Number(typed) > 0 : t.subtotal > 0;
  // The keypad comes first on this screen, so an empty amount is the first thing it asks for.
  const hint = t.total <= 0 && !problem?.startsWith('The discount') ? (simple ? 'Type the amount' : problem) : problem;

  const close = () => { setSheet(null); setDone(null); setDraft(null); };
  const setLine = (price: string) => setDraft({ ...d, items: [{ ...d.items[0], unit_price: price }] });

  const press = (k: (typeof KEYS)[number] | '.') => {
    if (!simple) { setSheet('details'); return; }
    let v = typed;
    if (k === 'del') v = v.slice(0, -1);
    else if (k === '.') { if (v.includes('.')) return; v = `${v || '0'}.`; }
    else if (v.includes('.')) {
      if (v.split('.')[1].length + k.length > 2) return;
      v += k;
    } else {
      const next = (v + k).replace(/^0+/, '');
      if (next.length > MAX_DIGITS) return;
      v = next;
    }
    setLine(v);
  };

  // A keyboard works too (number keys, a point, backspace) when no sheet is open.
  useEffect(() => {
    if (!draft || done || sheet) return;
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key as (typeof KEYS)[number]); }
      else if (e.key === '.') { e.preventDefault(); press('.'); }
      else if (e.key === 'Backspace') { e.preventDefault(); press('del'); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const create = async () => {
    if (problem) return;
    setSaving(true);
    try {
      const row = await createPaymentLink(d);
      await qc.invalidateQueries({ queryKey: ['payment-links'] });
      setDone(row);
    } catch (e) {
      toast({ title: 'Couldn\'t make the link', body: (e as Error).message, tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const details = [
    d.items.length > 1 ? `${d.items.length} lines` : !simple ? `${d.items[0].quantity || 0} ×` : null,
    Number(d.discount) ? `${short(d.currency, Number(d.discount))} off` : null,
    Number(d.tax_rate) ? `${d.tax_label || 'Tax'} ${Number(d.tax_rate)}%` : null,
    d.due_on ? 'due date' : null, d.note.trim() ? 'note' : null, d.project_id ? 'project' : null,
  ].filter(Boolean).join(' · ');
  const chars = shown.length;

  return (
    <Layer open={!!draft} onClose={sheet ? undefined : close} label="New payment link" z={75}>
      {done ? (
        <Created link={done} emailReady={emailReady} onClose={close}
          onOpen={() => { const id = done.id; setDone(null); onCreated(id); }} onAnother={() => { setDone(null); setDraft(newDraft()); }} />
      ) : (
        <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-4"
          style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 16px)' }}>
          <div className="flex items-center gap-2.5 px-1">
            <RoundButton label="Close" onClick={close}><X className="size-4" strokeWidth={2.6} /></RoundButton>
            <h1 className="flex-1 text-center font-sans text-[17px] font-extrabold tracking-normal">New payment link</h1>
            <span className="w-11" />
          </div>

          <div role="radiogroup" aria-label="Invoice from" className="mt-[18px] flex justify-center gap-2">
            {CAPSULES.map(([k, label]) => {
              const on = d.brand === k;
              return (
                <button key={k} type="button" role="radio" aria-checked={on} onClick={() => setDraft({ ...d, brand: k })}
                  className={clsx('m-press h-9 shrink-0 whitespace-nowrap rounded-full border-[1.5px] px-3.5 text-[13px] font-bold max-[370px]:px-2.5',
                    on ? 'border-white bg-white text-[#0b0b10]' : 'border-white/20 text-white')}>
                  {label}
                </button>
              );
            })}
          </div>

          <div className="mt-[clamp(12px,3dvh,26px)] text-center">
            <div aria-live="polite" className={clsx('m-display tabular whitespace-nowrap leading-none tracking-[-0.055em] transition-colors duration-200', some ? 'text-white' : 'text-[#55555d]')}
              style={{ fontSize: `calc(min(76px, 9dvh) * ${Math.min(1, 7 / Math.max(chars, 1)).toFixed(3)})` }}>
              {shown}
            </div>
            <div className="mt-2 text-[13px] font-bold text-[#9a9aa3]">
              {`${BRANDS[d.brand].prefix}-${new Date().getFullYear()}-····`}
              {t.total > 0 && t.total !== (simple ? Number(typed) : t.subtotal) ? ` · client pays ${money(d.currency, t.total)}` : ' · card or PayPal'}
            </div>
          </div>

          <button type="button" onClick={() => setSheet('client')}
            className="m-rise m-press mt-[clamp(12px,2.4dvh,20px)] flex w-full items-center gap-3 rounded-[22px] bg-white px-3.5 py-3 text-left text-[#0b0b10]">
            {d.client_name.trim()
              ? <Initial name={d.client_name} size={42} className="!rounded-[14px]" />
              : <span className="grid size-[42px] shrink-0 place-items-center rounded-[14px] bg-[#f2f2f5]"><Plus className="size-5" strokeWidth={2.6} /></span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-extrabold">{d.client_name.trim() || 'Who\u2019s paying?'}</span>
              <span className="block truncate text-[13px] text-[#6e6e76]">
                {d.purpose.trim() ? [d.purpose.trim(), d.client_company.trim()].filter(Boolean).join(' · ') : d.client_name.trim() ? 'Say what it\u2019s for' : 'The client and what it\u2019s for'}
              </span>
            </span>
            <span className="shrink-0 text-[13px] font-bold text-[#4b2fd6]">{d.client_name.trim() ? 'Change' : 'Add'}</span>
          </button>

          <div className="mt-2.5 flex justify-center gap-2">
            <button type="button" onClick={() => setDraft(withCurrency(d, d.currency === 'USD' ? 'GBP' : 'USD'))} aria-label={`Currency: ${d.currency}. Switch`}
              className="m-press h-9 shrink-0 rounded-full bg-[#1c1c21] px-3.5 text-[13px] font-bold">{`${sym} ${d.currency}`}</button>
            <button type="button" onClick={() => setSheet('details')}
              className="m-press flex h-9 min-w-0 items-center gap-1 rounded-full bg-[#1c1c21] pl-3.5 pr-2.5 text-[13px] font-bold">
              <span className="truncate">{details ? `Details · ${details}` : 'Add details'}</span><ChevronRight className="size-4 shrink-0 text-[#9a9aa3]" />
            </button>
          </div>

          <div className="min-h-3 flex-1" />

          <div className={clsx('grid grid-cols-3 gap-1.5 transition-opacity', !simple && 'opacity-30')} aria-disabled={!simple || undefined}>
            {KEYS.map((k) => (
              <button key={k} type="button" aria-label={k === 'del' ? 'Delete' : k} onClick={() => press(k)}
                className="m-press grid h-[clamp(44px,6.7dvh,56px)] place-items-center rounded-[18px] text-[26px] font-semibold text-white [--press:0.92] active:bg-white/10">
                {k === 'del' ? <Delete className="size-6" strokeWidth={2} /> : k}
              </button>
            ))}
          </div>
          {!simple && <p className="mt-1 text-center text-[13px] font-semibold text-[#9a9aa3]">The amount adds up the lines in Details.</p>}

          {/* Not ready yet: the board's dark capsule with grey words, rather than a faded white one. */}
          <HoldButton tone="white" className="mt-3 [&>button:disabled]:bg-[#26262b] [&>button:disabled]:text-[#8a8a93] [&>button:disabled]:opacity-100"
            disabled={!!problem} busy={saving} onDone={() => void create()} hint={hint ?? undefined}>
            Hold to create link
          </HoldButton>
        </div>
      )}

      <ClientSheet open={sheet === 'client'} d={d} setDraft={setDraft} simple={simple} links={links} onClose={() => setSheet(null)} />
      <DetailsSheet open={sheet === 'details'} d={d} setDraft={setDraft} projects={(projects.data ?? []).filter((p) => !p.archived_at)} onClose={() => setSheet(null)} />
    </Layer>
  );
}

/* --------------------------------------------------------------------- who's paying */
function ClientSheet({ open, d, setDraft, simple, links, onClose }: {
  open: boolean; d: Draft; setDraft: (d: Draft) => void; simple: boolean; links: PaymentLink[]; onClose: () => void;
}) {
  // The last few people links were made for, to fill in with one tap.
  const recent = useMemo(() => {
    const seen = new Set<string>();
    const out: PaymentLink[] = [];
    for (const l of links) {
      const k = l.client_name.trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k); out.push(l);
      if (out.length >= 8) break;
    }
    return out;
  }, [links]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...d, [k]: v });
  // On the keypad's single line, the line's description follows "What it's for" until it's edited in Details.
  const setPurpose = (v: string) => {
    const follow = simple && (!d.items[0].description.trim() || d.items[0].description === d.purpose.slice(0, 127));
    setDraft({ ...d, purpose: v, items: follow ? [{ ...d.items[0], description: v.slice(0, 127) }] : d.items });
  };
  return (
    <PaperSheet open={open} onClose={onClose} label="Who's paying?" z={86}
      footer={<PaperButton onClick={onClose}>Done</PaperButton>}>
      <h2 className="m-display text-[28px] tracking-[-0.035em]">Who&rsquo;s paying?</h2>
      <p className="mb-1 mt-1 text-[14px] text-[#6e6e76]">On the invoice, and where the receipt goes.</p>
      {recent.length > 0 && (
        <>
          <PaperLabel>Recent clients</PaperLabel>
          <div className="no-scrollbar -mx-[18px] flex gap-1.5 overflow-x-auto px-[18px] pb-1">
            {recent.map((l) => {
              const on = l.client_name.trim().toLowerCase() === d.client_name.trim().toLowerCase();
              return (
                <button key={l.id} type="button" aria-pressed={on}
                  onClick={() => setDraft({ ...d, client_name: l.client_name, client_email: l.client_email ?? '', client_company: l.client_company ?? '' })}
                  className={clsx('m-press flex h-[38px] shrink-0 items-center rounded-full px-3.5 text-[14px] font-bold', on ? 'bg-[#0b0b10] text-white' : 'bg-[#f2f2f5]')}>
                  {l.client_name}
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="mt-4 grid gap-2">
        <PaperField label="Client name" value={d.client_name} onChange={(e) => set('client_name', e.target.value)} placeholder="Who is paying" autoComplete="off" />
        <PaperField label="Client email" hint="for the invoice & receipt" type="email" inputMode="email" value={d.client_email}
          onChange={(e) => set('client_email', e.target.value)} placeholder="name@company.com" autoComplete="off" />
        <PaperField label="Client's business" hint="optional" value={d.client_company} onChange={(e) => set('client_company', e.target.value)} autoComplete="off" />
        <PaperField label="What it's for" value={d.purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Website build, first half" maxLength={200} />
      </div>
    </PaperSheet>
  );
}

/* ------------------------------------------------------------------------- details */
function DetailsSheet({ open, d, setDraft, projects, onClose }: {
  open: boolean; d: Draft; setDraft: (d: Draft) => void; projects: { id: number; name: string; client_name: string | null }[]; onClose: () => void;
}) {
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...d, [k]: v });
  const setItem = (i: number, k: keyof Draft['items'][number], v: string) => set('items', d.items.map((it, n) => (n === i ? { ...it, [k]: v } : it)));
  const t = draftTotals(d);
  const sym = CURRENCY_SYMBOL[d.currency];
  return (
    <PaperSheet open={open} onClose={onClose} label="Details" z={86} footer={<PaperButton onClick={onClose}>Done</PaperButton>}>
      <h2 className="m-display text-[28px] tracking-[-0.035em]">Details</h2>
      <p className="mb-1 mt-1 text-[14px] text-[#6e6e76]">Lines, tax and a note, shown on the client&rsquo;s invoice.</p>

      <PaperLabel right={<span className="font-semibold text-[#9a9aa3]">quantity × price</span>}>Lines</PaperLabel>
      <div className="grid gap-2">
        {d.items.map((it, i) => (
          <div key={i} className="rounded-[20px] bg-[#f4f4f7] p-3">
            <input className="w-full bg-transparent px-1 text-[16px] font-semibold outline-none placeholder:font-medium placeholder:text-[#9a9aa3]" placeholder="Description"
              aria-label={`Line ${i + 1} description`} value={it.description} maxLength={127} onChange={(e) => setItem(i, 'description', e.target.value)} />
            <div className="mt-2 grid grid-cols-[72px_minmax(0,1fr)_44px] gap-2">
              <input className="h-11 rounded-[14px] bg-white text-center text-[16px] font-bold tabular-nums outline-none focus:ring-[3px] focus:ring-iris" inputMode="numeric"
                aria-label="Quantity" value={it.quantity} onChange={(e) => setItem(i, 'quantity', e.target.value.replace(/[^\d]/g, ''))} />
              <label className="flex h-11 items-center gap-1 rounded-[14px] bg-white px-3 focus-within:ring-[3px] focus-within:ring-iris">
                <span className="text-[15px] font-bold text-[#6e6e76]">{sym}</span>
                <input className="w-full min-w-0 bg-transparent text-[16px] font-bold tabular-nums outline-none placeholder:text-[#9a9aa3]" inputMode="decimal" placeholder="0.00"
                  aria-label="Price" value={it.unit_price} onChange={(e) => setItem(i, 'unit_price', e.target.value.replace(/[^\d.]/g, ''))} />
              </label>
              <button type="button" aria-label="Remove line" disabled={d.items.length === 1} onClick={() => set('items', d.items.filter((_, n) => n !== i))}
                className="m-press grid size-11 place-items-center rounded-full bg-white text-[#6e6e76] disabled:opacity-30"><Trash2 className="size-4" /></button>
            </div>
          </div>
        ))}
      </div>
      <button type="button" disabled={d.items.length >= 30} onClick={() => set('items', [...d.items, { description: '', quantity: '1', unit_price: '' }])}
        className="m-press mt-2 flex h-10 items-center gap-1.5 rounded-full px-1 text-[14px] font-bold text-[#4b2fd6] disabled:opacity-40">
        <Plus className="size-4" strokeWidth={2.6} /> Add line
      </button>

      <PaperLabel>Currency</PaperLabel>
      <PaperChips<Currency> label="Currency" options={[{ v: 'USD', label: '$ USD' }, { v: 'GBP', label: '£ GBP' }]} isOn={(v) => d.currency === v}
        onToggle={(v) => setDraft(withCurrency(d, v))} />

      <PaperLabel>Discount and tax</PaperLabel>
      <div className="grid grid-cols-3 gap-2">
        <PaperField label="Discount" inputMode="decimal" placeholder="0.00" value={d.discount} onChange={(e) => set('discount', e.target.value.replace(/[^\d.]/g, ''))} />
        <PaperField label="Tax name" value={d.tax_label} onChange={(e) => set('tax_label', e.target.value)} maxLength={30} />
        <PaperField label="Tax %" inputMode="decimal" placeholder="0" value={d.tax_rate} onChange={(e) => set('tax_rate', e.target.value.replace(/[^\d.]/g, ''))} />
      </div>

      <PaperLabel>When and where</PaperLabel>
      <div className="grid gap-2">
        <DateField variant="paper" clearable label="Due date" hint="optional" value={d.due_on} onChange={(e) => set('due_on', e.target.value)} />
        <Picker
          label="Project"
          value={d.project_id || 'none'}
          onChange={(v) => set('project_id', v === 'none' ? '' : v)}
          options={[{ value: 'none', label: 'Not tied to a project' }, ...projects.map((p) => ({ value: String(p.id), label: p.name, hint: p.client_name ?? undefined }))]}
        />
        <PaperArea label="Note to the client" hint="optional" rows={3} value={d.note} onChange={(e) => set('note', e.target.value)} placeholder="Shown on the invoice" />
      </div>

      <div className="mt-4 rounded-[20px] bg-[#f4f4f7] px-4 py-3 text-[14px]">
        <div className="flex justify-between"><span className="text-[#6e6e76]">Subtotal</span><span className="tabular-nums">{money(d.currency, t.subtotal)}</span></div>
        {t.discount > 0 && <div className="flex justify-between"><span className="text-[#6e6e76]">Discount</span><span className="tabular-nums">−{money(d.currency, t.discount)}</span></div>}
        {t.tax > 0 && <div className="flex justify-between"><span className="text-[#6e6e76]">{d.tax_label || 'Tax'} ({Number(d.tax_rate)}%)</span><span className="tabular-nums">{money(d.currency, t.tax)}</span></div>}
        <div className="mt-1.5 flex justify-between border-t border-[#e4e4ea] pt-1.5 text-[16px] font-extrabold"><span>Client pays</span><span className="tabular-nums">{money(d.currency, t.total)}</span></div>
      </div>
    </PaperSheet>
  );
}

/* ------------------------------------------------------------------------- made it */
function Created({ link, emailReady, onClose, onOpen, onAnother }: {
  link: PaymentLink; emailReady: boolean; onClose: () => void; onOpen: () => void; onAnother: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const url = payUrl(link.brand as BrandKey, link.code);
  const brand = BRANDS[link.brand as BrandKey] ?? BRANDS.nuuke;
  const [copied, setCopied] = useState(false);
  const [mail, setMail] = useState(false);
  const [to, setTo] = useState(link.client_email ?? '');
  const [sending, setSending] = useState(false);
  const [sentAt, setSentAt] = useState<string | null>(link.emailed_at);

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
  const send = async () => {
    setSending(true);
    try {
      const out = await paymentsFn<{ to: string; from: string }>({ action: 'email_invoice', id: link.id, to });
      toast({ title: `Invoice emailed to ${out.to}`, body: `Sent from ${out.from}`, tone: 'success' });
      setSentAt(new Date().toISOString());
      setMail(false);
      await qc.invalidateQueries({ queryKey: ['payment-links'] });
    } catch (e) {
      toast({ title: 'Email not sent', body: (e as Error).message, tone: 'danger' });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-4"
      style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }}>
      <div className="flex px-1"><RoundButton label="Close" onClick={onClose}><X className="size-4" strokeWidth={2.6} /></RoundButton></div>
      <div className="relative flex flex-1 flex-col items-center justify-center py-6 text-center">
        <Burst n={14} />
        <div className="m-pop grid size-[92px] place-items-center rounded-full bg-mint"><Check className="size-[42px] text-[#04140d]" strokeWidth={2.8} /></div>
        <h1 className="m-rise m-display mt-[22px] text-[38px] tracking-[-0.045em]" style={{ animationDelay: '.1s' }}>{short(link.currency, Number(link.total))} link ready</h1>
        <p className="m-rise mt-1.5 text-[15px] text-[#9a9aa3]" style={{ animationDelay: '.16s' }}>For {link.client_name} · {brand.name}</p>
        <div className="m-rise mt-[26px] flex w-full items-center gap-3 rounded-[24px] bg-white p-4 text-[#0b0b10]" style={{ animationDelay: '.22s' }}>
          <span className="min-w-0 flex-1 select-all truncate text-left text-[15px] font-bold">{url.replace(/^https?:\/\//, '')}</span>
          <button type="button" onClick={() => void copy()} className="m-press h-10 shrink-0 rounded-full bg-[#0b0b10] px-4 text-[14px] font-bold text-white">{copied ? 'Copied' : 'Copy'}</button>
        </div>
        <p className="m-rise mt-2.5 text-[13px] font-semibold text-[#9a9aa3]" style={{ animationDelay: '.26s' }}>
          {link.number}{link.mode === 'sandbox' ? ' · test mode' : ''}{sentAt ? ` · emailed ${dateTime(sentAt)}` : ''}
        </p>
      </div>
      <button type="button" onClick={() => void share()} className="m-press h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Share with the client</button>
      {link.status === 'open' && (
        <button type="button" onClick={() => setMail(true)} className="m-press mt-2 h-[58px] w-full rounded-[29px] bg-[#1c1c21] text-[16px] font-bold">
          {sentAt ? 'Email it again' : `Email it from ${brand.sender}`}
        </button>
      )}
      <div className="mt-3 flex justify-center gap-7 text-[15px] font-bold">
        <button type="button" onClick={onOpen} className="relative py-2 after:absolute after:-inset-2 after:content-['']">See the link</button>
        <button type="button" onClick={onAnother} className="relative py-2 after:absolute after:-inset-2 after:content-['']">Make another</button>
      </div>

      <PaperSheet open={mail} onClose={() => setMail(false)} label="Email the invoice" z={86}
        footer={<PaperButton disabled={!emailReady || !to.trim() || sending} onClick={() => void send()}>{sending ? 'Sending…' : sentAt ? 'Send again' : 'Send'}</PaperButton>}>
        <h2 className="m-display text-[28px] tracking-[-0.035em]">Email the invoice</h2>
        <p className="mb-3 mt-1 text-[14px] text-[#6e6e76]">It goes from {brand.sender}, with the link to pay.</p>
        <PaperField label="To" type="email" inputMode="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@company.com" autoComplete="off" />
        {!emailReady && <p className="mt-2.5 text-[13px] text-[#6e6e76]">Sending from our address switches on once email is set up. For now, copy the link.</p>}
      </PaperSheet>
    </div>
  );
}
